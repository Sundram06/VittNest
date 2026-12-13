// The name the stock was renamed from most recently, so ETERNAL can say "formerly ZOMATO".
export const formerName = (stock) => (stock?.aliases?.length ? stock.aliases[stock.aliases.length - 1] : null);

export const exchangeOf = (stock) => stock?.exchange ?? "NSE";

// "NSE · ETERNAL · formerly ZOMATO", for headers that repeat the symbol.
export const symbolLine = (stock, symbol) => {
	const former = formerName(stock);
	return `${exchangeOf(stock)} · ${symbol}${former ? ` · formerly ${former}` : ""}`;
};

export const exchangeLine = (stock) => {
	const former = formerName(stock);
	return former ? `${exchangeOf(stock)} · formerly ${former}` : exchangeOf(stock);
};
