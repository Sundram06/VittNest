# Splits and bonus issues

## Why

A split or bonus multiplies a holding's share count and lowers the price per share without changing what was invested. VittNest only knows buys and sells, so after a split it keeps the old share count and price. Once a live price arrives (the live instrument list, branch `feat/live-instrument-list`), a 1:5 split shows as an 80% loss. That branch is held until this lands.

Success: after recording a split or bonus, VittNest's holdings, average price and invested amount match the broker's Holdings screen to the paisa, and realised P&L from earlier sales does not change. Tested against a real 1:5 split (ADANIPOWER, ex-date 22 Sep 2025): the computed average matched Kite Holdings exactly.

## Goals

- Record splits (including consolidations) and bonus issues per stock, as events the ledger replays.
- Suggest likely splits and bonuses automatically; apply only after the user confirms ratio and date.
- Show the events in stock history and use adjusted figures everywhere a holding is shown.
- Carry the events through backup, restore, import undo and CSV export.

## Non-goals

- Dividends, rights issues, demergers, mergers and buybacks.
- Cash paid for fractional entitlements (recorded as a quantity drop only, see Fractions).
- Tax reports. Bonus treatment follows the tax rule only because it gives the right FIFO P&L.
- A corporate-actions data feed. No free, reliable source exists; Upstox's own split page shows the wrong ex-date for ADANIPOWER.

## Anti-goals

- Applying anything silently. A wrong ratio on a real portfolio is worse than a missing one.
- Changing what the user typed. History rows and SellEvents keep their original quantity and price.
- Changing any number for a stock with no events. The 500 randomized ledgers against `tests/fixtures/legacy-fifo-sell.mjs` must still pass unchanged.

## Rules (decided with the owner)

1. An event on day D applies to the shares **held at the start of D**. Shares sold before D keep their count, price and P&L exactly as sold.
2. Trades dated D or later are in the new units (D is the first day the stock trades at the new price).
3. **Split** "every `from` shares become `to`": each held lot's remaining shares × to/from, its price × from/to. Cost unchanged.
4. **Bonus** "`bonus` free shares for every `held`": a new lot at price 0, dated D, sized floor(shares held at start of D × bonus/held). Held lots are untouched. Under FIFO the paid shares sell first and the free lot last, which matches how Indian tax and Zerodha's tax P&L treat bonus shares.
5. Holdings view shows adjusted figures; history shows events in place and the original typed values as a note.

## Approaches considered

- **Events replayed by the ledger (chosen).** A `CorporateAction` document per event; `replayLedger` processes it in date order with the sells. Original rows untouched, undo is deleting the event, P&L stays exact.
- **Rewrite the old lots to post-split numbers.** Simple reads, but loses what the user typed, cannot be undone safely, and breaks import matching against broker files that list pre-split trades.
- **Adjust only on display.** Leaves stored quantity, average and every sell validation in the wrong units; a post-split sale would fail as a shortfall.

## Design

### Data

`CorporateAction` (new model): `userId, stockId, type ("SPLIT" | "BONUS"), date, from, to` for a split or `bonus, held` for a bonus, `source ("MANUAL" | "SUGGESTED" | "IMPORT")`, `importBatchId?`, timestamps. Index `{stockId, date}`. Unique on `{stockId, type, date}`.

`History` gains:
- `source: "BONUS"` and `corporateActionId` for the bonus lot. The bonus lot is a History row owned by its action: created with the action, its `quantity` rewritten by every replay (the entitlement depends on holdings at D, which a backdated sale can change), deleted with the action. The user cannot edit or delete it directly.
- cache `splitFactor` (default 1): product of split ratios applied to this lot's remaining shares.
- cache `segments`: one entry per unit era of the lot, `{quantity, buyPrice, quantitySold, sellingPrice, dateSold, pnl}`. A lot with no events has exactly one segment equal to today's row.

Existing flat caches (`quantitySold, sellingPrice, dateSold, pnl`) stay, expressed in the lot's current units, so held shares = `quantity × splitFactor − quantitySold` and held price = `avgPrice / splitFactor`. `Stock.quantity` and `Stock.avgPrice` stay the replay's remaining totals.

