import mongoose from "mongoose";
import { AppError } from "../../errors/app-error.mjs";
import { CorporateAction, History, ImportBatch, SellEvent, Stock } from "../../models/index.mjs";
import { persistReplay, withTransaction } from "../ledger.service.mjs";
import { subscriptionService } from "../subscription.service.mjs";
import { instrumentMaster } from "../instrument-master.service.mjs";
import { portfolioEvents } from "../portfolio-events.mjs";
import { describeFiles, planImport } from "./plan.service.mjs";
import { fingerprint, snapshot } from "./state.mjs";
import { describeBatch } from "./batches.service.mjs";

// The plan is rebuilt inside the transaction so it acts on current data; a stock whose
// chosen option no longer replays is refused rather than written differently from the preview.

const { ObjectId } = mongoose.Types;

// Stored rows can carry an earlier import's id, so compare against this one.
const fromBatch = (rows, importBatchId) => rows.filter((r) => String(r.importBatchId) === String(importBatchId));

async function insertLots(lots, { userId, stockId, session }) {
	const docs = lots.map((l) => ({ ...l, userId, stockId, quantitySold: 0 }));
	if (docs.length) await History.insertMany(docs, { session });
}

// Overwrites the hand-typed row; adding a row instead would duplicate the trade.
async function applyCorrections(updates = [], { importBatchId, session }) {
	for (const { kind, doc } of updates) {
		const Model = kind === "lot" ? History : SellEvent;
		const price = kind === "lot" ? { avgPrice: doc.avgPrice } : { price: doc.price };
		await Model.updateOne(
			{ _id: doc._id },
			{ $set: { date: doc.date, ...price, externalTradeId: doc.externalTradeId, importBatchId } },
			{ session },
		);
	}
}

export async function commitImport(userId, { files, choices = {}, replaceAll = false, confirmReplaceAll }) {
	if (replaceAll && confirmReplaceAll !== "REPLACE") {
		throw new AppError("Type REPLACE to confirm replacing your whole portfolio.", 400);
	}

	const importBatchId = new ObjectId();
	const createdSymbols = [];

	let batch;
	try {
		batch = await withTransaction(async (session) => {
			createdSymbols.length = 0;
			const plan = await planImport(userId, files, { session, importBatchId });
			const entries = [];

			for (const s of plan.stocks) {
				let choice = replaceAll ? (s.exists ? "replace" : "merge") : (choices[s.stockName] ?? s.defaultChoice);
				if (!choice) {
					throw new AppError(`Choose what to do with ${s.stockName} before importing.`, 409);
				}
				if (s.status === "unchanged" && choice === "merge") choice = "keep";
				if (choice === "keep") continue;

				const option = s.options[choice];
				if (!option?.ok) {
					throw new AppError(
						`${s.stockName} can't be imported that way: ${option?.reason ?? "unknown option"}`,
						409,
					);
				}

				let stock = s.stock;
				let action;
				let before = null;
				if (!s.exists) {
					stock = new Stock({
						userId,
						stockName: s.stockName,
						...(s.aliases && { aliases: s.aliases }),
						...instrumentMaster.identityFor({ key: s.instrumentKey, symbol: s.stockName }),
						quantity: 0,
						avgPrice: 0,
					});
					action = "created";
					createdSymbols.push([stock.stockName, stock.instrumentKey, stock.exchangeToken, stock.exchange]);
				} else {
					before = await snapshot(stock._id, session);
					if (choice === "replace") {
						await History.deleteMany({ stockId: stock._id }, { session });
						await SellEvent.deleteMany({ stockId: stock._id }, { session });
						if (plan.carriesActions) await CorporateAction.deleteMany({ stockId: stock._id }, { session });
						action = "replaced";
					} else {
						action = "merged";
					}
					if (!stock.instrumentKey && s.instrumentKey) stock.instrumentKey = s.instrumentKey;
				}

				const newLots = fromBatch(option.lots, importBatchId);
				await insertLots(newLots, { userId, stockId: stock._id, session });
				if (choice === "merge") await applyCorrections(s.updates, { importBatchId, session });
				const newActions = (option.actions ?? []).filter((a) => a.pendingInsert);
				if (newActions.length) {
					await CorporateAction.insertMany(
						newActions.map(({ pendingInsert: _p, ...a }) => ({ ...a, userId, stockId: stock._id })),
						{ session },
					);
				}
				await persistReplay({
					stock,
					userId,
					lots: option.lots,
					events: option.events,
					result: option.result,
					session,
				});

				entries.push({
					stockId: stock._id,
					stockName: s.stockName,
					action,
					before,
					lotsAdded: newLots.length,
					sellsAdded: fromBatch(option.events, importBatchId).length,
					tradesCorrected: choice === "merge" ? (s.updates?.length ?? 0) : 0,
				});
			}

			// Replacing everything also removes stocks the file does not mention.
			if (replaceAll) {
				for (const u of plan.untouched) {
					const before = await snapshot(u.stock._id, session);
					await SellEvent.deleteMany({ stockId: u.stock._id }, { session });
					await History.deleteMany({ stockId: u.stock._id }, { session });
					await CorporateAction.deleteMany({ stockId: u.stock._id }, { session });
					await Stock.deleteOne({ _id: u.stock._id }, { session });
					entries.push({ stockId: u.stock._id, stockName: u.stockName, action: "deleted", before });
				}
			}

			if (!entries.length) return null;

			for (const entry of entries) entry.fingerprintAfter = await fingerprint(userId, entry, session);
			const doc = new ImportBatch({
				_id: importBatchId,
				userId,
				source: plan.source,
				fileName: describeFiles(files),
				fileHash: plan.fileHash,
				replaceAll,
				entries,
			});
			await doc.save({ session });
			return doc;
		});
	} catch (err) {
		if (err?.code === 11000) {
			throw new AppError("Your portfolio changed while importing. Review the preview again.", 409);
		}
		throw err;
	}

	for (const [symbol, key, token, exchange] of createdSymbols) {
		subscriptionService.addSymbol(symbol, key, token, exchange);
	}
	if (batch) portfolioEvents.holdingsChanged(userId);

	if (!batch) return { batch: null, message: "Nothing to import: everything in this file is already in your portfolio." };
	return { batch: describeBatch(batch.toObject()) };
}
