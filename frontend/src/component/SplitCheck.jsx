import PropTypes from "prop-types";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Alert, Box, Button, Tooltip, Typography, useTheme } from "@mui/material";
import { alpha } from "@mui/material/styles";
import { confirmNoSplit, dismissPriceHint } from "../util/api/stocks.mjs";
import { describeHint, fmtShortDate, hasPriceHint, hintFactor, needsSplitCheck } from "../util/splits.mjs";
import { rupee } from "../util/format.mjs";

const compactButtonSx = { minWidth: 0, px: 1.25, py: 0.4, fontSize: "0.74rem", lineHeight: 1.6, borderRadius: 1 };

export function SplitCheckChip({ stock }) {
	const theme = useTheme();
	if (!needsSplitCheck(stock) && !hasPriceHint(stock)) return null;
	const title = needsSplitCheck(stock)
		? "Its ISIN changed, which usually means a split. Open its history to confirm."
		: "Your buy price looks like it is from before a split or bonus. Open its history to check.";
	return (
		<Tooltip title={title}>
			<Box
				component="span"
				sx={{
					display: "inline-flex",
					alignItems: "center",
					ml: 0.75,
					px: 0.6,
					py: "1px",
					borderRadius: 0.75,
					bgcolor: alpha(theme.palette.warning.main, 0.16),
					color: theme.palette.mode === "dark" ? "warning.light" : "warning.dark",
					fontSize: "0.58rem",
					fontWeight: 700,
					letterSpacing: "0.06em",
					verticalAlign: "middle",
				}}
			>
				SPLIT?
			</Box>
		</Tooltip>
	);
}
SplitCheckChip.propTypes = { stock: PropTypes.object };

// Shown at the top of a flagged stock's history: the place the user can act on it.
export function SplitCheckNotice({ stock, onRecord, sx }) {
	const theme = useTheme();
	const queryClient = useQueryClient();
	const noSplit = useMutation({
		mutationFn: () => confirmNoSplit(stock._id),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["stocks"] }),
	});
	if (!needsSplitCheck(stock)) return null;
	const { fromIsin, toIsin } = stock.isinChange;

	return (
		<Box
			role="alert"
			sx={{
				px: 2,
				py: 1.25,
				bgcolor: alpha(theme.palette.warning.main, theme.palette.mode === "dark" ? 0.14 : 0.1),
				borderBottom: `1px solid ${theme.palette.divider}`,
				borderLeft: `3px solid ${theme.palette.warning.main}`,
				flexShrink: 0,
				...sx,
			}}
		>
			<Typography sx={{ fontSize: "0.8rem", fontWeight: 700, mb: 0.25 }}>
				Looks like {stock.stockName} had a split
			</Typography>
			<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", lineHeight: 1.5 }}>
				Its ISIN changed from {fromIsin} to {toIsin}. Your holding still shows the old share count, so
				adding and selling are paused until you record the split or confirm nothing changed.
				{hasPriceHint(stock) && ` Your buy prices suggest ${describeHint(stock.priceHint)}.`}
			</Typography>
			{noSplit.isError && (
				<Alert severity="error" sx={{ mt: 1, py: 0 }}>
					{noSplit.error.message}
				</Alert>
			)}
			<Box sx={{ display: "flex", gap: 1, mt: 1 }}>
				<Button size="small" variant="contained" onClick={onRecord} sx={compactButtonSx}>
					Record split
				</Button>
				<Button
					size="small"
					color="inherit"
					onClick={() => noSplit.mutate()}
					disabled={noSplit.isPending}
					sx={{ ...compactButtonSx, color: "text.secondary" }}
				>
					No split
				</Button>
			</Box>
		</Box>
	);
}
SplitCheckNotice.propTypes = { stock: PropTypes.object, onRecord: PropTypes.func.isRequired, sx: PropTypes.object };

