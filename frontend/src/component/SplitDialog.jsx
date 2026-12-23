import PropTypes from "prop-types";
import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
	Alert,
	Box,
	Button,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	IconButton,
	TextField,
	ToggleButton,
	ToggleButtonGroup,
	Typography,
	useTheme,
} from "@mui/material";
import { alpha } from "@mui/material/styles";
import CloseIcon from "@mui/icons-material/Close";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { deleteCorporateAction, recordCorporateAction } from "../util/api/corporateActions.mjs";
import { actionRatioLabel, describeAction, describeHint, fmtShortDate, toStoredRatio } from "../util/splits.mjs";

const today = () => new Date().toISOString().slice(0, 10);

const shortDate = (iso) =>
	new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-IN", {
		day: "numeric",
		month: "short",
		year: "numeric",
		timeZone: "UTC",
	});

const FIELDS = {
	SPLIT: { first: "Old shares", second: "New shares", example: "A 1:5 split turns each share into 5." },
	BONUS: { first: "Bonus shares", second: "For every", example: "A 1:1 bonus gives 1 free share for every share held." },
};

const blankForm = { type: "SPLIT", first: "1", second: "", exDate: "" };

const sectionLabelSx = {
	fontSize: "0.66rem",
	fontWeight: 700,
	letterSpacing: "0.08em",
	textTransform: "uppercase",
	color: "text.secondary",
	mb: 1,
};

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

function RecordedAction({ action, onRemove, disabled }) {
	const theme = useTheme();
	return (
		<Box
			sx={{
				display: "flex",
				alignItems: "center",
				gap: 1.25,
				pl: 1.5,
				pr: 0.5,
				py: 0.75,
				border: `1px solid ${theme.palette.divider}`,
				borderRadius: 1.5,
			}}
		>
			<Box
				sx={{
					px: 0.75,
					py: "2px",
					borderRadius: 0.75,
					bgcolor: alpha(theme.palette.primary.main, 0.12),
					color: "primary.main",
					fontSize: "0.6rem",
					fontWeight: 700,
					letterSpacing: "0.06em",
				}}
			>
				{action.type}
			</Box>
			<Box sx={{ flex: 1, minWidth: 0 }}>
				<Typography sx={{ fontSize: "0.85rem", fontWeight: 600 }}>{actionRatioLabel(action)}</Typography>
				<Typography sx={{ fontSize: "0.7rem", color: "text.secondary" }}>
					Ex-date {shortDate(new Date(action.exDate).toISOString().slice(0, 10))}
				</Typography>
			</Box>
			<IconButton size="small" aria-label={`Remove ${describeAction(action)}`} onClick={onRemove} disabled={disabled}>
				<DeleteOutlineIcon fontSize="small" />
			</IconButton>
		</Box>
	);
}

RecordedAction.propTypes = {
	action: PropTypes.shape({
		type: PropTypes.string.isRequired,
		exDate: PropTypes.string.isRequired,
		ratioFrom: PropTypes.number.isRequired,
		ratioTo: PropTypes.number.isRequired,
	}).isRequired,
	onRemove: PropTypes.func.isRequired,
	disabled: PropTypes.bool,
};

