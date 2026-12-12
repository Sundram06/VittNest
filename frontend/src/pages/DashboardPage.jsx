import { useSelector } from "react-redux";
import { useDeferredValue, useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import PortfolioTable from "../component/PortfolioTable";
import PortfolioHeader from "../component/PortfolioHeader";
import PortfolioSummary from "../component/PortfolioSummary";
import ImportUndoSnackbar from "../component/ImportUndoSnackbar";
import MobileActionSheet from "../component/MobileActionSheet";
import { MarketDataProvider } from "../context/MarketDataContext";
import FullPageLoader from "../component/FullPageLoader";
import { Box, Typography, Fab, useTheme, useMediaQuery, Paper } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";

const FAB_SIZE = 48;
const FAB_GAP = 20;

export default function DashboardPage() {
	const user = useSelector((s) => s.auth.user);
	const isAuthLoading = useSelector((s) => s.auth.isAuthLoading);
	const navigate = useNavigate();
	const location = useLocation();
	// Set by the import page after a successful import; shown once as an Undo toast.
	const [importResult] = useState(() => location.state?.importResult ?? null);

	const [tab, setTab] = useState(0);
	const [search, setSearch] = useState("");
	const deferredSearch = useDeferredValue(search);
	const [addOpen, setAddOpen] = useState(false);
	const [sheetOpen, setSheetOpen] = useState(false);
	const theme = useTheme();
	const isMobile = useMediaQuery(theme.breakpoints.down("sm"));

	useEffect(() => {
		if (location.state?.importResult) navigate(location.pathname, { replace: true, state: null });
	}, [location, navigate]);

	useEffect(() => {
		if (!isAuthLoading && !user) {
			navigate("/login", { replace: true });
		}
	}, [user, isAuthLoading, navigate]);

	if (isAuthLoading || !user) {
		return <FullPageLoader title="Loading your portfolio" />;
	}

	const handleAddStock = () => {
		setAddOpen(true);
	};

	return (
		<MarketDataProvider>
			<Box
				sx={{
					pt: { xs: 2, sm: 3 },
					// On phones the last row must scroll clear of the floating button.
					pb: { xs: `calc(${FAB_SIZE + FAB_GAP * 2}px + env(safe-area-inset-bottom))`, sm: 3 },
					px: { xs: 1.5, sm: 2.5 },
					width: "100%",
				}}
			>
				<Typography
					variant="h4"
					fontWeight={700}
					sx={{
						fontSize: { xs: "1.2rem", sm: "1.6rem" },
						lineHeight: 1.15,
						mb: { xs: 1.5, sm: 2 },
					}}
				>
					{user?.name?.trim().split(/\s+/)[0]
						? `${user.name.trim().split(/\s+/)[0]}'s Portfolio`
						: "My Portfolio"}
				</Typography>

				<PortfolioSummary />

				<Paper
					elevation={0}
					sx={{
						bgcolor: "background.paper",
						border: 1,
						borderColor: "divider",
						borderRadius: 2,
						overflow: "hidden",
						mb: 4,
					}}
				>
					<PortfolioHeader
						search={search}
						onSearchChange={setSearch}
						tab={tab}
						onTabChange={setTab}
						onAddStock={handleAddStock}
					/>
					<PortfolioTable
						activeTab={tab}
						search={deferredSearch}
						addOpen={addOpen}
						setAddOpen={setAddOpen}
					/>
				</Paper>

				<ImportUndoSnackbar result={importResult} />

				{isMobile && (
					<MobileActionSheet
						open={sheetOpen}
						onOpen={() => setSheetOpen(true)}
						onClose={() => setSheetOpen(false)}
						onAddStock={handleAddStock}
					/>
				)}

				{isMobile && (
					<Fab
						color="primary"
						aria-label="Add stock, import or export"
						aria-haspopup="dialog"
						onClick={() => setSheetOpen(true)}
						sx={{
							position: "fixed",
							width: FAB_SIZE,
							height: FAB_SIZE,
							right: 16,
							bottom: `calc(${FAB_GAP}px + env(safe-area-inset-bottom))`,
							boxShadow: 4,
							zIndex: 1200,
						}}
					>
						<AddIcon />
					</Fab>
				)}
			</Box>
		</MarketDataProvider>
	);
}