### Ledger

`replayLedger({ lots, sells, actions })`; `actions` defaults to `[]`, and with none the output is identical to today. Processing order: everything sorted by trading day; on a day, actions first (start of day), then sells in today's order. On an action:
- Split: every lot with shares left gets remaining × to/from, price × from/to, a new segment, and its factor updated. P&L already booked is untouched.
- Bonus: create the bonus lot from total held shares; it forms its own FIFO group, consumed after older lots and before lots bought on D.
- Same-day pooling and rounding rules stay as they are; all lots before D share a factor, so pooling never mixes units.

The replay returns per-lot `splitFactor` and `segments`, per-action `{heldBefore, heldAfter, bonusQuantity}`, and a shortfall as today.

### Fractions

When held × ratio is not whole (a 2:5 split on 3 shares, a 1:2 bonus on 5 shares), the result is floored on the stock's total. For a split the dropped fraction comes off the newest held lot (its cost goes with it); for a bonus the free lot is just smaller. Cash paid for fractions is not recorded.

### Writing an event

`POST /api/stocks/:id/corporate-actions` with `preview: true` returns before/after quantity, average price, invested and realised P&L without writing. Without `preview` it saves the action (and bonus lot) and replays inside `withTransaction`, then `portfolioEvents.holdingsChanged`. A replay shortfall rejects with 400 and a message naming the sale that no longer fits. `DELETE .../corporate-actions/:actionId` removes the action and its bonus lot and replays, refused with 409 if a later sale depends on it. Editing is delete plus create in one transaction (`PUT`).

### Suggestions

`GET /api/corporate-actions/suggestions` returns candidates for the user's stocks that have no matching action:
- **ISIN change (splits):** the stock's stored ISIN (from `instrumentKey` or imported lots) is gone from the live instrument list, and the live list has the same symbol with the same issuer code and security type `01` but a new serial. Signals a split or face-value change. Needs `instrument-master.service.mjs` from fix A.
- **Price ratio (splits and bonuses):** each lot's price against Upstox's split-adjusted close on its date (`market-history.service.mjs`, already cached per stock). When the lots before some date sit at a consistent ratio near 2, 3, 4, 5 or 10 (within 8%) and later ones near 1, suggest that ratio. A bonus keeps the ISIN, so this is its only automatic signal.
- The ex-date is prefilled only when trades narrow it (last lot at the old ratio, first at the new); otherwise the user enters it, with a hint to check the broker's corporate actions page.

Price checks run at most once per stock per day and only for stocks held in the last 5 years. Dismissing a suggestion stores its signature on the stock (`dismissedSuggestions`) so it does not return; a different ratio or ISIN is a new suggestion.

### Import

- Backup schema version 2 adds `corporateActions[]` per stock; bonus lots are not exported as lots, they are re-derived. The parser reads versions 1 and 2. An action matches an existing one exactly on type, date and ratio. Merge adds missing actions; replace takes the file's.
- `ImportBatch` snapshots and fingerprints include actions and bonus lots, so undo restores them.
- A broker file sale that does not fit (shortfall) shows in the preview with: "This often means a split or bonus VittNest doesn't know about. Record it from the stock's menu, then import again."
- `transactions.csv` lists events as rows (`SPLIT 1:5`, `BONUS 1:1`) and the bonus lot as a buy at 0 marked BONUS.

### Frontend

- History modal: an event row (desktop: full-width divider; mobile: thin card) in date order. Lots render one row per segment; the held segment carries a note "bought 6 @ ₹500, became 30 after the split". Bonus lot tagged BONUS.
- Summary cards, `computeActiveStockMetrics`, `computeDormantMetrics` and `StockChartModal`'s own figures read adjusted values through one helper in `util/portfolioMetrics.mjs`.
- Chart markers: buy and sell prices divided by the factor of every split after the trade date, since Upstox's candles are split-adjusted. Today pre-split markers already sit off the chart.
- Stock action menu: "Split or bonus" opens a form (type, ratio phrased as "every [1] share becomes [5]" or "[1] free share for every [1] held", date) with the preview numbers before saving. Dashboard banner for suggestions: Review, Dismiss.
- Add-lot and sell forms: when the date is before the stock's latest event, a hint says to enter quantity and price as they were on that date.

