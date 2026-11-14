# Splits and Bonus Issues Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Record splits and bonus issues as ledger events so holdings, average price and P&L match the broker after a corporate action.

**Architecture:** A new `CorporateAction` model. `replayLedger` processes actions in date order with the sells: a split converts each lot's held shares, a bonus creates a zero-cost lot. Services, import/export, suggestions and the UI read the replay output; stored History rows and SellEvents keep what the user typed.

**Tech Stack:** Node ESM, Express, Mongoose, Zod, Vitest with mongodb-memory-server; React, MUI, React Query, Vitest with Testing Library.

**Spec:** `docs/superpowers/specs/2026-11-15-splits-and-bonus-design.md`

## Global Constraints

- No commit or push until the owner approves that commit. Each task ends at "ready for review"; commit only when told.
- Commit messages: lead with why the change could not wait, then what to rework later. No AI attribution lines. No em dashes. No real portfolio figures in code, tests, fixtures or messages; tests use made-up numbers.
- Comments only for what is hard to follow; no em dashes; no references to this plan or conversation.
- With no actions, every ledger output must be identical to today: the existing 500 randomized ledgers against `tests/fixtures/legacy-fifo-sell.mjs` stay green and unchanged.
- An action on day D applies to shares held at the start of D. Sales before D keep count, price and P&L. Trades dated D or later are in the new units.
- Split "every `from` become `to`": held shares × to/from, price × from/to. Bonus "`bonus` for every `held`": new lot at price 0, dated D, floor(held × bonus/held).
- Fractions: floor on the stock's total held; a split takes the dropped fraction (and its cost) from the newest held lot.
- Day comparison uses the existing `dayKey` (UTC calendar day). Action dates are stored as `YYYY-MM-DDT00:00:00.000Z`.
- Backend checks: `cd backend && npm test`. Frontend checks: `cd frontend && npm run lint && npm test && npm run build` (never `npx eslint src`).

## Review Focus

1. A stock still on legacy History caches (no SellEvents) gets its first action: the derived sells must be inserted and replayed with the action in the same transaction. Test in Task 3.
2. Two requests create the same action (same stock, type, date) at once: the unique index makes the second a 409, not a 500. Test in Task 4.
3. A stock whose history currently fails to replay (post-split sales larger than pre-split holdings) must accept the split that fixes it; preview and create must not reject it because the *current* state is inconsistent. Test in Task 4.
4. Rounding: prices are kept at full precision through every split and rounded only where `Stock.avgPrice` is written today, so 16 lots totalling a made-up cost round to the same figure a broker shows. Test in Task 1.
5. A date typed in a form (`2025-09-22`) must land on the same `dayKey` as a broker fill at 09:30 IST that day. Test in Task 4.

---

## Before Task 1: branch

Needs the owner's approval, since it commits:
1. Commit and open a PR for the pending `fix/new-stock-transaction` work (new-stock transaction fix, CLAUDE.md sync), or set it aside with `git stash`.
2. `git checkout feat/live-instrument-list && git merge origin/master`, run backend tests, then `git checkout -b feat/corporate-actions`.

Fix A's `instrumentMaster` (`backend/src/services/instrument-master.service.mjs`) is on that branch: `keyForSymbol(symbol)`, `hasKey(key)`, `all()` returning `{trading_symbol, instrument_key, isin, name, exchange}[]`, `use(list, source)` for tests.

---

### Task 1: Splits in the pure replay

**Files:**
- Modify: `backend/src/utils/ledger.mjs`
- Test: `backend/tests/unit/ledger-actions.test.mjs` (create)

**Interfaces:**
- Produces: `replayLedger({ lots, sells, actions = [] })`. A split action is `{ id, type: "SPLIT", date, from, to }`. Output additions:
  - each `lots[i]` gains `splitFactor: number` (1 if untouched) and `segments: Array<{ quantity, buyPrice, quantitySold, sellingPrice, dateSold, pnl }>`;
  - `actions: Array<{ id, heldBefore, heldAfter, bonusQuantity }>` in processing order.
  - Flat lot fields keep their meaning in the lot's current units: held = `quantity × splitFactor − quantitySold`, held price = `avgPrice / splitFactor`. `allocations[].buyPrice` is the lot's price at the time of the sale.

