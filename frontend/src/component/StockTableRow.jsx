/* eslint-disable react/prop-types */
import { TableRow, TableCell, Box, Typography } from "@mui/material";
import { memo, useCallback, useMemo } from "react";
import PropTypes from "prop-types";
import StockActions from "./StockActions";
import PnlBadge from "./ui/PnlBadge";
import { computeDormantMetrics, liveStockMetrics } from "../util/portfolioMetrics.mjs";
import { rupee } from "../util/format.mjs";
import { SplitCheckChip } from "./SplitCheck";
import { UnlistedChip } from "./ListingStatus";
import { exchangeLine } from "../util/stockLabels.mjs";

function StockNameCell({ name, stock }) {
	return (
		<Box>
			<Typography
				sx={{ fontWeight: 600, fontSize: "0.875rem", lineHeight: 1.3 }}
			>
				{name}
				<SplitCheckChip stock={stock} />
				<UnlistedChip stock={stock} />
			</Typography>
			<Typography
				sx={{
					fontSize: "0.65rem",
					fontWeight: 600,
					color: "text.secondary",
					letterSpacing: "0.06em",
					lineHeight: 1,
					mt: 0.2,
				}}
			>
				{exchangeLine(stock)}
			</Typography>
		</Box>
	);
}

function StockTableRow({
	stock,
	activeTab,
	historyByStockId,
	activeStockMetrics,
	liveData,
	onAdd,
	onSell,
	onViewHistory,
	onChart,
	onDelete,
}) {
	const handleAdd = useCallback(() => onAdd(stock), [onAdd, stock]);
	const handleViewHistory = useCallback(
		() => onViewHistory(stock),
		[onViewHistory, stock],
	);
	const handleChart = useCallback(() => onChart(stock), [onChart, stock]);
	const handleDelete = useCallback(() => onDelete(stock), [onDelete, stock]);
	const handleSell = useCallback(() => onSell(stock._id), [onSell, stock._id]);

	const dormantMetrics = useMemo(
		() =>
			activeTab === 1
				? computeDormantMetrics(historyByStockId[stock._id] || [])
				: null,
		[activeTab, historyByStockId, stock._id],
	);

	const activeMetrics = useMemo(() => {
		if (activeTab === 1) return null;
		const metrics = activeStockMetrics[stock._id];
		return liveStockMetrics({
			quantity: stock.quantity,
			avgPrice: metrics?.avgPrice ?? stock.avgPrice,
			totalInvested: metrics?.totalInvested ?? 0,
			live: stock.isinChange || stock.priceHint ? undefined : liveData,
		});
	}, [activeTab, stock, activeStockMetrics, liveData]);

	if (activeTab === 1 && dormantMetrics) {
		const {
			totalSoldQty,
			totalSoldCost,
			totalSellValue,
			totalPnl,
			avgBuyPrice,
			avgSellPrice,
		} = dormantMetrics;

		const dormantPct = totalSoldCost > 0 ? (totalPnl / totalSoldCost) * 100 : null;

		return (
			<TableRow hover sx={{ "& td": { py: 1.2 } }}>
				<TableCell><StockNameCell name={stock.stockName} stock={stock} /></TableCell>
				<TableCell align="right">{totalSoldQty}</TableCell>
				<TableCell align="right">{rupee(avgBuyPrice)}</TableCell>
				<TableCell align="right">{rupee(totalSoldCost)}</TableCell>
				<TableCell align="right">{rupee(avgSellPrice)}</TableCell>
				<TableCell align="right">{rupee(totalSellValue)}</TableCell>
				<TableCell align="right">
					<PnlBadge value={totalPnl} pct={dormantPct} />
				</TableCell>
				<TableCell align="center">
					<StockActions
						onAdd={handleAdd}
						onSell={null}
						onViewHistory={handleViewHistory}
						onDelete={handleDelete}
						canSell={false}
					/>
				</TableCell>
			</TableRow>
		);
	}

	const { totalInvested, currentValue, pnl, pnlPct, avgPrice, ltp } = activeMetrics;

	return (
		<TableRow hover sx={{ "& td": { py: 1.2 } }}>
			<TableCell><StockNameCell name={stock.stockName} stock={stock} /></TableCell>
			<TableCell align="right">{stock.quantity}</TableCell>
			<TableCell align="right">{rupee(avgPrice)}</TableCell>
			<TableCell align="right">{rupee(totalInvested)}</TableCell>
			<TableCell align="right">{rupee(ltp)}</TableCell>
			<TableCell align="right">{rupee(currentValue)}</TableCell>
			<TableCell align="right">
				{pnl !== null
					? <PnlBadge value={pnl} pct={pnlPct} />
					: <Typography sx={{ fontSize: "0.875rem", color: "text.disabled" }}>–</Typography>
				}
			</TableCell>
			<TableCell align="center">
				<StockActions
					onAdd={handleAdd}
					onSell={handleSell}
					onViewHistory={handleViewHistory}
					onChart={handleChart}
					onDelete={handleDelete}
					canSell={stock.quantity > 0}
					paused={Boolean(stock.isinChange)}
				/>
			</TableCell>
		</TableRow>
	);
}

StockTableRow.propTypes = {
	stock: PropTypes.shape({
		_id: PropTypes.string.isRequired,
		stockName: PropTypes.string.isRequired,
		quantity: PropTypes.number.isRequired,
		avgPrice: PropTypes.number.isRequired,
	}).isRequired,
	activeTab: PropTypes.number.isRequired,
	historyByStockId: PropTypes.object.isRequired,
	activeStockMetrics: PropTypes.object.isRequired,
	liveData: PropTypes.shape({ ltp: PropTypes.number, cp: PropTypes.number }),
	onAdd: PropTypes.func.isRequired,
	onSell: PropTypes.func.isRequired,
	onViewHistory: PropTypes.func.isRequired,
	onDelete: PropTypes.func.isRequired,
};

const MemoizedStockTableRow = memo(StockTableRow);
export default MemoizedStockTableRow;