// For a holding whose buy price, not its ISIN, suggests a missing split or bonus.
// Only advice: nothing is paused.
export function PriceHintNotice({ stock, onRecord, sx }) {
	const theme = useTheme();
	const queryClient = useQueryClient();
	const dismiss = useMutation({
		mutationFn: () => dismissPriceHint(stock._id),
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["stocks"] }),
	});
	if (!hasPriceHint(stock) || needsSplitCheck(stock)) return null;
	const hint = stock.priceHint;

	return (
		<Box
			role="note"
			aria-label="Possible split or bonus"
			sx={{
				px: 2,
				py: 1.25,
				bgcolor: alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.12 : 0.07),
				borderBottom: `1px solid ${theme.palette.divider}`,
				borderLeft: `3px solid ${theme.palette.primary.main}`,
				flexShrink: 0,
				...sx,
			}}
		>
			<Typography sx={{ fontSize: "0.8rem", fontWeight: 700, mb: 0.25 }}>
				Possibly {describeHint(hint)}
			</Typography>
			<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", lineHeight: 1.5 }}>
				Your buy on {fmtShortDate(hint.lotDate)} at {rupee(hint.paid)} is about {hintFactor(hint)}× NSE&apos;s
				split-adjusted price that day ({rupee(hint.adjusted)}).
				{hint.fitsFrom
					? ` Your buys from ${fmtShortDate(hint.fitsFrom)} fit, so it happened between those dates.`
					: " It happened after that date."}{" "}
				Its price and P&amp;L are hidden until you record it or dismiss this.
			</Typography>
			{dismiss.isError && (
				<Alert severity="error" sx={{ mt: 1, py: 0 }}>
					{dismiss.error.message}
				</Alert>
			)}
			<Box sx={{ display: "flex", gap: 1, mt: 1 }}>
				<Button size="small" variant="contained" onClick={onRecord} sx={compactButtonSx}>
					Record it
				</Button>
				<Button
					size="small"
					color="inherit"
					onClick={() => dismiss.mutate()}
					disabled={dismiss.isPending}
					sx={{ ...compactButtonSx, color: "text.secondary" }}
				>
					Dismiss
				</Button>
			</Box>
		</Box>
	);
}
PriceHintNotice.propTypes = { stock: PropTypes.object, onRecord: PropTypes.func.isRequired, sx: PropTypes.object };

// Above the holdings, so a flagged stock is noticed without opening it.
export function SplitCheckSummary({ stocks, onReview }) {
	const theme = useTheme();
	const flagged = stocks.filter((s) => s.quantity > 0 && (needsSplitCheck(s) || hasPriceHint(s)));
	if (!flagged.length) return null;
	const paused = flagged.some(needsSplitCheck);
	return (
		<Box
			role="region"
			aria-label="Stocks that may have split"
			sx={{
				mb: 2,
				px: 2,
				py: 1.25,
				borderRadius: 2,
				border: `1px solid ${alpha(theme.palette.warning.main, 0.4)}`,
				bgcolor: alpha(theme.palette.warning.main, theme.palette.mode === "dark" ? 0.1 : 0.06),
			}}
		>
			<Typography sx={{ fontSize: "0.82rem", fontWeight: 700 }}>
				{flagged.length === 1
					? "1 holding may need a split or bonus recorded"
					: `${flagged.length} holdings may need a split or bonus recorded`}
			</Typography>
			<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", mb: 0.75 }}>
				{paused
					? "Adding and selling are paused for those marked paused until you confirm."
					: "Their buy prices are from before a split or bonus the app does not know about. Their P&L is hidden until you check."}
			</Typography>
			<Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
				{flagged.map((s) => (
					<Button
						key={s._id}
						size="small"
						variant="outlined"
						color="inherit"
						onClick={() => onReview(s)}
						aria-label={`Review ${s.stockName}`}
						sx={{ ...compactButtonSx, borderColor: "divider" }}
					>
						{s.stockName}
						{needsSplitCheck(s) ? " · paused" : ""} · Review
					</Button>
				))}
			</Box>
		</Box>
	);
}
SplitCheckSummary.propTypes = { stocks: PropTypes.array.isRequired, onReview: PropTypes.func.isRequired };
