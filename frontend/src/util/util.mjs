export const dateFormatter = (date) => {
	return new Date(date).toLocaleDateString();
};

export function calculateStockAge(stockDate) {
	const today = new Date();
	const stockPurchaseDate = new Date(stockDate);

	const diffInMs = today - stockPurchaseDate;

	const ageInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));
	return ageInDays;
}