- [ ] **Step 1: Write the failing tests** (made-up numbers; `d = (s) => new Date(\`${s}T00:00:00.000Z\`)`)

```js
it("matches today's output when there are no actions", () => {
  // reuse one existing ledger case: replayLedger({lots, sells}) deep-equals replayLedger({lots, sells, actions: []}) minus the new fields
});
it("converts a fully held lot and keeps its cost", () => {
  const r = replayLedger({ lots: [lot("A", "2024-01-10", 10, 500)], sells: [], actions: [split("S", "2025-01-01", 1, 5)] });
  expect(r.remainingQuantity).toBe(50);
  expect(r.remainingCost).toBeCloseTo(5000, 6);
  expect(r.lots[0]).toMatchObject({ splitFactor: 5, quantitySold: 0 });
  expect(r.actions[0]).toMatchObject({ heldBefore: 10, heldAfter: 50 });
});
it("leaves shares sold before the split exactly as sold", () => {
  const r = replayLedger({
    lots: [lot("A", "2024-01-10", 10, 500)],
    sells: [sell("X", "2024-03-05", 4, 600)],
    actions: [split("S", "2025-01-01", 1, 5)],
  });
  expect(r.sells[0]).toMatchObject({ pnl: 400, allocations: [{ lotId: "A", quantity: 4, buyPrice: 500, pnl: 400 }] });
  expect(r.lots[0].segments).toEqual([
    { quantity: 4, buyPrice: 500, quantitySold: 4, sellingPrice: 600, dateSold: d("2024-03-05"), pnl: 400 },
    { quantity: 30, buyPrice: 100, quantitySold: 0, sellingPrice: 0, dateSold: null, pnl: 0 },
  ]);
  expect(r.remainingQuantity).toBe(30);
});
it("sells on the split day in new units", () => { /* split on D, sell 30 on D at 120: filled, pnl = 30 × 20 */ });
it("does not multiply a buy dated on the split day", () => { /* buy 5 on D: remainingQuantity = held×5 + 5 */ });
it("multiplies factors across two splits", () => { /* 1:2 then 1:5: splitFactor 10, three segments */ });
it("floors a consolidation and takes the fraction from the newest lot", () => { /* lots 7 and 6 shares, 10:1 → 1 share; newest lot loses its share and its cost */ });
it("floors a 2:5 split on an odd holding", () => { /* 3 shares → 7 */ });
it("does nothing when no shares are held on the split day", () => { /* fully sold before D: heldBefore 0, heldAfter 0 */ });
it("replays sales that only fit after the split", () => {
  // 10 bought, split 1:5, sell 50 after: shortfall null without error; same input without the action has a shortfall
});
it("reports a shortfall when a consolidation leaves too few shares for a later sale", () => {});
it("still pools same-day lots pro-rata after a split", () => {});
it("rounds only at the end", () => {
  // lots 2@412.37, 7@518.91, 3@533.03; split 1:5; Stock-style avg (remainingCost/remainingQuantity).toFixed(2) === (totalCost / 60).toFixed(2)
});
```

- [ ] **Step 2: Run** `cd backend && npx vitest run tests/unit/ledger-actions.test.mjs` and confirm failures (no `segments`, no `actions`).

- [ ] **Step 3: Implement in `backend/src/utils/ledger.mjs`**

Merge actions into the sell loop as a single timeline sorted by `(dayKey, kind)` where actions on a day come before sells on that day, actions in input order among themselves. Per lot keep a current segment `{quantity, buyPrice, ...}` and a list of closed segments. On a split: for every lot with held shares, close its current segment at the shares sold so far (sold portion stays), open a new segment with `held × to/from` shares at `buyPrice × from/to`, multiply `splitFactor`. Floor the stock's total new held shares; subtract the difference from the newest held lot's new segment. Sales allocate from current segments exactly as today (same eligibility, grouping and pro-rata code). Flat outputs are derived from segments in current units. Keep `round2` usage exactly where it is today.

- [ ] **Step 4: Run** the new file plus `npx vitest run tests/unit/ledger.test.mjs`. Expected: all pass, legacy tests unchanged.

