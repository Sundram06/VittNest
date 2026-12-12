/* eslint-disable react-refresh/only-export-components */
import { expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { configureStore } from "@reduxjs/toolkit";
import { ThemeProvider } from "../theme/ThemeContext";
import authSlice from "../store/auth-slice";

// Fresh store and query cache per call, so tests do not share state.
export function renderWithProviders(ui, { route = "/", preloadedState, client } = {}) {
	const store = configureStore({ reducer: { auth: authSlice.reducer }, preloadedState });
	const queryClient =
		client ??
		new QueryClient({
			defaultOptions: { queries: { retry: false, gcTime: 0 } },
		});

	return {
		store,
		queryClient,
		...render(
			<Provider store={store}>
				<QueryClientProvider client={queryClient}>
					<ThemeProvider>
						<MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
					</ThemeProvider>
				</QueryClientProvider>
			</Provider>,
		),
	};
}

export async function waitForPortfolio() {
	await waitFor(() => expect(screen.queryAllByRole("status", { name: /^Loading your/ })).toHaveLength(0));
}

export const signedIn = (user = { _id: "u1", name: "Test User" }) => ({
	auth: { user, token: "test-token", isAuthLoading: false, sessionActive: "active", logoutMessage: null },
});

export * from "@testing-library/react";