### Cascades and scripts

Stock delete, user delete hooks, `cleanup:orphans` and `merge:duplicate-stocks` include `CorporateAction`.

### Delivery

Built on `feat/live-instrument-list` (after merging master into it), shipped as one PR with fix A, since A must not reach master without this.

## QA cases

Ledger (unit, pure):
1. No actions: identical output to today for every existing test and the 500 randomized ledgers.
2. Split on a fully held lot: ×ratio quantity, ÷ratio price, cost unchanged.
3. Split on a partly sold lot: sold part unchanged (count, prices, P&L), held part converted, two segments.
4. Sale dated D after a split on D: in new units, consumes converted lots.
5. Buy dated D: new units, not multiplied.
6. Sale before D: old units, P&L unchanged after adding the split.
7. Two splits years apart: factors multiply, three segments.
8. Consolidation (10:1): quantity down, price up; fraction floored from the newest lot.
9. Non-integer split (2:5) on an odd holding: floored total, newest lot absorbs the fraction.
10. Bonus 1:1 with all shares held: free lot equal to holdings at price 0; average halves; invested unchanged.
11. Bonus 1:2 on an odd holding: floored.
12. Bonus, then partial sale: older paid lots sell first at real cost; free lot last.
13. Bonus lot vs a buy on D: not pooled; bonus consumed first.
14. Bonus when nothing is held at D: no lot, action kept, warning in preview.
15. Split when nothing is held at D: no-op, warning.
16. Split and bonus on the same day: applied in creation order.
17. Backdated sale before D added after a bonus: bonus lot shrinks on replay.
18. Previously unreplayable stock (post-split sales larger than pre-split holdings): becomes consistent once the split is recorded.
19. Reverse split creating a shortfall for a later sale: rejected with the sale named.
20. Same-day lot pooling with a factor: pro-rata unchanged.

Service and routes (memory replica set):
21. Create with preview writes nothing.
22. Create writes action, bonus lot, caches and Stock totals in one transaction; failure leaves nothing.
23. Delete action restores pre-action numbers exactly; refused when a later sale needs it.
24. Edit ratio or date replays correctly.
25. Another user's stock: 404.
26. Invalid input (zero or negative ratio, from = to, future date, date before first lot is allowed but warns): 400.
27. Stock delete, user delete and orphan cleanup remove actions and bonus lots.
28. Per-user price feed refreshes after an action.

Suggestions:
29. ISIN serial change for the same issuer: split suggested.
30. ISIN change with a different issuer code (merger, demerger): not suggested as a split.
31. Price ratio ~5 on old lots: split suggested; ~2 with unchanged ISIN: bonus-or-split suggested, user picks type.
32. One typo lot at 10× price among normal lots: no suggestion (ratio must be consistent across lots before a date).
33. Dismissed suggestion stays dismissed; a different ratio reappears.
34. Upstox unreachable: no price suggestions, no error to the user.

Import and export:
35. Backup v2 round trip: identical numbers after restore.
36. Backup v1 still imports.
37. Re-import of the same backup: actions dedupe, nothing duplicated.
38. Replace-all with actions in the file.
39. Undo of an import that added actions: actions and bonus lots gone, fingerprints match.
40. Zerodha tradebook with pre-split trades over a portfolio with a recorded split: matching unaffected.
41. Zerodha tradebook whose post-split sale overflows: preview shows the split hint.
42. CSV exports list events and the bonus lot.

Frontend:
43. History modal desktop and mobile: event rows in order, split lot in two rows with the note, BONUS tag.
44. Summary cards, dashboard row, dormant metrics and chart stats use adjusted values.
45. Chart markers for pre-split trades sit on the adjusted price line.
46. Action form: preview numbers, errors shown, saves and refreshes.
47. Suggestion banner: review opens a prefilled form; dismiss hides it.
48. Add-lot and sell hint for dates before an event.

## Left to the builder

Component structure, endpoint response shapes beyond the fields named here, exact copy of hints and notes, and the price-ratio tolerance (8% is a starting point to tune against test data).
