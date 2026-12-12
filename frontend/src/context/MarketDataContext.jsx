/* eslint-disable react-refresh/only-export-components */
import { createContext, useContext, useMemo } from "react";
import PropTypes from "prop-types";
import useMarketData from "../hooks/useMarketData";

// Owns the app's single market-data WebSocket; everything below reads from context.

const MarketDataContext = createContext({ ltpMap: {}, isConnected: false });

export function MarketDataProvider({ children }) {
	const { ltpMap, isConnected } = useMarketData();
	const value = useMemo(() => ({ ltpMap, isConnected }), [ltpMap, isConnected]);

	return <MarketDataContext.Provider value={value}>{children}</MarketDataContext.Provider>;
}

MarketDataProvider.propTypes = {
	children: PropTypes.node.isRequired,
};

// Outside a provider this returns an empty map instead of throwing, so components still render.
export const useMarketPrices = () => useContext(MarketDataContext);