- [ ] **Step 5: Ready for review** (commit only on approval): `feat(ledger): replay splits as events`.

---

### Task 2: Bonus issues in the pure replay

**Files:**
- Modify: `backend/src/utils/ledger.mjs`
- Test: `backend/tests/unit/ledger-actions.test.mjs`

**Interfaces:**
- Consumes: Task 1 timeline.
- Produces: bonus action `{ id, type: "BONUS", date, bonus, held, lotId }`. The replay creates a lot `{ id: lotId, date, quantity: bonusQuantity, avgPrice: 0, isBonus: true }`, includes it in output `lots` (with caches) and sets `actions[i].bonusQuantity`. No lot when `bonusQuantity` is 0.

- [ ] **Step 1: Write the failing tests**

```js
it("adds free shares at zero cost and halves the average for 1:1", () => {
  const r = replayLedger({ lots: [lot("A", "2024-01-10", 10, 500)], sells: [], actions: [bonus("B", "2025-01-01", 1, 1, "BL")] });
  expect(r.remainingQuantity).toBe(20);
  expect(r.remainingCost).toBe(5000);
  expect(r.lots.find((l) => l.id === "BL")).toMatchObject({ quantitySold: 0 });
  expect(r.actions[0]).toMatchObject({ heldBefore: 10, heldAfter: 20, bonusQuantity: 10 });
});
it("floors a 1:2 bonus on an odd holding", () => { /* 5 held → 2 free */ });
it("sells paid shares first and the free lot last", () => { /* 10@500 + bonus 10, sell 15 @600: allocations A:10 pnl 1000, BL:5 pnl 3000 */ });
it("consumes the bonus lot before a lot bought on the same day", () => { /* not pooled */ });
it("creates no lot when nothing is held", () => {});
it("applies a split and a bonus on the same day in input order", () => {});
it("shrinks the bonus when an earlier sale is added", () => { /* add sell before D: bonusQuantity drops */ });
```

- [ ] **Step 2: Run and confirm failures.**
- [ ] **Step 3: Implement** bonus handling in the timeline; the bonus lot joins the lot list after all lots dated before D and before lots dated D, as its own group for pooling.
- [ ] **Step 4: Run** both ledger test files; all pass.
- [ ] **Step 5: Ready for review:** `feat(ledger): replay bonus issues as zero-cost lots`.

---

### Task 3: Storage, persistence and cascades

**Files:**
- Create: `backend/src/models/corporate-action.model.mjs`; export from `backend/src/models/index.mjs`
- Modify: `backend/src/models/history.model.mjs` (add `corporateActionId: ObjectId`, `splitFactor: Number`, `segments: [segmentSchema]` with `_id: false`)
- Modify: `backend/src/models/stock.model.mjs` (add `dismissedSuggestions: [String]`)
- Modify: `backend/src/services/ledger.service.mjs` (`loadLedger`, `replayFor`, `persistReplay`)
- Modify: `backend/src/services/stock.service.mjs` (`deleteStockById`, `deleteAllStocks`), `backend/src/models/user.model.mjs` cascade hooks, `backend/scripts/cleanup-orphans.mjs`, `backend/scripts/merge-duplicate-stocks.mjs`
- Test: `backend/tests/integration/ledger-service.test.mjs`

**Interfaces:**
- Produces:
  - `CorporateAction` fields: `userId, stockId, type ("SPLIT"|"BONUS"), date, from?, to?, bonus?, held?, lotId? (ObjectId of the bonus lot), source ("MANUAL"|"SUGGESTED"|"IMPORT"), importBatchId?`, timestamps. Indexes `{stockId: 1, date: 1}` and unique `{stockId: 1, type: 1, date: 1}`.
  - `loadLedger(stockId, session)` returns `{ lots, events, actions, derived }`; `lots` excludes rows with `source: "BONUS"`.
  - `replayFor({ lots, events, actions = [] })`.
  - `persistReplay(...)` also writes `splitFactor` and `segments` on every lot, upserts each bonus lot `{_id: action.lotId, source: "BONUS", corporateActionId, userId, stockId, date, quantity, avgPrice: 0}` and deletes a bonus row whose quantity became 0.

- [ ] **Step 1: Write the failing tests**

