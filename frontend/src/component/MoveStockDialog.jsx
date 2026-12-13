import PropTypes from "prop-types";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
	Alert,
	Autocomplete,
	Box,
	Button,
	CircularProgress,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	IconButton,
	TextField,
	Typography,
	useTheme,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import CloseIcon from "@mui/icons-material/Close";
import { moveStock, previewMove } from "../util/api/stocks.mjs";
import { searchInstruments } from "../util/api/market.mjs";
import { fmtShortDate } from "../util/splits.mjs";
import { rupee } from "../util/format.mjs";

const today = () => new Date().toISOString().slice(0, 10);
const sectionLabelSx = {
	fontSize: "0.66rem",
	fontWeight: 700,
	letterSpacing: "0.08em",
	textTransform: "uppercase",
	color: "text.secondary",
	mb: 1,
};

// Waits for typing to pause before asking the server again.
function useSettled(value, ms = 400) {
	const [settled, setSettled] = useState(value);
	useEffect(() => {
		const t = setTimeout(() => setSettled(value), ms);
		return () => clearTimeout(t);
	}, [value, ms]);
	return settled;
}

function TargetPicker({ value, onChange }) {
	const [input, setInput] = useState(value);
	const query = useSettled(input.trim(), 300);
	const { data: options = [], isFetching } = useQuery({
		queryKey: ["instrumentSearch", query.toLowerCase()],
		queryFn: () => searchInstruments(query),
		enabled: query.length >= 2,
		staleTime: 5 * 60 * 1000,
	});

	return (
		<Autocomplete
			freeSolo
			options={options}
			filterOptions={(x) => x}
			getOptionLabel={(o) => (typeof o === "string" ? o : o.trading_symbol)}
			renderOption={(props, o) => (
				<li {...props} key={o.instrument_key}>
					<Box>
						<Typography sx={{ fontSize: "0.85rem", fontWeight: 600 }}>
							{o.trading_symbol}
							{o.exchange === "BSE" ? " · BSE" : ""}
						</Typography>
						<Typography sx={{ fontSize: "0.72rem", color: "text.secondary" }}>{o.name}</Typography>
					</Box>
				</li>
			)}
			inputValue={input}
			onInputChange={(_e, v) => {
				setInput(v);
				onChange(v.trim().toUpperCase());
			}}
			onChange={(_e, o) => {
				const symbol = typeof o === "string" ? o : o?.trading_symbol ?? "";
				setInput(symbol);
				onChange(symbol.trim().toUpperCase());
			}}
			loading={isFetching}
			renderInput={(params) => (
				<TextField
					{...params}
					label="Became"
					size="small"
					helperText="The stock these shares turned into"
					InputProps={{
						...params.InputProps,
						endAdornment: (
							<>
								{isFetching ? <CircularProgress size={16} /> : null}
								{params.InputProps.endAdornment}
							</>
						),
					}}
				/>
			)}
		/>
	);
}
TargetPicker.propTypes = { value: PropTypes.string.isRequired, onChange: PropTypes.func.isRequired };

function MovePreview({ preview }) {
	const theme = useTheme();
	const { from, into, moves, cost } = preview;
	return (
		<Box sx={{ mt: 2, px: 1.5, py: 1.25, borderRadius: 1.5, bgcolor: alpha(theme.palette.primary.main, 0.08) }}>
			<Typography sx={{ fontSize: "0.9rem", fontWeight: 700, color: "primary.main" }}>
				{from.quantity} {from.stockName} → {moves.reduce((n, m) => n + m.to.quantity, 0)} {into.stockName}
			</Typography>
			<Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.25 }}>
				{moves.map((m) => (
					<Typography component="li" key={`${m.date}-${m.from.quantity}-${m.from.price}`} sx={{ fontSize: "0.72rem", color: "text.secondary" }}>
						Bought {fmtShortDate(m.date)}: {m.from.quantity} @ {rupee(m.from.price)} becomes {m.to.quantity} @{" "}
						{rupee(m.to.price)}
					</Typography>
				))}
			</Box>
			<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", mt: 0.75 }}>
				Cost carried over: {rupee(cost)}.{" "}
				{into.exists
					? `${into.stockName} goes from ${into.before.quantity} to ${into.after.quantity} shares, average ${rupee(into.after.avgPrice)}.`
					: `${into.stockName} is added with ${into.after.quantity} shares, average ${rupee(into.after.avgPrice)}.`}{" "}
				Buy dates are kept. {from.stockName} is removed and its name kept as {into.stockName}&apos;s former name.
			</Typography>
		</Box>
	);
}
MovePreview.propTypes = { preview: PropTypes.object.isRequired };

