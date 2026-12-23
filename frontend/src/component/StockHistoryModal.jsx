/* eslint-disable react/prop-types */
import PropTypes from "prop-types";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
	Table,
	TableBody,
	TableCell,
	TableHead,
	TableRow,
	Modal,
	Box,
	Typography,
	IconButton,
	TableContainer,
	useTheme,
	useMediaQuery,
	SwipeableDrawer,
	Divider,
	Button,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import CloseIcon from "@mui/icons-material/Close";
import ArrowDownwardIcon from "@mui/icons-material/ArrowDownward";
import ArrowUpwardIcon from "@mui/icons-material/ArrowUpward";
import CallSplitIcon from "@mui/icons-material/CallSplit";
import { dateFormatter } from "../util/util.mjs";
import { useMarketPrices } from "../context/MarketDataContext";
import { rupee as sharedRupee } from "../util/format.mjs";
import { corporateActionsQuery } from "../util/api/portfolioQueries.mjs";
import { describeAction } from "../util/splits.mjs";
import SplitDialog from "./SplitDialog";
import { PriceHintNotice, SplitCheckNotice } from "./SplitCheck";
import { UnlistedNotice } from "./ListingStatus";
import MoveStockDialog from "./MoveStockDialog";
import { symbolLine } from "../util/stockLabels.mjs";

const fmtDate = (d) => {
	if (!d) return "–";
	return new Date(d).toLocaleDateString("en-IN", {
		day: "2-digit",
		month: "short",
		year: "numeric",
	});
};

const rupee = (n, dec = 0) => sharedRupee(n, { decimals: dec, absolute: true });

function computeHistoryTotals(historyRows) {
	let totalBoughtQty = 0;
	let totalSoldQty = 0;
	let totalSoldAmt = 0;
	let totalSoldPL = 0;
	let totalSoldCost = 0;
	let totalSellPriceQty = 0;
	let totalSoldBuyQty = 0;
	let totalUnsoldQty = 0;
	let totalUnsoldAmt = 0;
	let totalBuyPriceQty = 0;

	historyRows.forEach((row) => {
		const soldQty = row.quantitySold || 0;
		const buyQty = row.quantity || 0;
		const avgBuy = row.avgPrice || 0;
		const sellPrice = row.sellingPrice || 0;
		const pnl = row.pnl || 0;

		totalBoughtQty += buyQty;

		if (soldQty > 0) {
			totalSoldQty += soldQty;
			totalSoldAmt += soldQty * sellPrice;
			totalSoldPL += pnl;
			totalSellPriceQty += soldQty * sellPrice;
			totalSoldBuyQty += soldQty;
			totalSoldCost += soldQty * avgBuy;
			totalBuyPriceQty += soldQty * avgBuy;
		}

		const unsoldQty = buyQty - soldQty;
		if (unsoldQty > 0) {
			totalUnsoldQty += unsoldQty;
			totalUnsoldAmt += unsoldQty * avgBuy;
		}
	});

	return {
		totalBoughtQty,
		totalSoldQty,
		totalSoldAmt,
		avgSoldPrice: totalSoldQty > 0 ? totalSellPriceQty / totalSoldQty : null,
		avgBuyPriceForSold: totalSoldBuyQty > 0 ? totalBuyPriceQty / totalSoldBuyQty : null,
		totalSoldPL,
		totalSoldCost,
		totalUnsoldQty,
		totalUnsoldAmt,
		avgBuyPrice: totalUnsoldQty > 0 ? totalUnsoldAmt / totalUnsoldQty : null,
	};
}

function getLotStatus(row) {
	const soldQty = row.quantitySold || 0;
	const buyQty = row.quantity || 0;
	if (soldQty >= buyQty) return "SOLD";
	if (soldQty > 0) return "PARTIAL";
	return "HOLDING";
}

function LotStatusBadge({ status }) {
	const theme = useTheme();
	if (status === "SOLD") return null;

	const styles = {
		HOLDING: {
			bg: `${theme.palette.primary.main}20`,
			color: theme.palette.primary.main,
			label: "HOLDING",
		},
		PARTIAL: {
			bg: `${theme.palette.warning.main}22`,
			color: theme.palette.warning.main,
			label: "PARTIAL",
		},
	}[status];

	return (
		<Box
			sx={{
				display: "inline-flex",
				px: 0.75,
				py: "2px",
				borderRadius: "4px",
				bgcolor: styles.bg,
			}}
		>
			<Typography
				sx={{
					fontSize: "0.6rem",
					fontWeight: 700,
					letterSpacing: "0.06em",
					color: styles.color,
					lineHeight: 1.4,
				}}
			>
				{styles.label}
			</Typography>
		</Box>
	);
}