```js
it("persists split caches and keeps the typed lot", async () => { /* lot 10@500, insert SPLIT 1:5, rebuildStockLedger: History.quantity 10, avgPrice 500, splitFactor 5; Stock.quantity 50, avgPrice 100 */ });
it("writes and removes the bonus lot with replays", async () => { /* BONUS 1:1 → History source BONUS qty 10; add backdated sale of all 10 before D → bonus row deleted */ });
it("inserts derived legacy sells together with the first action", async () => { /* stock with legacy caches only: after create+rebuild, SellEvents exist and numbers match */ });
it("deletes actions and bonus lots with the stock, the user and orphan cleanup", async () => {});
```

- [ ] **Step 2: Run** `npx vitest run tests/integration/ledger-service.test.mjs`; confirm failures.
- [ ] **Step 3: Implement** the model, fields and service changes above. Existing callers of `replayFor` and `loadLedger` keep working because `actions` defaults to `[]`.
- [ ] **Step 4: Run** `npm test` (all backend). Expected: all pass.
- [ ] **Step 5: Ready for review:** `feat(ledger): store corporate actions and their caches`.

---

### Task 4: Create, preview, edit and delete endpoints

**Files:**
- Create: `backend/src/services/corporate-action.service.mjs`, `backend/src/controllers/corporate-action.controller.mjs`, `backend/src/routes/corporate-action.routes.mjs`, `backend/src/validators/corporate-action.schema.mjs`
- Modify: `backend/src/app.mjs` (mount routes)
- Test: `backend/tests/integration/corporate-actions.test.mjs` (create)

**Interfaces:**
- Consumes: Task 3 `loadLedger`, `replayFor`, `persistReplay`, `withTransaction`; `portfolioEvents.holdingsChanged(userId)`.
- Produces (all `authenticateJWT`, `validateRequest`):
  - `GET /api/corporate-actions` → `{ actions: CorporateAction[] }` for the user.
  - `POST /api/stocks/:stockId/corporate-actions` body `{ type, date: "YYYY-MM-DD", from?, to?, bonus?, held?, preview?: boolean }` → `{ preview: { before, after, warnings: string[] } }` or `{ action, before, after, warnings }`. `before/after = { quantity, avgPrice, invested, realisedPnl }`. Warnings: `"NO_SHARES_HELD"` when heldBefore is 0, `"BEFORE_FIRST_LOT"` when D precedes the first lot.
  - `PUT /api/stocks/:stockId/corporate-actions/:actionId` same body, delete plus create in one transaction.
  - `DELETE /api/stocks/:stockId/corporate-actions/:actionId` → `{ before, after }`.
  - Service functions: `previewAction(userId, stockId, input)`, `createAction(userId, stockId, input)`, `updateAction(userId, stockId, actionId, input)`, `deleteAction(userId, stockId, actionId)`.
- Validation (Zod): split needs integers `from ≥ 1`, `to ≥ 1`, `from ≠ to`; bonus needs integers `bonus ≥ 1`, `held ≥ 1`; date not in the future; 400 otherwise.
- Errors: unknown or other user's stock 404; replay shortfall 400 with "The sale of N on YYYY-MM-DD no longer fits after this change."; duplicate (E11000) 409 "This stock already has a TYPE on DATE."; deleting an action a later sale needs 409.

- [ ] **Step 1: Write the failing tests** for QA 21-28 and Review Focus 2, 3, 5:

```js
it("previews without writing", async () => { /* CorporateAction.countDocuments() stays 0; after.quantity 50 */ });
it("creates in one transaction and leaves nothing on failure", async () => { /* spy persistReplay to throw once: no action, no bonus lot */ });
it("restores the exact previous numbers on delete", async () => {});
it("refuses to delete a split that a later sale needs", async () => { /* 409 */ });
it("edits the ratio and replays", async () => {});
it("returns 404 for another user's stock", async () => {});
it("rejects zero, equal or future values with 400", async () => {});
it("returns 409, not 500, for a duplicate action", async () => {});
it("accepts a split that makes an unreplayable stock consistent", async () => {});
it("treats a form date as the same day as a 09:30 IST fill", async () => { /* split "2025-09-22"; sell at 2025-09-22T04:00:00Z is in new units */ });
it("tells the price feed the holdings changed", async () => { /* spy portfolioEvents.holdingsChanged */ });
```

