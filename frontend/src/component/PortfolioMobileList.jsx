/* eslint-disable react/prop-types */
import { memo, useCallback, useState, Fragment } from "react";
import {
	Box,
	Paper,
	Typography,
	Divider,
	SwipeableDrawer,
	Button,
	useTheme,
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import RemoveIcon from "@mui/icons-material/Remove";
import BarChartIcon from "@mui/icons-material/BarChart";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { computeDormantMetrics, liveStockMetrics, priceDayChange, priceFor } from "../util/portfolioMetrics.mjs";
import { percent, rupee, signedRupee } from "../util/format.mjs";
import { useMarketPrices } from "../context/MarketDataContext";
import { SplitCheckChip } from "./SplitCheck";
import { UnlistedChip } from "./ListingStatus";
import { exchangeLine } from "../util/stockLabels.mjs";
import { needsSplitCheck } from "../util/splits.mjs";

const pct = percent;

function ActiveStockRow({ stock, activeStockMetrics, onTap }) {
	const { ltpMap } = useMarketPrices();
	const theme = useTheme();
	const green = theme.palette.success.main;
	const red = theme.palette.error.main;

	const metrics = activeStockMetrics[stock._id];
	const totalInvested = metrics?.totalInvested ?? 0;
	const avgPrice = metrics?.avgPrice ?? stock.avgPrice;
	const live = priceFor(stock, ltpMap);
	const ltp = live?.ltp ?? null;

	const { pnl, pnlPct, dayChangePct } = liveStockMetrics({
		quantity: stock.quantity,
		avgPrice,
		totalInvested,
		live,
	});

	const pnlColor = pnl === null ? "text.secondary" : pnl > 0 ? green : pnl < 0 ? red : "text.secondary";

	return (
		<Box
			onClick={onTap}
			sx={{
				px: 2,
				py: 1.5,
				cursor: "pointer",
				userSelect: "none",
				"&:active": { bgcolor: "action.hover" },
				transition: "background-color 0.1s",
			}}
		>
			<Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.25 }}>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
					Qty. {stock.quantity}&nbsp;&nbsp;•&nbsp;&nbsp;Avg. {rupee(avgPrice)}
				</Typography>
				<Typography sx={{ fontSize: "0.72rem", fontWeight: 500, color: pnlColor }}>
					{pct(pnlPct) ?? "–"}
				</Typography>
			</Box>

			<Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 0.25 }}>
				<Typography sx={{ fontSize: "0.98rem", fontWeight: 600, letterSpacing: "-0.01em" }}>
					{stock.stockName}
					<SplitCheckChip stock={stock} />
					<UnlistedChip stock={stock} />
				</Typography>
				<Typography sx={{ fontSize: "0.95rem", fontWeight: 600, color: pnlColor }}>
					{signedRupee(pnl)}
				</Typography>
			</Box>

			<Box sx={{ display: "flex", justifyContent: "space-between" }}>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
					Invested {rupee(totalInvested, { decimals: 0 })}
				</Typography>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
					LTP {ltp !== null ? rupee(ltp) : "–"}
					{dayChangePct !== null && (
						<Box
							component="span"
							sx={{ color: dayChangePct >= 0 ? green : red, ml: 0.5 }}
						>
							({pct(dayChangePct)})
						</Box>
					)}
				</Typography>
			</Box>
		</Box>
	);
}

