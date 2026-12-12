/* eslint-disable react/prop-types */
import { Box, IconButton, Tooltip } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import RemoveIcon from "@mui/icons-material/Remove";
import DeleteIcon from "@mui/icons-material/Delete";
import BarChartIcon from "@mui/icons-material/BarChart";
import TimelineIcon from "@mui/icons-material/Timeline";

export default function StockActions({
	onAdd,
	onSell,
	onViewHistory,
	onChart,
	onDelete,
	canSell,
	paused = false,
}) {
	const pausedTitle = "Paused until you confirm the split";
	return (
		<Box sx={{ display: "flex", alignItems: "center", gap: 0.25, justifyContent: "center" }}>
			<Tooltip title={paused ? pausedTitle : "Add lot"} describeChild>
				<span>
					<IconButton
						size="small"
						aria-label="Add lot"
						onClick={paused ? undefined : onAdd}
						disabled={paused}
						sx={{
							color: "text.secondary",
							"&:hover": { color: "primary.main", bgcolor: "primary.main" + "1a" },
						}}
					>
						<AddIcon sx={{ fontSize: "1rem" }} />
					</IconButton>
				</span>
			</Tooltip>
			<Tooltip title={paused ? pausedTitle : canSell ? "Sell" : "No shares to sell"} describeChild>
				<span>
					<IconButton
						size="small"
						aria-label="Sell"
						onClick={canSell && !paused ? onSell : undefined}
						disabled={!canSell || paused}
						sx={{
							color: canSell ? "text.secondary" : "text.disabled",
							"&:hover": { color: "warning.main", bgcolor: "warning.main" + "1a" },
						}}
					>
						<RemoveIcon sx={{ fontSize: "1rem" }} />
					</IconButton>
				</span>
			</Tooltip>
			<Tooltip title="Chart">
				<IconButton
					size="small"
					aria-label="Chart"
					onClick={onChart}
					sx={{
						color: "text.secondary",
						"&:hover": { color: "primary.main", bgcolor: "primary.main" + "1a" },
					}}
				>
					<TimelineIcon sx={{ fontSize: "1rem" }} />
				</IconButton>
			</Tooltip>
			<Tooltip title="History">
				<IconButton
					size="small"
					aria-label="History"
					onClick={onViewHistory}
					sx={{
						color: "text.secondary",
						"&:hover": { color: "info.main", bgcolor: "info.main" + "1a" },
					}}
				>
					<BarChartIcon sx={{ fontSize: "1rem" }} />
				</IconButton>
			</Tooltip>
			<Tooltip title="Delete stock">
				<IconButton
					size="small"
					aria-label="Delete stock"
					onClick={onDelete}
					sx={{
						color: "error.main",
						"&:hover": { bgcolor: "error.main" + "1a" },
					}}
				>
					<DeleteIcon sx={{ fontSize: "1rem" }} />
				</IconButton>
			</Tooltip>
		</Box>
	);
}