- [ ] **Step 2: Run** `npx vitest run tests/integration/corporate-actions.test.mjs`; confirm failures.
- [ ] **Step 3: Implement** service, controller, routes and schema as above. Preview and create replay the stock with the candidate action added; they never reject because the replay *without* it fails.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Ready for review:** `feat(api): record, preview and undo splits and bonuses`.

---

### Task 5: Suggestions

**Files:**
- Create: `backend/src/services/corporate-action-suggestions.service.mjs`
- Modify: `backend/src/routes/corporate-action.routes.mjs`, controller
- Test: `backend/tests/unit/corporate-action-suggestions.test.mjs`, `backend/tests/integration/corporate-actions.test.mjs`

**Interfaces:**
- Consumes: `instrumentMaster.all()`, `instrumentMaster.hasKey(key)`; `fetchPriceHistory(instrumentKey, "ALL")` returning ascending `{date, price, ...}`.
- Produces:
  - pure `isinSuggestion({ stockName, storedIsin }, instruments)` → `{ kind: "ISIN", type: "SPLIT", ratio: null, fromIsin, toIsin, signature } | null`. Match: live entry with the same `trading_symbol`, `isin` differs, `isin.slice(0, 9) === storedIsin.slice(0, 9)` (country, issuer type, issuer code, security type `01`).
  - pure `priceRatioSuggestion(lots, candles)` → `{ kind: "PRICE", type: "SPLIT_OR_BONUS", ratio: 2|3|4|5|10, dateAfter, dateBefore, signature } | null`. Ratio per lot = `avgPrice / close on or before lot date`. Suggest when every lot before some date is within 8% of one candidate ratio and every later lot within 8% of 1; at least one lot on the old side. `dateAfter` = last old-side lot date, `dateBefore` = first new-side lot date or null.
  - `signature` = `${kind}:${type}:${ratio ?? toIsin}`.
  - `GET /api/corporate-actions/suggestions` → `{ suggestions: Array<{ stockId, stockName, ...suggestion }> }`, skipping stocks with an action matching the ratio, stocks whose `dismissedSuggestions` contains the signature, and price checks for stocks with no lot in the last 5 years. Price checks per stock at most once a day (in-memory `TtlCache`, 24h).
  - `POST /api/corporate-actions/suggestions/dismiss` body `{ stockId, signature }` → 204.
- Stored ISIN: `instrumentKey.split("|")[1]` when it starts with `NSE_EQ|`, else the newest lot's `isin`.

- [ ] **Step 1: Write the failing tests** (QA 29-34):

```js
it("suggests a split when the ISIN serial changes for the same issuer", () => {
  expect(isinSuggestion({ stockName: "ACME", storedIsin: "INE000A01011" }, [{ trading_symbol: "ACME", isin: "INE000A01029" }]))
    .toMatchObject({ type: "SPLIT", toIsin: "INE000A01029" });
});
it("ignores an ISIN change to a different issuer", () => {});
it("suggests ratio 5 from prices about five times the adjusted close", () => {});
it("suggests nothing for a single mistyped lot", () => {});
it("hides a dismissed suggestion but shows a different ratio", async () => {});
it("returns no price suggestions and no error when Upstox fails", async () => {});
```

- [ ] **Step 2: Run and confirm failures.**
- [ ] **Step 3: Implement** the service and routes.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Ready for review:** `feat(api): suggest likely splits and bonuses`.

---

### Task 6: Backup v2, import, undo

**Files:**
- Modify: `backend/src/services/transfer/parsers/vittnest.parser.mjs` (`SCHEMA_VERSION = 2`; accept 1 and 2; `parse` returns `corporateActions: Array<{ stockName, type, date, from?, to?, bonus?, held? }>`)
- Modify: `backend/src/services/export.service.mjs` (`buildBackup` writes `corporateActions[]` per stock; bonus rows are not in `lots`)
- Modify: `backend/src/services/transfer/plan.service.mjs` (`planStock` takes `actions` from the file and `stored.actions`; options carry `actions` with `pendingInsert` for new ones; replay with them)
- Modify: `backend/src/services/transfer/commit.service.mjs` (insert pending actions; `replace` deletes stored actions and bonus lots first)
- Modify: `backend/src/services/transfer/state.mjs` (`snapshot` adds `actions`; `fingerprint` adds actions `[_id, date, type, ratio]`)
- Modify: `backend/src/services/transfer/batches.service.mjs` (undo deletes and restores actions with original `_id`s)
- Test: `backend/tests/integration/import-export.test.mjs`, `backend/tests/unit/transfer-file.test.mjs`

