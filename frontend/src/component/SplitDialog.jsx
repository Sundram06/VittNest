import PropTypes from "prop-types";
import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
	Alert,
	Box,
	Button,
	Dialog,
	DialogActions,
	DialogContent,
	DialogTitle,
	IconButton,
	List,
	ListItem,
	ListItemText,
	TextField,
	ToggleButton,
	ToggleButtonGroup,
	Typography,
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import { queryClient } from "../util/api/queryClient.mjs";
import { deleteCorporateAction, recordCorporateAction } from "../util/api/corporateActions.mjs";
import { describeAction, toStoredRatio } from "../util/splits.mjs";

const refresh = () =>
	["stocks", "history", "corporateActions"].forEach((key) => queryClient.invalidateQueries({ queryKey: [key] }));

const today = () => new Date().toISOString().slice(0, 10);

const HELP = {
	SPLIT: { first: "Old shares", second: "New shares", example: "A 1:5 split turns each share into 5." },
	BONUS: { first: "Bonus shares", second: "For every", example: "A 1:1 bonus gives 1 free share for every share held." },
};

const blankForm = { type: "SPLIT", first: "1", second: "", exDate: "" };

export default function SplitDialog({ open, onClose, stockId, stockName, actions }) {
	const [form, setForm] = useState(blankForm);
	const [error, setError] = useState(null);

	const first = Number(form.first);
	const second = Number(form.second);
	const ratioValid = Number.isInteger(first) && Number.isInteger(second) && first > 0 && second > 0;
	const stored = ratioValid ? toStoredRatio(form.type, first, second) : null;
	const increases = stored && stored.ratioTo > stored.ratioFrom;
	const canSave = increases && form.exDate && form.exDate <= today();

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
	const help = HELP[form.type];

	return (
		<Dialog open={open} onClose={close} fullWidth maxWidth="xs" aria-labelledby="split-dialog-title">
			<DialogTitle id="split-dialog-title" sx={{ pb: 1 }}>
				Splits and bonuses · {stockName}
			</DialogTitle>
			<DialogContent>
				{actions.length > 0 && (
					<List dense disablePadding aria-label="Recorded splits and bonuses" sx={{ mb: 2 }}>
						{actions.map((a) => (
							<ListItem
								key={a._id}
								disableGutters
								secondaryAction={
									<IconButton
										edge="end"
										aria-label={`Remove ${describeAction(a)}`}
										onClick={() => remove.mutate(a._id)}
										disabled={remove.isPending}
									>
										<DeleteOutlineIcon fontSize="small" />
									</IconButton>
								}
							>
								<ListItemText primary={describeAction(a)} />
							</ListItem>
						))}
					</List>
				)}

				<Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
					Buys and sales before the ex-date are adjusted to the new share count. Sales you already
					made keep their profit or loss.
				</Typography>

				<ToggleButtonGroup
					exclusive
					size="small"
					fullWidth
					value={form.type}
					onChange={(_e, type) => type && setForm((f) => ({ ...f, type }))}
					aria-label="Type"
					sx={{ mb: 2 }}
				>
					<ToggleButton value="SPLIT">Split</ToggleButton>
					<ToggleButton value="BONUS">Bonus</ToggleButton>
				</ToggleButtonGroup>

				<Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
					<TextField
						label={help.first}
						value={form.first}
						onChange={set("first")}
						inputMode="numeric"
						size="small"
						fullWidth
					/>
					<Typography aria-hidden>:</Typography>
					<TextField
						label={help.second}
						value={form.second}
						onChange={set("second")}
						inputMode="numeric"
						size="small"
						fullWidth
					/>
				</Box>
				<Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5, mb: 2 }}>
					{help.example}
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
					helperText="Trades on this date are already in new shares."
				/>

				{stored && increases && (
					<Typography variant="body2" sx={{ mt: 2 }}>
						Every {stored.ratioFrom === 1 ? "share" : `${stored.ratioFrom} shares`} held before the
						ex-date becomes {stored.ratioTo}.
					</Typography>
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
			<DialogActions sx={{ px: 3, pb: 2 }}>
				<Button onClick={close}>Close</Button>
				<Button variant="contained" onClick={() => save.mutate()} disabled={!canSave || save.isPending}>
					Save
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
};