function StockStatusBadge({ isActive }) {
	const theme = useTheme();
	return (
		<Box
			sx={{
				display: "inline-flex",
				px: 1,
				py: "3px",
				borderRadius: "6px",
				bgcolor: isActive
					? `${theme.palette.primary.main}22`
					: `${theme.palette.text.secondary}18`,
				border: `1px solid ${isActive ? theme.palette.primary.main + "44" : theme.palette.divider}`,
			}}
		>
			<Typography
				sx={{
					fontSize: "0.62rem",
					fontWeight: 700,
					letterSpacing: "0.08em",
					color: isActive ? theme.palette.primary.main : theme.palette.text.secondary,
					lineHeight: 1.4,
				}}
			>
				{isActive ? "ACTIVE" : "EXITED"}
			</Typography>
		</Box>
	);
}

function HistoryFooter({ totals, unrealizedPnL }) {
	const theme = useTheme();
	const green = theme.palette.success.main;
	const red = theme.palette.error.main;

	const realizedColor =
		totals.totalSoldPL > 0 ? green : totals.totalSoldPL < 0 ? red : "text.secondary";
	const unrealizedColor =
		unrealizedPnL != null
			? unrealizedPnL > 0 ? green : unrealizedPnL < 0 ? red : "text.secondary"
			: "text.secondary";

	const metrics = [
		{
			label: "Total Bought",
			value: `${totals.totalBoughtQty} units`,
			color: "text.primary",
		},
		{
			label: "Total Sold",
			value: totals.totalSoldQty > 0 ? `${totals.totalSoldQty} units` : "–",
			color: "text.primary",
		},
		{
			label: "Realized P&L",
			value: totals.totalSoldQty > 0
				? `${totals.totalSoldPL >= 0 ? "+" : "−"}${rupee(totals.totalSoldPL)}`
				: "–",
			color: totals.totalSoldQty > 0 ? realizedColor : "text.disabled",
		},
		{
			label: "Unrealized P&L",
			value: unrealizedPnL != null && totals.totalUnsoldQty > 0
				? `${unrealizedPnL >= 0 ? "+" : "−"}${rupee(unrealizedPnL)}`
				: "–",
			color: totals.totalUnsoldQty > 0 ? unrealizedColor : "text.disabled",
		},
	];

	return (
		<Box
			sx={{
				flexShrink: 0,
				borderTop: `1px solid ${theme.palette.divider}`,
				bgcolor: "background.paper",
				display: "grid",
				gridTemplateColumns: "repeat(4, 1fr)",
				px: { xs: 1.5, sm: 2.5 },
				py: { xs: 1.25, sm: 1.5 },
				gap: 1,
			}}
		>
			{metrics.map((m) => (
				<Box key={m.label}>
					<Typography
						sx={{
							fontSize: "0.58rem",
							fontWeight: 700,
							letterSpacing: "0.08em",
							color: "text.secondary",
							textTransform: "uppercase",
							mb: 0.3,
						}}
					>
						{m.label}
					</Typography>
					<Typography
						sx={{
							fontSize: { xs: "0.8rem", sm: "0.9rem" },
							fontWeight: 700,
							color: m.color,
							fontVariantNumeric: "tabular-nums",
							letterSpacing: "-0.01em",
						}}
					>
						{m.value}
					</Typography>
				</Box>
			))}
		</Box>
	);
}

function MovedFrom({ lot, sx }) {
	const from = lot.convertedFrom;
	if (!from) return null;
	return (
		<Typography component="span" sx={{ display: "block", fontSize: "0.62rem", color: "text.disabled", ...sx }}>
			Moved from {from.stockName}: {from.quantity} @ ₹{parseFloat(from.avgPrice).toFixed(2)}
			{from.extraPerShare ? ` + ₹${parseFloat(from.extraPerShare).toFixed(2)} paid later` : ""}
		</Typography>
	);
}