**Interfaces:**
- Consumes: Task 3 model and `loadLedger`.
- Produces: action match rule: same `type`, same `dayKey(date)`, same ratio fields. Merge adds file actions with no match; keep ignores them; replace uses only the file's.

- [ ] **Step 1: Write the failing tests** (QA 35-39):

```js
it("round-trips a portfolio with a split and a bonus to identical numbers", async () => {});
it("still reads a version 1 backup", () => {});
it("does not duplicate actions on re-import", async () => {});
it("replace-all takes the file's actions", async () => {});
it("undo removes imported actions and bonus lots", async () => {});
```

- [ ] **Step 2: Run** `npx vitest run tests/integration/import-export.test.mjs tests/unit/transfer-file.test.mjs`; confirm failures.
- [ ] **Step 3: Implement** the changes above.
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Ready for review:** `feat(transfer): carry splits and bonuses through backup and undo`.

---

### Task 7: Broker import hint and CSV exports

**Files:**
- Modify: `backend/src/services/transfer/plan.service.mjs` (`shortfallReason` appends the hint when the matching rule is `day`)
- Modify: `backend/src/services/export.service.mjs` (`buildTransactionsCsv`: action rows with type `SPLIT` / `BONUS` and ratio text `1:5`; bonus lot as a buy at 0 with note `BONUS`)
- Test: `backend/tests/integration/zerodha-import.test.mjs`, `backend/tests/integration/transfer-routes.test.mjs`

**Interfaces:**
- Produces: hint text, exactly: "This often means a split or bonus VittNest doesn't know about. Record it from the stock's menu, then import again."

- [ ] **Step 1: Write the failing tests** (QA 40-42): tradebook with pre-split trades over a stock with a recorded split matches as before; a post-split sale that overflows shows the hint; transactions CSV contains `SPLIT,1:5` and a `BONUS` buy row.
- [ ] **Step 2: Run and confirm failures.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`; all pass.
- [ ] **Step 5: Ready for review:** `feat(transfer): split hint on broker imports, events in CSV`.

---

### Task 8: Frontend metrics and chart markers

**Files:**
- Modify: `frontend/src/util/portfolioMetrics.mjs`
- Modify: `frontend/src/component/StockChartModal.jsx`
- Test: `frontend/src/test/portfolioMetrics.test.js`

**Interfaces:**
- Produces:
  - `heldOf(row) → { quantity, price }` = `{ quantity: row.quantity * (row.splitFactor ?? 1) - (row.quantitySold ?? 0), price: row.avgPrice / (row.splitFactor ?? 1) }`.
  - `chartFactorAfter(date, actions) → number`: product of `to/from` for split actions dated after `date`.
  - `computeActiveStockMetrics` and `computeDormantMetrics` use `heldOf` and per-segment figures. `StockChartModal` stats use the same helpers; buy and sell markers divide price by `chartFactorAfter`.

- [ ] **Step 1: Write the failing tests** (QA 44, 45): a split lot row `{quantity: 10, avgPrice: 500, splitFactor: 5, quantitySold: 20}` gives held 30 at 100; dormant metrics of a split stock report adjusted average buy and sell; a 2024 buy at 500 with a 1:5 split in 2025 plots at 100.
- [ ] **Step 2: Run** `cd frontend && npx vitest run src/test/portfolioMetrics.test.js`; confirm failures.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint && npm test`; all pass.
- [ ] **Step 5: Ready for review:** `feat(frontend): adjusted figures for split stocks`.

---

### Task 9: Events in stock history

