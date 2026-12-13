import PropTypes from "prop-types";
import { Box, Tooltip, Typography, useTheme } from "@mui/material";
import { alpha } from "@mui/material/styles";

const explain = (stock) =>
	stock.unlisted?.convertedTo
		? `Partly-paid shares like these are usually converted into fully paid ${stock.unlisted.convertedTo} shares. Add them to ${stock.unlisted.convertedTo} at what you paid in total, then delete this stock.`
		: "It may have been delisted, merged into another company or converted. Its price can no longer update.";

export function UnlistedChip({ stock }) {
	const theme = useTheme();
	if (!stock?.unlisted) return null;
	return (
		<Tooltip title={`Not listed on NSE any more. ${explain(stock)}`}>
			<Box
				component="span"
				sx={{
					display: "inline-flex",
					ml: 0.75,
					px: 0.6,
					py: "1px",
					borderRadius: 0.75,
					bgcolor: alpha(theme.palette.text.secondary, 0.14),
					color: "text.secondary",
					fontSize: "0.58rem",
					fontWeight: 700,
					letterSpacing: "0.06em",
					verticalAlign: "middle",
				}}
			>
				NOT LISTED
			</Box>
		</Tooltip>
	);
}
UnlistedChip.propTypes = { stock: PropTypes.object };

export function UnlistedNotice({ stock, sx }) {
	const theme = useTheme();
	if (!stock?.unlisted) return null;
	return (
		<Box
			role="note"
			aria-label="Listing status"
			sx={{
				px: 2,
				py: 1,
				bgcolor: alpha(theme.palette.text.secondary, 0.08),
				borderBottom: `1px solid ${theme.palette.divider}`,
				flexShrink: 0,
				...sx,
			}}
		>
			<Typography sx={{ fontSize: "0.76rem", fontWeight: 700 }}>
				{stock.stockName} is no longer listed on NSE
			</Typography>
			<Typography sx={{ fontSize: "0.7rem", color: "text.secondary", lineHeight: 1.5 }}>{explain(stock)}</Typography>
		</Box>
	);
}
UnlistedNotice.propTypes = { stock: PropTypes.object, sx: PropTypes.object };