function EnteredAs({ lot, sx }) {
	if (!lot.entered) return null;
	return (
		<Typography component="span" sx={{ display: "block", fontSize: "0.62rem", color: "text.disabled", ...sx }}>
			Entered as {lot.entered.quantity} @ ₹{parseFloat(lot.entered.avgPrice).toFixed(2)}
		</Typography>
	);
}

// The theme pads every button for primary actions; these sit inline with small text.
const inlineButtonSx = {
	minWidth: 0,
	px: 1,
	py: 0.25,
	fontSize: "0.72rem",
	lineHeight: 1.6,
	flexShrink: 0,
	borderRadius: 1,
};

function SplitBanner({ actions, onManage, sx }) {
	const theme = useTheme();
	if (!actions.length) return null;
	return (
		<Box
			role="note"
			sx={{
				display: "flex",
				alignItems: "center",
				gap: 1,
				px: 2,
				py: 0.75,
				bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.12 : 0.07),
				borderBottom: `1px solid ${theme.palette.divider}`,
				flexShrink: 0,
				...sx,
			}}
		>
			<CallSplitIcon sx={{ fontSize: "1rem", color: "primary.main", flexShrink: 0 }} />
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography sx={{ fontSize: "0.72rem", fontWeight: 600, color: "text.primary", lineHeight: 1.4 }}>
					Adjusted for {actions.map(describeAction).join(" and ")}
				</Typography>
				<Typography sx={{ fontSize: "0.66rem", color: "text.secondary", lineHeight: 1.4 }}>
					Older lots are shown in today&apos;s share count.
				</Typography>
			</Box>
			<Button size="small" onClick={onManage} aria-label="Manage splits and bonuses" sx={inlineButtonSx}>
				Manage
			</Button>
		</Box>
	);
}

// Shown only when nothing is recorded, after the lots: a split usually surfaces as a
// quantity that does not match the broker, so the prompt sits where the user is looking.
function SplitPrompt({ onRecord, sx }) {
	return (
		<Box sx={{ display: "flex", alignItems: "center", gap: 0.75, px: 2, py: 1.25, ...sx }}>
			<CallSplitIcon sx={{ fontSize: "0.95rem", color: "text.disabled", flexShrink: 0 }} />
			<Typography sx={{ fontSize: "0.7rem", color: "text.secondary", flex: 1, lineHeight: 1.4 }}>
				Quantity not matching your broker after a split or bonus?
			</Typography>
			<Button size="small" onClick={onRecord} aria-label="Record a split or bonus" sx={inlineButtonSx}>
				Record it
			</Button>
		</Box>
	);
}