export default function MoveStockDialog({ open, onClose, onMoved, stock }) {
	const queryClient = useQueryClient();
	const blank = useMemo(
		() => ({ intoSymbol: stock?.unlisted?.convertedTo ?? "", ratioFrom: "1", ratioTo: "1", extraPerShare: "0", date: "" }),
		[stock?.unlisted?.convertedTo],
	);
	const [form, setForm] = useState(blank);
	useEffect(() => {
		if (open) setForm(blank);
	}, [open, blank]);

	const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
	const body = {
		intoSymbol: form.intoSymbol,
		ratioFrom: Number(form.ratioFrom),
		ratioTo: Number(form.ratioTo),
		extraPerShare: Number(form.extraPerShare || 0),
		date: form.date,
	};
	const complete =
		body.intoSymbol &&
		Number.isInteger(body.ratioFrom) &&
		Number.isInteger(body.ratioTo) &&
		body.ratioFrom > 0 &&
		body.ratioTo > 0 &&
		body.extraPerShare >= 0 &&
		form.date &&
		form.date <= today();
	const settled = useSettled(complete ? JSON.stringify(body) : null);

	const preview = useQuery({
		queryKey: ["movePreview", stock?._id, settled],
		queryFn: () => previewMove(stock._id, JSON.parse(settled)),
		enabled: open && Boolean(settled),
		retry: false,
	});
	const ready = Boolean(settled) && settled === JSON.stringify(body) && preview.isSuccess;

	const move = useMutation({
		mutationFn: () => moveStock(stock._id, body),
		onSuccess: () => {
			["stocks", "history", "corporateActions"].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
			onMoved?.();
		},
	});

	if (!stock) return null;
	const suggested = stock.unlisted?.convertedTo;

	return (
		<Dialog
			open={open}
			onClose={onClose}
			fullWidth
			maxWidth="xs"
			aria-labelledby="move-dialog-title"
			PaperProps={{ sx: { m: 2, width: "calc(100% - 32px)" } }}
		>
			<DialogTitle id="move-dialog-title" sx={{ pr: 6, pb: 1.5 }}>
				<Typography component="span" sx={{ display: "block", ...sectionLabelSx, mb: 0.25 }}>
					{stock.stockName}
				</Typography>
				<Typography component="span" sx={{ display: "block", fontSize: "1.1rem", fontWeight: 700 }}>
					Move into another stock
				</Typography>
			</DialogTitle>
			<IconButton aria-label="Close" onClick={onClose} size="small" sx={{ position: "absolute", top: 14, right: 14 }}>
				<CloseIcon fontSize="small" />
			</IconButton>

			<DialogContent sx={{ pt: 0.5 }}>
				<Typography sx={{ fontSize: "0.78rem", color: "text.secondary", mb: 2 }}>
					For shares that turned into another company&apos;s: partly-paid shares becoming fully paid, or a merger.
					{suggested ? ` ${stock.stockName}'s company now trades as ${suggested}.` : ""} Use the numbers from the
					company&apos;s announcement.
				</Typography>

				<Box sx={{ mb: 2 }}>
					<TargetPicker key={blank.intoSymbol} value={blank.intoSymbol} onChange={(v) => setForm((f) => ({ ...f, intoSymbol: v }))} />
				</Box>

				<Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
					<TextField label="Old shares" value={form.ratioFrom} onChange={set("ratioFrom")} inputProps={{ inputMode: "numeric" }} size="small" fullWidth />
					<Typography aria-hidden sx={{ pt: 1, color: "text.secondary", fontWeight: 600 }}>
						:
					</Typography>
					<TextField label="New shares" value={form.ratioTo} onChange={set("ratioTo")} inputProps={{ inputMode: "numeric" }} size="small" fullWidth />
				</Box>
				<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", mt: 0.75, mb: 2 }}>
					1:1 for partly-paid shares. A merger giving 3 new shares for every 10 is 10:3.
				</Typography>

				<TextField
					label="Paid later, per old share (₹)"
					value={form.extraPerShare}
					onChange={set("extraPerShare")}
					inputProps={{ inputMode: "decimal" }}
					size="small"
					fullWidth
					helperText="Call money paid after buying, added to the cost. 0 if none."
					sx={{ mb: 2 }}
				/>

				<TextField
					label="Date of the new shares"
					type="date"
					value={form.date}
					onChange={set("date")}
					size="small"
					fullWidth
					InputLabelProps={{ shrink: true }}
					inputProps={{ max: today() }}
					helperText="When they appeared in your demat account."
				/>

				{preview.isFetching && !ready && (
					<Box sx={{ mt: 2, display: "flex", justifyContent: "center" }}>
						<CircularProgress size={20} aria-label="Working out the move" />
					</Box>
				)}
				{ready && <MovePreview preview={preview.data} />}
				{preview.isError && settled === JSON.stringify(body) && (
					<Alert severity="warning" sx={{ mt: 2 }}>
						{preview.error.message}
					</Alert>
				)}
				{move.isError && (
					<Alert severity="error" sx={{ mt: 2 }}>
						{move.error.message}
					</Alert>
				)}
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2.5, pt: 1 }}>
				<Button variant="contained" fullWidth onClick={() => move.mutate()} disabled={!ready || move.isPending}>
					{move.isPending
						? "Moving…"
						: ready
							? `Move into ${preview.data.into.stockName}`
							: "Move"}
				</Button>
			</DialogActions>
		</Dialog>
	);
}

MoveStockDialog.propTypes = {
	open: PropTypes.bool.isRequired,
	onClose: PropTypes.func.isRequired,
	onMoved: PropTypes.func,
	stock: PropTypes.object,
};