function DormantStockRow({ stock, historyByStockId, onTap }) {
	const theme = useTheme();
	const green = theme.palette.success.main;
	const red = theme.palette.error.main;

	const d = computeDormantMetrics(historyByStockId[stock._id] || []);
	const pnlColor = d.totalPnl > 0 ? green : d.totalPnl < 0 ? red : "text.secondary";
	const pnlPct =
		d.avgBuyPrice > 0
			? ((d.avgSellPrice - d.avgBuyPrice) / d.avgBuyPrice) * 100
			: null;

	return (
		<Box
			onClick={onTap}
			sx={{
				px: 2,
				py: 1.5,
				cursor: "pointer",
				userSelect: "none",
				"&:active": { bgcolor: "action.hover" },
				transition: "background-color 0.1s",
			}}
		>
			<Box sx={{ display: "flex", justifyContent: "space-between", mb: 0.25 }}>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
					Qty. {d.totalSoldQty}&nbsp;&nbsp;•&nbsp;&nbsp;Avg. {rupee(d.avgBuyPrice)}
				</Typography>
				<Typography sx={{ fontSize: "0.72rem", fontWeight: 500, color: pnlColor }}>
					{pct(pnlPct) ?? "–"}
				</Typography>
			</Box>

			<Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", mb: 0.25 }}>
				<Typography sx={{ fontSize: "0.98rem", fontWeight: 600, letterSpacing: "-0.01em" }}>
					{stock.stockName}
					<UnlistedChip stock={stock} />
				</Typography>
				<Typography sx={{ fontSize: "0.95rem", fontWeight: 600, color: pnlColor }}>
					{signedRupee(d.totalPnl)}
				</Typography>
			</Box>

			<Box sx={{ display: "flex", justifyContent: "space-between" }}>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
					Invested {rupee(d.totalSoldCost, { decimals: 0 })}
				</Typography>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
					Sold at {rupee(d.avgSellPrice)}
				</Typography>
			</Box>
		</Box>
	);
}

function ActionSheet({
	stock,
	activeTab,
	onClose,
	onAdd,
	onSell,
	onViewHistory,
	onChart,
	onDelete,
}) {
	const theme = useTheme();
	const green = theme.palette.success.main;
	const red = theme.palette.error.main;

	const { ltpMap } = useMarketPrices();
	const isActive = activeTab === 0;
	const paused = needsSplitCheck(stock);
	const live = stock ? ltpMap[stock?.stockName] : null;
	const ltp = live?.ltp ?? null;
	const { change: dayChange, pct: dayChangePct } = priceDayChange(live);
	const dayColor = dayChange === null ? "text.secondary" : dayChange >= 0 ? green : red;

	const handleAdd = useCallback(() => { onClose(); onAdd(stock); }, [onClose, onAdd, stock]);
	const handleSell = useCallback(() => { onClose(); onSell(stock._id); }, [onClose, onSell, stock]);
	const handleHistory = useCallback(() => { onClose(); onViewHistory(stock); }, [onClose, onViewHistory, stock]);
	const handleChart = useCallback(() => { onClose(); onChart(stock); }, [onClose, onChart, stock]);
	const handleDelete = useCallback(() => { onClose(); onDelete(stock); }, [onClose, onDelete, stock]);

	return (
		<SwipeableDrawer
			anchor="bottom"
			open={!!stock}
			onClose={onClose}
			onOpen={() => {}}
			disableSwipeToOpen
			PaperProps={{
				sx: {
					borderRadius: "16px 16px 0 0",
					px: 2,
					pt: 1,
					pb: 3,
					maxWidth: 600,
					mx: "auto",
					left: 0,
					right: 0,
				},
			}}
		>
			<Box sx={{ display: "flex", justifyContent: "center", mb: 2 }}>
				<Box sx={{ width: 36, height: 4, borderRadius: 2, bgcolor: "divider" }} />
			</Box>

			<Box sx={{ mb: 2 }}>
				<Typography variant="h6" fontWeight={700} letterSpacing="-0.01em">
					{stock?.stockName}
				</Typography>
				{isActive && ltp !== null && (
					<Box sx={{ display: "flex", alignItems: "center", gap: 1, mt: 0.25 }}>
						<Typography variant="body2" color="text.secondary">{exchangeLine(stock)}</Typography>
						<Typography variant="body2" fontWeight={600} sx={{ color: dayColor }}>
							{rupee(ltp)}
						</Typography>
						{dayChange !== null && (
							<Typography variant="body2" sx={{ color: dayColor }}>
								{signedRupee(dayChange)} ({pct(dayChangePct)})
							</Typography>
						)}
					</Box>
				)}
				{isActive && ltp === null && (
					<Typography variant="body2" color="text.secondary">{exchangeLine(stock)} · price unavailable</Typography>
				)}
			</Box>

			<Divider sx={{ mb: 2 }} />

			{paused && (
				<Typography sx={{ fontSize: "0.75rem", color: "text.secondary", mb: 1.25 }}>
					Adding and selling are paused: its ISIN changed, which usually means a split. Open History to
					confirm.
				</Typography>
			)}

			<Box sx={{ display: "flex", gap: 1.5, mb: 1.5 }}>
				<Button
					fullWidth
					variant="contained"
					color="secondary"
					size="large"
					startIcon={<AddIcon />}
					onClick={handleAdd}
					disabled={paused}
					sx={{ borderRadius: 2, py: 1.25, fontWeight: 700 }}
				>
					Add
				</Button>
				{isActive && (
					<Button
						fullWidth
						variant="contained"
						color="primary"
						size="large"
						startIcon={<RemoveIcon />}
						onClick={handleSell}
						disabled={paused}
						sx={{ borderRadius: 2, py: 1.25, fontWeight: 700 }}
					>
						Sell
					</Button>
				)}
			</Box>

			<Box sx={{ display: "flex", gap: 1.5, mb: 1.5 }}>
				<Button
					fullWidth
					variant="outlined"
					color="primary"
					size="large"
					startIcon={<BarChartIcon />}
					onClick={handleChart}
					sx={{ borderRadius: 2, py: 1.25 }}
				>
					Chart
				</Button>
				<Button
					fullWidth
					variant="outlined"
					color="secondary"
					size="large"
					startIcon={<BarChartIcon />}
					onClick={handleHistory}
					sx={{ borderRadius: 2, py: 1.25 }}
				>
					History
				</Button>
			</Box>
			<Button
				fullWidth
				variant="outlined"
				color="error"
				size="large"
				startIcon={<DeleteOutlineIcon />}
				onClick={handleDelete}
				sx={{ borderRadius: 2, py: 1.25 }}
			>
				Delete
			</Button>
		</SwipeableDrawer>
	);
}