**Files:**
- Create: `frontend/src/util/api/corporateActions.mjs` (`fetchCorporateActions`, `previewCorporateAction`, `createCorporateAction`, `updateCorporateAction`, `deleteCorporateAction`, `fetchSuggestions`, `dismissSuggestion`, all through `apiJson`)
- Modify: `frontend/src/hooks/usePortfolioData.js` (React Query key `["corporateActions"]`, exposes `actionsByStockId`)
- Modify: `frontend/src/hooks/usePortfolioActions.js` (also invalidate `["corporateActions"]`)
- Modify: `frontend/src/component/StockHistoryModal.jsx`, `frontend/src/component/PortfolioTable.jsx`
- Test: `frontend/src/test/stockHistory.test.jsx` (create)

**Interfaces:**
- Consumes: Task 4 `GET /api/corporate-actions`; Task 3 `segments` on history rows.
- Produces: history modal prop `actions` (this stock's actions). Rows: one per segment; event rows interleaved by date; desktop event row text `"<date> · Split 1:5 · 6 shares held became 30"` / `"<date> · Bonus 1:1 · 30 free shares"`; held segment note `"bought 6 @ ₹500, became 30 after the split"`; bonus lot status chip `BONUS`. Mobile: thin event card between lot cards.

- [ ] **Step 1: Write the failing tests** (QA 43) with `src/test/render.jsx`, scoping with `within(...)`: event row present and between the right lots; split lot in two rows with the note; BONUS chip; summary cards show adjusted totals.
- [ ] **Step 2: Run and confirm failures.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint && npm test && npm run build`; all pass.
- [ ] **Step 5: Ready for review:** `feat(frontend): show splits and bonuses in stock history`.

---

### Task 10: Recording form, suggestions banner, date hints

**Files:**
- Create: `frontend/src/component/CorporateActionDialog.jsx`, `frontend/src/component/CorporateActionSuggestions.jsx`
- Modify: `frontend/src/component/StockActions.jsx`, `frontend/src/component/PortfolioMobileList.jsx` (menu item "Split or bonus"), `frontend/src/pages/DashboardPage.jsx` (banner), `frontend/src/component/AddStock.jsx` and the sell form (hint)
- Test: `frontend/src/test/corporateActions.test.jsx` (create)

**Interfaces:**
- Consumes: Task 9 API helpers.
- Produces:
  - Dialog props `{ open, stock, action?, prefill?, onClose }`. Fields: type toggle; split "every [from] share(s) become [to]"; bonus "[bonus] free share(s) for every [held] held"; date. Preview table (before, after) refreshes on change; warnings shown; Save calls create or update; errors from the server shown inline.
  - Banner lists suggestions: "ACME may have had a split 1:5 (ratio from prices)" / "ACME's ISIN changed, which usually means a split". Review opens the dialog prefilled (ratio, `dateBefore` when present); Dismiss calls dismiss.
  - Hint under the date field when the chosen date is before the stock's latest action: "Before <date> this stock traded before its split. Enter the quantity and price as they were then."

- [ ] **Step 1: Write the failing tests** (QA 46-48): dialog shows preview numbers from a mocked preview response and saves; server error appears; banner Review opens the prefilled dialog and Dismiss hides it; hint appears for an early date only.
- [ ] **Step 2: Run and confirm failures.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run lint && npm test && npm run build`; all pass.
- [ ] **Step 5: Ready for review:** `feat(frontend): record splits and bonuses, suggestions banner`.

---

### Task 11: Docs and end-to-end check

**Files:**
- Modify: `CLAUDE.md` (FIFO Ledger: actions; Data Models: CorporateAction and the new History caches; Backup: schema version 2; Planned Work: fix A and B done; Key Limitations: drop stale keys; Testing: new test files)

- [ ] **Step 1:** Update `CLAUDE.md` as listed.
- [ ] **Step 2:** Run backend `npm test` and frontend `npm run lint && npm test && npm run build`. Expected: all green.
- [ ] **Step 3:** Owner check in `npm run dev:sandbox` (ask before starting or restarting it): import the owner's tradebooks, accept or record the ADANIPOWER split 1:5 on 2025-09-22, compare quantity and average with Kite Holdings. Nothing from this check is written to any file.
- [ ] **Step 4: Ready for review**, then PR `feat/corporate-actions` → master containing fix A and this work.