function LotCard({ lot, index }) {
	const theme = useTheme();
	const green = theme.palette.success.main;
	const red = theme.palette.error.main;

	const soldQty = lot.quantitySold || 0;
	const buyQty = lot.quantity || 0;
	const unsoldQty = buyQty - soldQty;
	const status = getLotStatus(lot);

	const pnlColor = lot.pnl > 0 ? green : lot.pnl < 0 ? red : "text.secondary";
	const pnlSign = lot.pnl >= 0 ? "+" : "−";

	const statusStyles = {
		SOLD: {
			bg: theme.palette.mode === "dark" ? "rgba(148,163,184,0.12)" : "rgba(148,163,184,0.14)",
			color: theme.palette.text.secondary,
			label: "SOLD",
		},
		PARTIAL: {
			bg: `${theme.palette.warning.main}22`,
			color: theme.palette.warning.main,
			label: "PARTIAL",
		},
		HOLDING: {
			bg: `${theme.palette.primary.main}20`,
			color: theme.palette.primary.main,
			label: "HOLDING",
		},
	}[status];

	return (
		<Box
			sx={{
				px: 2,
				py: 1.1,
				opacity: status === "SOLD" ? 0.7 : 1,
			}}
		>
			<Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 0.5 }}>
				<Typography
					sx={{
						fontSize: "0.62rem",
						fontWeight: 700,
						color: "text.disabled",
						letterSpacing: "0.07em",
						textTransform: "uppercase",
					}}
				>
					Lot {index + 1}
				</Typography>
				<Box sx={{ px: 0.75, py: "2px", borderRadius: 0.75, bgcolor: statusStyles.bg }}>
					<Typography sx={{ fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.06em", color: statusStyles.color }}>
						{statusStyles.label}
					</Typography>
				</Box>
			</Box>

			<Box sx={{ display: "flex", alignItems: "center", gap: 0.6 }}>
				<ArrowDownwardIcon sx={{ fontSize: "0.65rem", color: "text.disabled", flexShrink: 0 }} />
				<Typography sx={{ fontSize: "0.7rem", color: "text.secondary", flex: 1, lineHeight: 1.45 }}>
					{fmtDate(lot.date)}&ensp;{buyQty} qty @ ₹{parseFloat(lot.avgPrice || 0).toFixed(2)}
				</Typography>
				<Typography sx={{ fontSize: "0.7rem", color: "text.secondary", fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
					Cost {rupee(buyQty * (lot.avgPrice || 0))}
				</Typography>
			</Box>
			<EnteredAs lot={lot} sx={{ pl: "18px" }} />
			<MovedFrom lot={lot} sx={{ pl: "18px" }} />

			{soldQty > 0 && (
				<Box sx={{ display: "flex", alignItems: "center", gap: 0.6, mt: 0.3 }}>
					<ArrowUpwardIcon sx={{ fontSize: "0.65rem", color: pnlColor, flexShrink: 0 }} />
					<Typography sx={{ fontSize: "0.7rem", color: "text.secondary", flex: 1, lineHeight: 1.45 }}>
						{fmtDate(lot.dateSold)}&ensp;{soldQty} qty @ ₹{parseFloat(lot.sellingPrice || 0).toFixed(2)}
					</Typography>
					<Typography sx={{ fontSize: "0.7rem", fontWeight: 600, color: pnlColor, fontVariantNumeric: "tabular-nums", flexShrink: 0 }}>
						{pnlSign}{rupee(lot.pnl)}
					</Typography>
				</Box>
			)}

			{status === "PARTIAL" && (
				<Typography sx={{ fontSize: "0.63rem", color: "text.disabled", mt: 0.3, pl: "18px" }}>
					{unsoldQty} shares still held
				</Typography>
			)}
		</Box>
	);
}

function MobileFooter({ totals, unrealizedPnL }) {
	const theme = useTheme();
	const green = theme.palette.success.main;
	const red = theme.palette.error.main;

	const realizedColor = totals.totalSoldPL > 0 ? green : totals.totalSoldPL < 0 ? red : "text.secondary";
	const unrealizedColor = unrealizedPnL != null
		? unrealizedPnL > 0 ? green : unrealizedPnL < 0 ? red : "text.secondary"
		: "text.secondary";

	return (
		<Box sx={{ flexShrink: 0 }}>
			<Divider />
			<Box
				sx={{
					display: "grid",
					gridTemplateColumns: "repeat(2, 1fr)",
					gap: 0,
				}}
			>
				{[
					{ label: "Total Bought", value: `${totals.totalBoughtQty} units`, color: "text.primary" },
					{ label: "Total Sold", value: totals.totalSoldQty > 0 ? `${totals.totalSoldQty} units` : "–", color: "text.primary" },
					{
						label: "Realized P&L",
						value: totals.totalSoldQty > 0
							? `${totals.totalSoldPL >= 0 ? "+" : "−"}${rupee(totals.totalSoldPL)}`
							: "–",
						color: totals.totalSoldQty > 0 ? realizedColor : "text.disabled",
					},
					{
						label: "Unrealized P&L",
						value: unrealizedPnL != null && totals.totalUnsoldQty > 0
							? `${unrealizedPnL >= 0 ? "+" : "−"}${rupee(unrealizedPnL)}`
							: "–",
						color: totals.totalUnsoldQty > 0 ? unrealizedColor : "text.disabled",
					},
				].map((m, i) => (
					<Box
						key={m.label}
						sx={{
							px: 2,
							py: 1.1,
							borderTop: `1px solid ${theme.palette.divider}`,
							borderRight: i % 2 === 0 ? `1px solid ${theme.palette.divider}` : "none",
							pb: i >= 2 ? "calc(1.1 * 8px + env(safe-area-inset-bottom, 8px))" : undefined,
						}}
					>
						<Typography sx={{ fontSize: "0.58rem", fontWeight: 700, letterSpacing: "0.07em", color: "text.disabled", textTransform: "uppercase", mb: 0.3 }}>
							{m.label}
						</Typography>
						<Typography sx={{ fontSize: "0.78rem", fontWeight: 700, color: m.color, fontVariantNumeric: "tabular-nums" }}>
							{m.value}
						</Typography>
					</Box>
				))}
			</Box>
		</Box>
	);
}

const hcSx = {
	fontWeight: 700,
	whiteSpace: "nowrap",
	fontSize: "0.68rem",
	letterSpacing: "0.06em",
	textTransform: "uppercase",
	color: "text.secondary",
	py: 1.25,
	bgcolor: "background.elevated",
	borderBottom: "2px solid",
	borderColor: "divider",
};

const numSx = {
	whiteSpace: "nowrap",
	fontSize: "0.82rem",
	py: 1.1,
	textAlign: "right",
	fontVariantNumeric: "tabular-nums",
};

const dateSx = {
	whiteSpace: "nowrap",
	fontSize: "0.82rem",
	py: 1.1,
};

export default function StockHistoryModal({ open, onClose, stock, stockName, history }) {
	const { ltpMap } = useMarketPrices();
	const theme = useTheme();
	const { data: allActions = [] } = useQuery({ ...corporateActionsQuery, enabled: open });
	const stockId = stock?._id ?? history[0]?.stockId;
	const actions = useMemo(
		() => allActions.filter((a) => String(a.stockId) === String(stockId)),
		[allActions, stockId],
	);
	const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
	const [splitsOpen, setSplitsOpen] = useState(false);
	const openSplits = () => setSplitsOpen(true);
	const [moveOpen, setMoveOpen] = useState(false);
	const openMove = () => setMoveOpen(true);
	const splitDialog = (
		<SplitDialog
			open={splitsOpen}
			onClose={() => setSplitsOpen(false)}
			stockId={stockId ? String(stockId) : undefined}
			stockName={stockName}
			actions={actions}
			isinChange={stock?.isinChange}
			suggestion={stock?.priceHint}
		/>
	);

	const moveDialog = (
		<MoveStockDialog
			open={moveOpen}
			onClose={() => setMoveOpen(false)}
			onMoved={() => {
				setMoveOpen(false);
				onClose();
			}}
			stock={stock}
		/>
	);

	// Oldest first: the FIFO order.
	const sortedHistory = useMemo(
		() => history.slice().sort((a, b) => new Date(a.date) - new Date(b.date)),
		[history],
	);

	const totals = useMemo(() => computeHistoryTotals(sortedHistory), [sortedHistory]);

	const isActive = (stock?.quantity ?? 0) > 0;

	const ltp = ltpMap?.[stockName]?.ltp ?? null;
	const unrealizedPnL = useMemo(() => {
		if (ltp == null || totals.totalUnsoldQty === 0 || totals.avgBuyPrice == null) return null;
		return (ltp - totals.avgBuyPrice) * totals.totalUnsoldQty;
	}, [ltp, totals]);

	const hasSameDateLots = useMemo(() => {
		const seen = new Set();
		for (const row of history) {
			const d = row.date ? new Date(row.date).toISOString().split("T")[0] : null;
			if (d) {
				if (seen.has(d)) return true;
				seen.add(d);
			}
		}
		return false;
	}, [history]);

	if (isMobile) {
		return (
			<SwipeableDrawer
				anchor="bottom"
				open={open}
				onClose={onClose}
				onOpen={() => {}}
				disableSwipeToOpen
				PaperProps={{
					sx: {
						borderRadius: "16px 16px 0 0",
						maxHeight: "90vh",
						display: "flex",
						flexDirection: "column",
					},
				}}
			>
				<Box sx={{ display: "flex", justifyContent: "center", pt: 1.5, pb: 0.5, flexShrink: 0 }}>
					<Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "divider" }} />
				</Box>

				<Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", px: 2, pt: 0.5, pb: 1, flexShrink: 0 }}>
					<Box>
						<Box sx={{ display: "flex", alignItems: "center", gap: 0.75, mb: 0.25 }}>
							<Typography sx={{ fontSize: "0.95rem", fontWeight: 700 }}>{stockName}</Typography>
							<StockStatusBadge isActive={isActive} />
						</Box>
						<Typography sx={{ fontSize: "0.68rem", color: "text.secondary", letterSpacing: "0.04em" }}>
							{symbolLine(stock, stockName)}
						</Typography>
					</Box>
					<IconButton size="small" onClick={onClose} aria-label="Close" sx={{ mt: -0.25 }}>
						<CloseIcon fontSize="small" />
					</IconButton>
				</Box>

				<Divider sx={{ flexShrink: 0 }} />

				<UnlistedNotice stock={stock} onMove={openMove} />
			<SplitCheckNotice stock={stock} onRecord={openSplits} />
			<PriceHintNotice stock={stock} onRecord={openSplits} />
			<SplitBanner actions={actions} onManage={openSplits} />

				{hasSameDateLots && (
					<Box sx={{ px: 2, py: 0.75, bgcolor: "action.hover", flexShrink: 0 }}>
						<Typography sx={{ fontSize: "0.65rem", color: "text.secondary", lineHeight: 1.4 }}>
							Multiple lots on the same day: shares are distributed proportionally during a sell.
						</Typography>
					</Box>
				)}

				<Box sx={{ flex: 1, overflowY: "auto" }}>
					{sortedHistory.length === 0 ? (
						<Box sx={{ py: 4, textAlign: "center" }}>
							<Typography variant="body2" color="text.secondary">No history yet</Typography>
						</Box>
					) : (
						sortedHistory.map((lot, i) => (
							<Box key={lot._id}>
								<LotCard lot={lot} index={i} />
								{i < sortedHistory.length - 1 && <Divider />}
							</Box>
						))
					)}
					{sortedHistory.length > 0 && actions.length === 0 && !stock?.isinChange && !stock?.priceHint && !stock?.unlisted && (
						<>
							<Divider />
							<SplitPrompt onRecord={openSplits} />
						</>
					)}
				</Box>

				<MobileFooter totals={totals} unrealizedPnL={unrealizedPnL} />
				{splitDialog}
				{moveDialog}
			</SwipeableDrawer>
		);
	}

	return (
		<Modal open={open} onClose={onClose}>
			<Box
				sx={{
					position: "absolute",
					top: "50%",
					left: "50%",
					transform: "translate(-50%, -50%)",
					width: "96vw",
					maxWidth: 1100,
					maxHeight: "88vh",
					bgcolor: "background.paper",
					border: `1px solid ${theme.palette.divider}`,
					boxShadow: 16,
					borderRadius: 2,
					display: "flex",
					flexDirection: "column",
					overflow: "hidden",
				}}
			>
				<Box
					sx={{
						display: "flex",
						justifyContent: "space-between",
						alignItems: "flex-start",
						px: { xs: 2, sm: 3 },
						pt: { xs: 2, sm: 2.5 },
						pb: { xs: 1.5, sm: 2 },
						flexShrink: 0,
						borderBottom: `1px solid ${theme.palette.divider}`,
					}}
				>
					<Box>
						<Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 0.4 }}>
							<Typography
								sx={{
									fontSize: { xs: "1.1rem", sm: "1.25rem" },
									fontWeight: 700,
									letterSpacing: "-0.01em",
									lineHeight: 1,
								}}
							>
								{stockName}
							</Typography>
							<StockStatusBadge isActive={isActive} />
						</Box>
						<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", letterSpacing: "0.05em" }}>
							{symbolLine(stock, stockName)} · Transaction History
						</Typography>
					</Box>
					<IconButton onClick={onClose} aria-label="Close" size="small" sx={{ mt: -0.5 }}>
						<CloseIcon />
					</IconButton>
				</Box>

				<UnlistedNotice stock={stock} onMove={openMove} sx={{ px: 3 }} />
				<SplitCheckNotice stock={stock} onRecord={openSplits} sx={{ px: 3 }} />
				<PriceHintNotice stock={stock} onRecord={openSplits} sx={{ px: 3 }} />
				<SplitBanner actions={actions} onManage={openSplits} sx={{ px: 3 }} />

				{hasSameDateLots && (
					<Box
						sx={{
							px: 3,
							py: 0.75,
							bgcolor: (t) => t.palette.mode === "dark" ? "rgba(148,163,184,0.08)" : "rgba(148,163,184,0.10)",
							borderBottom: `1px solid ${theme.palette.divider}`,
							flexShrink: 0,
						}}
					>
						<Typography variant="caption" color="text.secondary">
							Multiple lots purchased on the same day: shares are distributed proportionally across those lots during a sell.
						</Typography>
					</Box>
				)}

				<TableContainer sx={{ flex: 1, overflow: "auto" }}>
					<Table size="small" stickyHeader>
						<TableHead>
							<TableRow>
								<TableCell sx={{ ...hcSx, width: 60 }}>Lot</TableCell>
								<TableCell sx={hcSx}>Buy Date</TableCell>
								<TableCell sx={{ ...hcSx, textAlign: "right" }}>Qty</TableCell>
								<TableCell sx={{ ...hcSx, textAlign: "right" }}>Buy Price</TableCell>
								<TableCell sx={{ ...hcSx, textAlign: "right" }}>Cost</TableCell>
								<TableCell sx={hcSx}>Sell Date</TableCell>
								<TableCell sx={{ ...hcSx, textAlign: "right" }}>Sell Price</TableCell>
								<TableCell sx={{ ...hcSx, textAlign: "right" }}>P&L</TableCell>
								<TableCell sx={{ ...hcSx, textAlign: "center" }}>Status</TableCell>
							</TableRow>
						</TableHead>
						<TableBody>
							{sortedHistory.map((row, index) => {
								const soldQty = row.quantitySold || 0;
								const buyQty = row.quantity || 0;
								const status = getLotStatus(row);
								const isSold = status === "SOLD";

								const pnlColor =
									row.pnl > 0 ? theme.palette.success.main
									: row.pnl < 0 ? theme.palette.error.main
									: "inherit";

								return (
									<TableRow
										key={row._id}
										sx={{
											opacity: isSold ? 0.65 : 1,
											"& td": { borderColor: "divider" },
											"&:hover": { bgcolor: "action.hover" },
										}}
									>
										<TableCell sx={{ ...dateSx, pl: { xs: 2, sm: 3 } }}>
											<Typography
												sx={{
													fontSize: "0.7rem",
													fontWeight: 700,
													color: "text.secondary",
													fontVariantNumeric: "tabular-nums",
													letterSpacing: "0.04em",
												}}
											>
												L{index + 1}
											</Typography>
										</TableCell>

										<TableCell sx={dateSx}>{dateFormatter(row.date)}</TableCell>

										<TableCell sx={numSx}>
											{status === "PARTIAL"
												? <Typography component="span" sx={{ fontSize: "0.82rem", fontVariantNumeric: "tabular-nums" }}>
													<Typography component="span" sx={{ fontWeight: 700, color: "warning.main", fontSize: "inherit" }}>{soldQty}</Typography>
													<Typography component="span" sx={{ color: "text.disabled", fontSize: "inherit" }}>/{buyQty}</Typography>
												</Typography>
												: buyQty}
											<EnteredAs lot={row} />
											<MovedFrom lot={row} />
										</TableCell>

										<TableCell sx={numSx}>
											{row.avgPrice !== undefined ? `₹${parseFloat(row.avgPrice).toFixed(2)}` : "–"}
										</TableCell>

										<TableCell sx={numSx}>
											{row.avgPrice !== undefined ? rupee(buyQty * row.avgPrice) : "–"}
										</TableCell>

										<TableCell sx={dateSx}>
											{row.dateSold ? dateFormatter(row.dateSold) : "–"}
										</TableCell>

										<TableCell sx={numSx}>
											{row.sellingPrice !== undefined && soldQty > 0
												? `₹${parseFloat(row.sellingPrice).toFixed(2)}`
												: "–"}
										</TableCell>

										<TableCell
											sx={{
												...numSx,
												fontWeight: 700,
												color: pnlColor,
											}}
										>
											{row.pnl != null && soldQty > 0
												? `${row.pnl >= 0 ? "+" : "−"}${rupee(row.pnl)}`
												: "–"}
										</TableCell>

										<TableCell sx={{ ...dateSx, textAlign: "center" }}>
											<LotStatusBadge status={status} />
										</TableCell>
									</TableRow>
								);
							})}
						</TableBody>
					</Table>
					{sortedHistory.length > 0 && actions.length === 0 && !stock?.isinChange && !stock?.priceHint && !stock?.unlisted && (
						<SplitPrompt onRecord={openSplits} sx={{ px: 3, borderTop: `1px solid ${theme.palette.divider}` }} />
					)}
				</TableContainer>

				<HistoryFooter totals={totals} unrealizedPnL={unrealizedPnL} />
				{splitDialog}
				{moveDialog}
			</Box>
		</Modal>
	);
}

StockHistoryModal.propTypes = {
	open: PropTypes.bool.isRequired,
	onClose: PropTypes.func.isRequired,
	stockName: PropTypes.string.isRequired,
	history: PropTypes.array.isRequired,
	stock: PropTypes.object,
};