function PortfolioMobileList({
	stocks,
	activeTab,
	historyByStockId,
	activeStockMetrics,
	onAdd,
	onSell,
	onViewHistory,
	onChart,
	onDelete,
}) {
	const [selectedStock, setSelectedStock] = useState(null);

	if (stocks.length === 0) {
		return (
			<Paper elevation={1} sx={{ mb: 4, p: 3, textAlign: "center", borderRadius: 2 }}>
				<Typography variant="h6" color="text.secondary" gutterBottom>
					{activeTab === 0 ? "No active stocks in your portfolio" : "No dormant stocks"}
				</Typography>
				<Typography variant="body2" color="text.secondary">
					{activeTab === 0
						? "Start by adding a stock to track your investments"
						: "Stocks become dormant when you sell all shares"}
				</Typography>
			</Paper>
		);
	}

	return (
		<>
			<Paper elevation={1} sx={{ borderRadius: 2, overflow: "hidden", mb: 4 }}>
				{stocks.map((stock, i) => (
					<Fragment key={stock._id}>
						{activeTab === 0 ? (
							<ActiveStockRow
								stock={stock}
								activeStockMetrics={activeStockMetrics}
								onTap={() => setSelectedStock(stock)}
							/>
						) : (
							<DormantStockRow
								stock={stock}
								historyByStockId={historyByStockId}
								onTap={() => setSelectedStock(stock)}
							/>
						)}
						{i < stocks.length - 1 && <Divider />}
					</Fragment>
				))}
			</Paper>

			<ActionSheet
				stock={selectedStock}
				activeTab={activeTab}
				activeStockMetrics={activeStockMetrics}
				onClose={() => setSelectedStock(null)}
				onAdd={onAdd}
				onSell={onSell}
				onViewHistory={onViewHistory}
				onChart={onChart}
				onDelete={onDelete}
			/>
		</>
	);
}

const MemoizedPortfolioMobileList = memo(PortfolioMobileList);
export default MemoizedPortfolioMobileList;
