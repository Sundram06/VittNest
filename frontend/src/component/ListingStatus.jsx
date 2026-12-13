import PropTypes from "prop-types";
import { Box, Button, Tooltip, Typography, useTheme } from "@mui/material";
import { alpha } from "@mui/material/styles";

const explain = (stock) =>
	stock.unlisted?.convertedTo
		? `Partly-paid shares like these are usually converted into fully paid ${stock.unlisted.convertedTo} shares once the last call is paid. Move them there, adding the call money you paid.`
		: "It may have been delisted, merged into another company or converted. Its price can no longer update. If its shares became another company's, move them there.";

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

export function UnlistedNotice({ stock, onMove, sx }) {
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
			{onMove && (
				<Button
					size="small"
					variant={stock.unlisted.convertedTo ? "contained" : "outlined"}
					onClick={onMove}
					sx={{ mt: 1, minWidth: 0, px: 1.25, py: 0.4, fontSize: "0.74rem", lineHeight: 1.6, borderRadius: 1 }}
				>
					{stock.unlisted.convertedTo ? `Move into ${stock.unlisted.convertedTo}` : "Move into another stock"}
				</Button>
			)}
		</Box>
	);
}
UnlistedNotice.propTypes = { stock: PropTypes.object, onMove: PropTypes.func, sx: PropTypes.object };