export default function SplitDialog({ open, onClose, stockId, stockName, actions, isinChange, suggestion }) {
	const theme = useTheme();
	const queryClient = useQueryClient();
	const refresh = () =>
		["stocks", "history", "corporateActions"].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));
	const [form, setForm] = useState(blankForm);
	const [error, setError] = useState(null);

	// Opening with a price-check suggestion starts the form at that ratio; the user
	// still picks split or bonus and enters the ex-date.
	const suggestedFrom = suggestion?.ratioFrom;
	const suggestedTo = suggestion?.ratioTo;
	useEffect(() => {
		if (open && suggestedFrom && suggestedTo) {
			setForm({ ...blankForm, first: String(suggestedFrom), second: String(suggestedTo) });
		}
	}, [open, suggestedFrom, suggestedTo]);

	const first = Number(form.first);
	const second = Number(form.second);
	const ratioValid = Number.isInteger(first) && Number.isInteger(second) && first > 0 && second > 0;
	const stored = ratioValid ? toStoredRatio(form.type, first, second) : null;
	const increases = stored && stored.ratioTo > stored.ratioFrom;
	const dateValid = form.exDate && form.exDate <= today();
	const canSave = increases && dateValid;

	const save = useMutation({
		mutationFn: () => recordCorporateAction({ stockId, type: form.type, exDate: form.exDate, ...stored }),
		onSuccess: () => {
			setForm(blankForm);
			setError(null);
			refresh();
		},
		onError: (err) => setError(err.message),
	});

	const remove = useMutation({
		mutationFn: (id) => deleteCorporateAction(id),
		onSuccess: () => {
			setError(null);
			refresh();
		},
		onError: (err) => setError(err.message),
	});

	const close = () => {
		setForm(blankForm);
		setError(null);
		onClose();
	};

	const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
	const fields = FIELDS[form.type];
	const tint = alpha(theme.palette.primary.main, theme.palette.mode === "dark" ? 0.14 : 0.08);

	return (
		<Dialog
			open={open}
			onClose={close}
			fullWidth
			maxWidth="xs"
			aria-labelledby="split-dialog-title"
			PaperProps={{ sx: { m: 2, width: "calc(100% - 32px)" } }}
		>
			<DialogTitle id="split-dialog-title" sx={{ pr: 6, pb: 1.5 }}>
				<Typography component="span" sx={{ display: "block", ...sectionLabelSx, mb: 0.25 }}>
					{stockName}
				</Typography>
				<Typography component="span" sx={{ display: "block", fontSize: "1.1rem", fontWeight: 700 }}>
					Splits and bonuses
				</Typography>
			</DialogTitle>
			<IconButton aria-label="Close" onClick={close} size="small" sx={{ position: "absolute", top: 14, right: 14 }}>
				<CloseIcon fontSize="small" />
			</IconButton>

			<DialogContent sx={{ pt: 0.5 }}>
				{actions.length > 0 && (
					<Box sx={{ mb: 2.5 }}>
						<Typography sx={sectionLabelSx}>Recorded</Typography>
						<Box role="list" aria-label="Recorded splits and bonuses" sx={{ display: "grid", gap: 1 }}>
							{actions.map((a) => (
								<Box role="listitem" key={a._id}>
									<RecordedAction action={a} onRemove={() => remove.mutate(a._id)} disabled={remove.isPending} />
								</Box>
							))}
						</Box>
					</Box>
				)}

				{isinChange && (
					<Alert severity="info" sx={{ mb: 2, fontSize: "0.75rem" }}>
						Its ISIN changed from {isinChange.fromIsin} to {isinChange.toIsin}. Enter the ratio and ex-date
						from the company&apos;s announcement; NSE lists them under corporate actions.
					</Alert>
				)}

				{suggestion && !isinChange && (
					<Alert severity="info" sx={{ mb: 2, fontSize: "0.75rem" }}>
						Your buy prices suggest {describeHint(suggestion)} after {fmtShortDate(suggestion.lotDate)}
						{suggestion.fitsFrom ? ` and before ${fmtShortDate(suggestion.fitsFrom)}` : ""}. Check the
						company&apos;s announcement for the exact ratio and ex-date.
					</Alert>
				)}

				<Typography sx={sectionLabelSx}>{actions.length ? "Add another" : "Add a split or bonus"}</Typography>

				<ToggleButtonGroup
					exclusive
					size="small"
					fullWidth
					value={form.type}
					onChange={(_e, type) => type && setForm((f) => ({ ...f, type }))}
					aria-label="Type"
					sx={{
						mb: 2,
						"& .MuiToggleButton-root": { py: 0.75, fontWeight: 600, textTransform: "none" },
						"& .MuiToggleButton-root.Mui-selected, & .MuiToggleButton-root.Mui-selected:hover": {
							bgcolor: tint,
							color: "primary.main",
						},
					}}
				>
					<ToggleButton value="SPLIT">Split</ToggleButton>
					<ToggleButton value="BONUS">Bonus</ToggleButton>
				</ToggleButtonGroup>

				<Box sx={{ display: "flex", alignItems: "flex-start", gap: 1 }}>
					<TextField
						label={fields.first}
						value={form.first}
						onChange={set("first")}
						inputProps={{ inputMode: "numeric" }}
						size="small"
						fullWidth
					/>
					<Typography aria-hidden sx={{ pt: 1, color: "text.secondary", fontWeight: 600 }}>
						:
					</Typography>
					<TextField
						label={fields.second}
						value={form.second}
						onChange={set("second")}
						inputProps={{ inputMode: "numeric" }}
						size="small"
						fullWidth
					/>
				</Box>
				<Typography sx={{ display: "block", fontSize: "0.72rem", color: "text.secondary", mt: 0.75, mb: 2 }}>
					{fields.example}
				</Typography>

				<TextField
					label="Ex-date"
					type="date"
					value={form.exDate}
					onChange={set("exDate")}
					size="small"
					fullWidth
					InputLabelProps={{ shrink: true }}
					inputProps={{ max: today() }}
					helperText="Trades on this date already count as new shares."
				/>

				{increases && (
					<Box sx={{ mt: 2, px: 1.5, py: 1.25, borderRadius: 1.5, bgcolor: tint }}>
						<Typography sx={{ fontSize: "0.95rem", fontWeight: 700, color: "primary.main" }}>
							{plural(stored.ratioFrom, "share")} → {plural(stored.ratioTo, "share")}
						</Typography>
						<Typography sx={{ fontSize: "0.72rem", color: "text.secondary", mt: 0.25 }}>
							For shares held before {dateValid ? shortDate(form.exDate) : "the ex-date"}. Sales you
							already made keep their profit or loss.
						</Typography>
					</Box>
				)}
				{ratioValid && !increases && (
					<Alert severity="warning" sx={{ mt: 2 }}>
						This ratio would reduce the number of shares. Consolidations are not supported yet.
					</Alert>
				)}
				{error && (
					<Alert severity="error" sx={{ mt: 2 }}>
						{error}
					</Alert>
				)}
			</DialogContent>
			<DialogActions sx={{ px: 3, pb: 2.5, pt: 1 }}>
				<Button
					variant="contained"
					fullWidth
					onClick={() => save.mutate()}
					disabled={!canSave || save.isPending}
				>
					{save.isPending ? "Saving…" : `Save ${form.type === "BONUS" ? "bonus" : "split"}`}
				</Button>
			</DialogActions>
		</Dialog>
	);
}

SplitDialog.propTypes = {
	open: PropTypes.bool.isRequired,
	onClose: PropTypes.func.isRequired,
	stockId: PropTypes.string,
	stockName: PropTypes.string.isRequired,
	actions: PropTypes.array.isRequired,
	isinChange: PropTypes.shape({ fromIsin: PropTypes.string, toIsin: PropTypes.string }),
	suggestion: PropTypes.shape({
		ratioFrom: PropTypes.number,
		ratioTo: PropTypes.number,
		lotDate: PropTypes.string,
		fitsFrom: PropTypes.string,
	}),
};
