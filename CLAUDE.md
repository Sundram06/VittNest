# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

---

## Project: VittNest: Stock Portfolio Tracker

An equity portfolio tracker for Indian retail investors. Core concept: FCFS/FIFO accounting: when shares are sold, costs and P&L are attributed to the **oldest purchase lots first**. Each buy is a `History` row (a lot) and each sale is a `SellEvent`; the ledger is replayed from these two to get holdings and P&L (see FIFO Ledger below).

---

## Commands

### Backend (`/backend`)

```bash
npm run dev        # Dev server with --watch and .env.development
npm start          # Production server
npm test           # Run Vitest integration + unit tests
npm run smoke      # Alias for npm test
npm run dev:sandbox # Backend on an in-memory copy of the DB (safe for manual testing)
```

Run a single test file:
```bash
npx vitest run tests/unit/ledger.test.mjs
```

Extract/rebuild instruments list from raw Upstox data:
```bash
npm run extract:instruments   # Reads complete.json → writes assets/instruments.json
npm run env:check             # Validate required env vars are present
npm run sync:instruments      # Dry run of the daily instrument sync, plus holdings waiting for an answer; -- --apply writes after a backup
```

### Frontend (`/frontend`)

```bash
npm run dev        # Vite dev server (port 5173)
npm run build      # Production build
npm run lint       # ESLint (0 warnings allowed)
npm test           # Vitest + Testing Library (jsdom)
npm run test:watch # same, in watch mode
npm run preview    # Preview production build
```

---

## Architecture

### Backend (`backend/src/`)

**Entry**: `server.mjs` → `app.mjs` → `createApp()`

**Startup sequence** (`server.mjs`):
1. `connectMongo()`: MongoDB connection
2. `extractData()`: Rebuilds `assets/instruments.json` from `assets/complete.json` (the stale fallback list)
3. `refreshFromUpstox()`: downloads Upstox's current NSE list; if that worked, `syncStocks()` brings stored stocks in line with it (see Instruments below). Both repeat daily.
4. `createApp()`: Express app with middleware + routes
5. `initInternalWebSocket(httpServer)`: WebSocket server at `/ws/market-data`
6. `httpServer.listen(PORT)`
7. `subscriptionService.syncFromDB()`: loads active instrument keys from DB
8. `fetchAndCacheLTP(keys)`: seeds last-known prices via REST (works when market is closed)
9. `connectUpstox()`: opens Upstox WebSocket V3, subscribes to all active keys

**Middleware order** (in `app.mjs`): `requestId` → `helmet` → `cors` → `jsonBody` (100 KB; import routes parse their own 5 MB body after authentication, see `middlewares/json-body.mjs`) → `passport` (no sessions) → routes → `notFound` → `errorHandler`. `trust proxy` comes from `TRUST_PROXY`.

**Route files**: `system.routes.mjs`, `auth.routes.mjs`, `stock.routes.mjs`, `history.routes.mjs`, `market.routes.mjs` (instrument search lives here: `GET /api/instruments/search`), `transfer.routes.mjs` (backup/restore, see below), `corporate-action.routes.mjs` (`GET/POST /corporate-actions`, `DELETE /corporate-actions/:id`), `contact.routes.mjs` (`POST /api/contact`: the public contact form, emailed to `CONTACT_EMAIL` with the sender as reply-to; the address never reaches the browser. Validated first, then limited to 10 per IP and 3 per sender per hour; every field is HTML-escaped with `utils/html.mjs`)

**Pattern**: Routes → Controllers (thin, only HTTP) → Services (all logic) → Models (Mongoose).

**Error handling**: Throw `AppError(message, statusCode, { code })` anywhere (`code` is optional and is sent as a top-level `code` the frontend branches on); `asyncHandler` wraps all route handlers and forwards errors to the global `errorHandler` middleware. Response shape:
```json
{ "success": false, "message": "...", "error": { "message": "...", "requestId": "..." } }
```

**Request validation**: `validateRequest(zodSchema)` middleware populates `req.validated`. Controllers always read from `req.validated`, never `req.body`.

**Auth**: `authenticateJWT` resolves `Authorization: Bearer <token>` through `services/auth-token.service.mjs` and sets `req.userId`. Every route that reads or changes user data requires it, including instrument search and `POST /logout`.
- Tokens are signed and verified only in `utils/jwt.mjs` (HS256 pinned). Each carries `ver`, which must equal the user's `tokenVersion`; `POST /logout` and a password reset increment it, so every earlier token of that user stops working (logout is per account, not per device). Checking it costs one indexed User read per request.
- Sessions: a token lasts 1 hour (`SESSION_IDLE_SECONDS`) and carries `sst`, the sign-in time. `POST /api/auth/renew` swaps a valid token for a fresh one with the same `sst`; no token's `exp` passes `sst` + 12 hours (`SESSION_MAX_SECONDS`), and renewal is refused with 401 `SESSION_LIMIT` once that is reached. Tokens without `sst` use `iat`. Both limits live in `config/constants.mjs`; the frontend repeats the 12 hours in `util/api/session.mjs`.
- The User model's `toJSON` strips the password, reset and verification token hashes, and `tokenVersion`. Return user documents, not `.lean()` objects, so this always applies.
- Login gives one answer (401 `INVALID_CREDENTIALS`) for an unknown email, a wrong password and a Google-only account, and compares against a fixed hash when there is no password so timing matches. `EMAIL_NOT_VERIFIED` is only returned after the password matches. Forgot-password answers the same for every address; Google accounts are emailed a notice instead of a reset link. Registering an existing email still says so.
- Rate limits (`middlewares/rate-limit.mjs`, in memory, per process) are set in `auth.routes.mjs`: login 10 failures per account and 50 requests per IP per 15 min; password and verification emails 3 per address and 10 per IP per hour; register 10 per IP per hour; token checks 30 per IP per 15 min. Over the limit: 429 `RATE_LIMITED`. Behind a proxy, set `TRUST_PROXY` or all users share one IP budget.
- Other limits, each defined next to its routes (`by: "user"` keys on `req.userId`, so `authenticateJWT` runs first): instrument search 60 and price history 30 per user per minute (both spend the shared Upstox token); import preview 20, import commit 10, exports 30 (shared by the three downloads) and session renew 30 per user per 15 min. `app.mjs` adds a flood guard of 300 requests per IP per minute ahead of body parsing; `/healthz` is exempt. The live-price WebSocket allows 20 open sockets per address, read with `utils/client-ip.mjs`, which applies `TRUST_PROXY` to the upgrade request the way Express does for `req.ip`.
- Google sign-in has no server session. `/api/auth/google` sets the OAuth `state` in a 10-minute httpOnly cookie (`providers/oauth-state-store.mjs`), so a callback only completes in the browser that started it. The callback stores a one-minute single-use code (`LoginCode`, hashed, TTL index) and redirects to `/oauth-success#code=…`; the page posts it to `POST /api/auth/google/exchange` for `{ user, token }`. The session token never appears in a URL.

---

### Real-time Market Data

Single Upstox Analytics Token (1-year, server-side only) → Upstox WebSocket V3 → `marketCache` (EventEmitter, `instrumentKey → {ltp, cp, ts}`) → internal WebSocket `/ws/market-data` → frontend `MarketDataProvider` (runs `useMarketData`) → components read `useMarketPrices()` → `ltpMap: { stockName → {ltp, cp} }`.

- **Upstox WS** uses protobuf (LTPC mode). Binary frames = price data (`initial_feed` / `live_feed`). Text frames = `market_info` JSON (logged only).
- **REST seed** (`market-quote.service.mjs`): `GET /v3/market-quote/ltp` called on startup and on new stock added, so prices show even when market is closed.
- **Internal WS auth**: first message must be `{ type: "auth", token }`, checked like any request (revoked tokens are refused). No token in URL. Frames over 4 KB close the socket.
- **Per-user feeds**: a client only receives prices for symbols its user holds (`stock.service.listHeldSymbols`). Services that change holdings call `portfolioEvents.holdingsChanged(userId)` (`services/portfolio-events.mjs`), which reloads that user's symbols and sends a fresh snapshot.
- **Cache keys**: `NSE_EQ|ISIN` (pipe format) internally. Converted to trading symbols before sending to frontend.
- **Provider**: `analytics-token.provider.mjs`: reads `UPSTOX_ANALYTICS_TOKEN` from env, throws if missing.

---

### Data Models

**`Stock`**: one document per user-held position:
```
stockName, quantity, avgPrice, totalCostOfStock, userId
instrumentKey   ← NSE_EQ|ISIN, set when the stock is first added from search; missing on older stocks
```
`quantity`, `avgPrice` and `totalCostOfStock` are caches written by the ledger replay. Live LTP, current value and P&L are computed client-side from `ltpMap`, not persisted.

**`History`**: immutable transaction ledger row:
```
quantity, avgPrice, stockId, userId, date          ← buy fields (set on creation; an import correction may overwrite price and date)
dateSold, quantitySold, sellingPrice, pnl          ← caches rebuilt from SellEvents, never written directly
```
One History row per buy transaction.

**`SellEvent`**, **`ImportBatch`**: see FIFO Ledger and Backup sections. **`LoginCode`**: one-minute Google sign-in codes (see Auth).

**`User`**: `name, email, password (bcrypt), googleId, provider ('local'|'google'), isEmailVerified, tokenVersion`, plus hashed reset and verification tokens. `isEmailVerified` undefined means an account from before verification existed, treated as verified.

---

### FIFO Ledger (`src/utils/ledger.mjs`, `src/services/ledger.service.mjs`)

Sells are their own records: one `SellEvent` per sale (`date, quantity, price, source, externalTradeId?, importBatchId?, allocations[]`). The sell fields on `History` rows (`quantitySold, sellingPrice, dateSold, pnl`) are **caches** rebuilt from SellEvents; never write them directly.

- `replayLedger({ lots, sells })`: pure, no DB. Replays sells chronologically; lots consumed oldest trading day first, **same-day lots pooled pro-rata** with the last lot absorbing rounding (identical to the pre-ledger algorithm; frozen copy in `tests/fixtures/legacy-fifo-sell.mjs` is the test oracle). Returns lot caches, per-sell allocations, remaining qty/cost, and a `shortfall` instead of throwing.
- `ledger.service.mjs`: `loadLedger` (derives SellEvents from legacy History caches for stocks with none, source `MIGRATED_DERIVED`), `persistReplay`, `rebuildStockLedger`, `addLotAndRebuild`, `recordSell`, `withTransaction`. Every write path runs inside a Mongo transaction (Atlas replica set).
- A sale is validated by replaying the whole ledger with it added, so a backdated sell that would starve a later sale is rejected (400). A stock whose stored history can't be replayed (legacy sale dated before its purchase) returns 409 on sell or add-lot.
- Migration: `npm run migrate:sell-events` (dry run) / `-- --apply` (writes a JSON backup to `backend/backups/` first).
- Splits and bonuses are `CorporateAction` records (`exDate, ratioFrom, ratioTo`: `ratioFrom` shares held before the ex-date become `ratioTo`; a 1:1 bonus is 1 → 2). `replayLedger` applies each at its ex-date, scaling only lots dated before it, so a sale before the split keeps its allocations and P&L. Trades on the ex-date are post-split. History and SellEvent rows stay as entered; a lot touched by an action gets `splitFactor`, and its `quantitySold`/`sellingPrice` caches are then in post-action units (`quantity × splitFactor` at `avgPrice / splitFactor`). `corporate-action.service.mjs` records and removes them inside a transaction, refusing a change that starves a sale or leaves a lot with a fraction of a share. They go with their stock, all stocks, the user, and orphan cleanup. The backup carries them: merge adds a split the stock lacks (a different ratio on the same day blocks the merge), replace from a backup takes the file's splits, replace from a broker file keeps the stored ones, and undo restores them. The API takes whole-number ratios that increase the share count and refuses a future ex-date.

### Backup, restore and exports (`transfer.routes.mjs`)

`GET /api/export/json` builds the VittNest backup: `{app:"vittnest", schemaVersion:1, stocks:[{stockName, instrumentKey, lots[], sells[], actions[]}]}` with full ISO timestamps and no database ids, so a restore replays to identical numbers. `holdings.csv` and `transactions.csv` are read-only reports (not importable); `csvCell` prefixes `'` on text starting with `= + - @` so a symbol can't execute as a formula.

Import is one pipeline, in `services/transfer/`: parse, dedupe, simulate, preview, commit. Preview and commit take `files: [{ fileName, content }]` (1 to 10 files, 4 MB together); `plan.service.parseFiles` combines them into one trade list so related reports, such as an equity tradebook and an IPO allotment report, import together in any order. A file added twice is read once, a broker trade in two overlapping reports (same symbol, side and trade id) is kept once, tradebooks and VittNest backups cannot be mixed, and only one backup is imported at a time. When a sale has no buy before it, the option's `reason` says so and points at IPO allotments, bonuses, splits and transfers, which never appear in a tradebook; `missing: { before, quantity }` drives the import page's "Add the buy" button, which opens Add Stock prefilled and re-runs the preview after saving.
- `parsers/` turns a file into `CanonicalTrade[]` (`stockName, side, date, quantity, price, source, externalTradeId?, externalOrderId?`). Each parser exports `claims(content)` and `parse(content)`; `parsers/index.mjs` picks the first that claims the raw text. Current parsers: `vittnest.parser.mjs` (the backup JSON) and `zerodha.parser.mjs` (the tradebook CSV from Zerodha Console).
- The Zerodha parser reads columns by header name, not position, because Zerodha has reordered them between versions. Execution times are read as IST. Rows outside delivery equity (F&O, currency) are counted as skipped and shown in the preview, never imported.
- `matching.mjs` decides which file trades the ledger already has. A parser declares its rule: `exact` (backup: same timestamp, quantity and price, or same `externalTradeId`) or `day` (broker: same calendar day, broker fills grouped by order id, quantity equal, price within 1%). A stored row with two candidates on the same day is never matched; the trade is shown as new.
- A `day` match is a correction: the broker's price and fill time overwrite the hand-typed row, and its trade id is stored so a re-import recognises it exactly. Corrections appear per stock in the preview and are only written when the user chooses merge.
- `plan.service.mjs` simulates every option (keep, merge, replace) with `replayLedger` without writing. `commit.service.mjs` re-plans inside `withTransaction` and refuses any stock whose chosen option no longer replays.
- Each commit writes an `ImportBatch` with `before` snapshots plus a per-stock `fingerprintAfter`. `batches.service.mjs` undoes it for 7 days, restoring the raw documents with their original `_id`s, and refuses when a fingerprint no longer matches.

Frontend: `util/api/transfer.mjs`, `ImportExportMenu` (desktop), `MobileActionSheet` (behind the mobile FAB), `EmptyPortfolio` (start card; a dropped file is handed to `/import` via router state), `ImportPage`, `ImportUndoSnackbar`.

### Outbound network

`config/network.mjs` makes http(s) prefer IPv4 in development. Some networks return only AAAA records for Google while having no IPv6 route, which made the OAuth token exchange hang and sign-in return 500. `PREFER_IPV4=false` opts out; `true` forces it in production. A failed Google sign-in redirects to `/login?error=google` instead of surfacing raw JSON.

### Deletion cascades & data scripts

- Deleting a stock (`deleteStockById`, `deleteAllStocks`) removes its History and SellEvents in one transaction, and only if the stock belongs to the requesting user.
- Deleting a user cascades on the **User model** (pre `deleteOne`/`deleteMany`/`findOneAndDelete` hooks): stocks, History and SellEvents go too, joining the caller's session. `account.service.deleteUserAccount(userId)` wraps it in a transaction. There is no HTTP endpoint or UI for account deletion yet. Deletions done by hand in Atlas bypass the hooks.
- `Stock` has a unique index on `{userId, stockName}`.
- Data scripts (all dry-run by default; `-- --apply` writes a JSON backup to `backend/backups/`, git-ignored, first):
  - `npm run migrate:sell-events`: derive SellEvents for pre-ledger stocks; only migrates stocks whose replay reproduces stored numbers.
  - `npm run merge:duplicate-stocks`: merge same-user same-symbol Stock docs.
  - `npm run cleanup:orphans`: remove stocks of deleted users and History/SellEvents whose stock is gone.
- `npm run dev:sandbox`: runs the backend on an in-memory copy of the DB (copied read-only from `DB_URI` at start). Use it to test write paths in the UI without touching Atlas.

### Stock Quantity & Avg Price Recalculation

Adding a lot to an existing stock (`history.service.createHistory`, or `stock.service` when the symbol is already held) goes through `ledger.addLotAndRebuild`, which replays the ledger and writes `quantity` (unsold shares) and `avgPrice` (weighted average of unsold lots) back to the Stock. They are never maintained independently.

`GET /stocks` (`stock.service.listStocksForUser`) recomputes quantity and average from the unsold lots in two queries whatever the portfolio size: all the user's stocks, then all their lots in one `$in` query sorted `{stockId, date, _id}`, grouped in memory. The sort matches the old per-stock queries so the floating-point sums are identical; `tests/fixtures/legacy-list-stocks.mjs` is the oracle.

---

### Frontend (`frontend/src/`)

**State**: Redux holds only auth (`auth-slice`). React Query (`@tanstack/react-query`) holds all server data (stocks, history, price history).

**Custom hooks**:
- `useHydrateAuth`: On mount, reads localStorage token → `GET /api/me` → dispatches `login`. Sets `isAuthLoading` false when done. A 401, 403 or 404 ends the session; a server or network error keeps the token. Run in `Root.jsx`.
- `useCompleteSignIn`: the one place password and Google sign-in finish: stores the token, dispatches `login`, starts loading the dashboard (`util/preloadDashboard.mjs`: its code chunk plus the stocks and history queries) and navigates to `/dashboard`.
- `usePortfolioData({ activeTab, search })`: Fetches stocks + history via React Query (query definitions shared in `util/api/portfolioQueries.mjs`, also used by `PortfolioSummary` and the sign-in prefetch), computes `historyByStockId`, `activeStockMetrics`, `filteredStocks` with `useMemo`.
- `usePortfolioActions({ setAddOpen, setDeleteModalOpen })`: All mutations (create stock, add to position, sell, delete). Calls `queryClient.invalidateQueries` on success to trigger refetch.
- `useMarketData()`: Connects to `/ws/market-data`, sends `{ type: "auth", token }` as first message, handles `snapshot` and `ltp_update` messages, exponential backoff reconnect. Returns `{ ltpMap, isConnected }`. Called only by `MarketDataProvider` (`context/MarketDataContext.jsx`), mounted on the dashboard; components use `useMarketPrices()`.

**`activeTab`**: `0` = active stocks (`quantity > 0`), `1` = dormant stocks (`quantity ≤ 0`).

**Loading states**: `FullPageLoader` (wordmark, spinner, message) covers sign-in and the auth check. While the first stocks and history load, `PortfolioSummary` shows skeleton cards and `PortfolioTable` shows `PortfolioSkeleton` (table columns from `stockTableColumns.js` on desktop, compact rows on mobile), never zero values. Both skeletons are `role="status"` regions named "Loading your …"; tests call `waitForPortfolio()` from `render.jsx` before reading data.

**Splits** (`util/splits.mjs`): `historyQuery` passes every History row through `adjustLotForSplits`, so all screens see a split lot in today's units (`quantity × splitFactor` at `avgPrice / splitFactor`) with the typed values under `entered`. `["corporateActions"]` holds the user's splits; the history view shows a note for them and "Entered as" under each adjusted lot. The banner's "Manage" (or, with none recorded, the "Record it" prompt after the lots) opens `SplitDialog`, which records one (split `old:new`, bonus `bonus:held`, converted by `toStoredRatio`) or removes one. Mutations and imports invalidate it with stocks and history.

**Portfolio metrics** (`util/portfolioMetrics.mjs`):
- `computeActiveStockMetrics(stocks, historyByStockId)`: per-stock `totalInvested` and `avgPrice` from active history rows
- `computeDormantMetrics(historyRows)`: realized P&L, avg buy/sell price for fully exited positions
- `liveStockMetrics`, `priceDayChange`, `portfolioTotals`: current value, P&L and day change from `ltpMap`. All money math lives in this file; formatting (`rupee`, `signedRupee`, `percent`, `toneColor`) lives in `util/format.mjs`.

**API layer** (`util/api/`): `request.mjs` attaches the token via `session.getValidTokenOrThrow()` (throws if the JWT expired). Token stored in `localStorage`. Session expiry timer scheduled in `App.jsx` on mount; when it fires, the sign-out message says whether the user was idle for an hour or reached the 12-hour limit. `useSessionRenewal` (mounted in `App.jsx`) renews the token on page activity once it is 5 minutes old, so an hour without activity signs the user out. Logout calls `POST /logout` so the server revokes the token, then clears it locally.

**Routing** (`App.jsx`): `/` landing, `/dashboard`, `/import`, `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/oauth-success` (exchanges the Google one-time code), `/privacy`, `/terms`, `/contact`. Public pages must also be listed in `Root.jsx` so the signed-in header is hidden. Every page and the chart modal load through `util/lazyWithReload.mjs`: when a chunk is missing after a deploy, the tab reloads once (at most once per 10 s, never offline) instead of showing the router's error page.

**Landing and public pages**: `pages/LandingPage.jsx` only composes sections from `component/landing/`. All copy is data in `component/landing/landingContent.js` and `component/legal/legalContent.js`; every statement there must stay true of the shipped app, so update them with any feature change. The FIFO example's numbers are computed from its trades (`landing/fifoMath.js`). `PublicPageLayout` (nav, column, `SiteFooter`) frames the legal and contact pages.

**Theme** (`theme/`): MUI theme with dark/light toggle. Mode persisted to `localStorage` under key `vittnest-theme-mode`. Brand accent: teal `#0A7B7B` (light) / `#0fb3af` (dark). Dark bg `#0a0a0a`. Fonts: DM Sans (UI), Newsreader italic (logo/display). Orange `#df6035` is retired; never use.

**Responsive**: `PortfolioViewSwitch` uses `useMediaQuery(theme.breakpoints.down('md'))`: mobile renders `PortfolioMobileList`, desktop renders `StockTable`.

**Mobile portfolio list** (`PortfolioMobileList`): Zerodha-style compact 3-line rows in a flat Paper list. Tapping a row opens a `SwipeableDrawer` action sheet (Add/Sell/History/Delete). On phones a 48 px round "+" FAB opens `MobileActionSheet` (add, import, export); the dashboard adds bottom padding so the last row scrolls clear of it.

**Mobile history** (`StockHistoryModal`): On mobile it renders `SwipeableDrawer` with compact per-lot cards (Lot N badge, buy row ↓, sell row ↑, "still held" line for partial lots) and a pinned summary footer (Total Sold + Total Unsold). Desktop shows the full table modal unchanged. Modal is always mounted (not conditionally rendered) to allow proper animation.

---

### Conventions

- **Comments.** No comment unless it is genuinely necessary: a non-obvious rule, a constraint not visible in the code, a reason a safe-looking change would break something, a security reason, an external API quirk. Nothing the code already says, no section banners, no JSDoc that only repeats names, no commented-out code, no notes left over from writing the code, no references to past discussions, reviews or PRs. Keep any comment as short as its reason allows.
- **No em dashes anywhere**: code, comments, UI text, commits, PRs and docs. Use a colon, comma, period or parentheses. An empty value in the UI is shown as an en dash ("–"). Vendored plugin files under `.claude/skills/` are exempt.
- **Commits and pull requests.** Commit or push only when the owner says so for that change; they review every diff first. Never push to master (protected: PR plus both CI checks). Commits and PRs are the owner's alone: no mention of Claude or AI anywhere (no `Co-Authored-By`, "Generated with" or "Generated by" lines, nothing in titles, bodies or branch names), author and committer are the owner. A cloud session's GitHub connection appends a "Generated by Claude Code" footer to any PR it creates or edits, so from a cloud session push the branch only and give the owner the PR title and description to open the PR themselves on GitHub. The commit body leads with why the change could not wait, then lists what to rework later. Author email is `sundramgupta9@gmail.com`; set it with `git config --local user.email` in a new clone, never globally. Never put real portfolio figures in commits, fixtures or test data.
- **Server data lives in React Query. Redux holds only auth.** Mutations invalidate `["stocks"]` and `["history"]`. Do not keep a second copy of server data in Redux.
- **Every backend call goes through `util/api/request.mjs`.** `apiFetch` returns the Response, `apiJson` returns parsed JSON. Both attach the token, encode the body, and throw an Error carrying the server's `message` and `code`. Components should not call `fetch`. Pages reached before sign-in (register, login, verify email, forgot and reset password) pass `auth: false`, so a stale stored token is neither sent nor cleared.
- **Live prices come from context.** `MarketDataProvider` owns the single WebSocket; components call `useMarketPrices()`. Outside the provider it returns an empty map instead of throwing.
- **Tests.** `src/test/render.jsx` renders a component with store, query client, theme and router. Scope queries with `within(...)`: a symbol appears in both the summary cards and the table.
- **Not settled yet:** PropTypes are declared in 8 components and disabled in 12; hooks are split between `.js` and `.jsx`; `component/` is singular while `pages/` is plural.

### Instruments and stock identity

`instrument-master.service.mjs` holds Upstox's NSE equity list in memory: downloaded from `assets.upstox.com/.../NSE.json.gz` (2 MB, no auth) at startup and daily, plus the company shares from `BSE.json.gz` (0.9 MB) that NSE does not list (about 2,400, such as ATVPR). NSE always wins: a dual-listed share is only ever NSE. A BSE-only stock stores `exchange: "BSE"`, its `BSE_EQ|ISIN` key and its BSE scrip code as `exchangeToken`; tokens are looked up together with their exchange. If NSE later lists it, the sync moves it there. Instrument search offers BSE results only for such shares. with the bundled `assets/instruments.json` as a stale fallback (no tokens; it never overrules a stored key). The bundled file is the September 2025 list: EQ-series rows plus every NSE equity share (`INE`/`IN9` with type `01`, any series), and it doubles as the record of each symbol's ISIN at that time.

A stock is matched to its current listing by, in order: `exchangeToken` (with its exchange), its stored key, the single live share of the same issuer, its symbol, then the symbol NSE renamed it to (`symbol-change.service.mjs`: NSE's `symbolchange.csv`, downloaded before each sync as a browser-like request since NSE refuses others, with a bundled copy in `assets/symbolchange.csv`; chains are followed, ZOMATO to ETERNAL). The token is the identity because it survives both kinds of change: comparing the September 2025 and December 2026 lists, it stayed the same through all 57 ISIN changes and 55 renames. It is not absolute: MAANALU's token changed with the same ISIN, which the stored key covers and the sync then corrects. Indian equity ISINs read `INE` + 4-character issuer + 2-digit security type (`01` = equity) + 2-digit serial + check digit; a split or face-value change keeps issuer and type and raises the serial (`INE814H01011` → `INE814H01029`). Issuer + type is unique among live NSE shares except one company's DVR.

`instrument-sync.service.mjs` `syncStocks()` runs after each successful download (and from `npm run sync:instruments`). For every stock it fills in the token, replaces a stale `instrumentKey` (Upstox returns no price for a retired ISIN), follows a rename (old symbol kept in `aliases`, so imports still match it; skipped if the user already has a stock under the new name), and sets `isinChange` when a holding's ISIN moved to a higher serial of the same issuer, unless a split is already recorded since its first buy. The ISIN the holding was bought in comes from, in order: `isinConfirmed` (the ISIN its quantities are known to be in, set by the sync when nothing needs asking and when the user answers a flag, so an answered flag never returns), the ISIN on its earliest imported buy (broker files carry it), its stored key, and for a stock without one, the bundled list. A stock no list can find gets `unlisted {since, convertedTo?}`; `convertedTo` names the company's single live share when the stock was a partly-paid (`IN9`) one, as AIRTELPP to BHARTIARTL.

A stock with `isinChange` is a likely split: adds and sales answer 409 `SPLIT_CHECK_NEEDED`; the dashboard lists it, its row shows SPLIT? with add and sell disabled and no price or P&L (it would show a false loss), and its history offers "Record split" or "No split" (`POST /stocks/:id/no-split`). Recording any split clears the flag.

`price-check.service.mjs` runs after each sync. Upstox's daily candles are adjusted for splits and bonuses (Adani Power reads about 130 on days it traded near 650), so every unsold buy, in today's units, is compared with its day's candle (`utils/price-check.mjs`): one more than 15% above the day's high whose ratio to the close matches a known split or bonus multiplier sets `priceHint {ratioFrom, ratioTo, lotDate, paid, adjusted, fitsFrom}`. This is the only signal for bonuses and for splits older than the bundled list. A hint never blocks, but like a flagged holding it is left unpriced (no value or P&L, out of the totals) until answered: the history explains it and opens the split dialog at that ratio, or `POST /stocks/:id/price-hint/dismiss` records it in `priceHintDismissed` so it does not return. Recording a split clears it. A split and a bonus may share an ex-date (Bajaj Finance, June 2025); only the identical action twice is refused.

`conversion.service.mjs` moves a holding into the stock it became (partly paid to fully paid, a merger): `POST /stocks/:id/move/preview` and `POST /stocks/:id/move` with `{intoSymbol, ratioFrom, ratioTo, extraPerShare, date}`. Each buy is moved in place, keeping its date and broker trade id, restated in the new stock's shares with `extraPerShare` (call money) added to the cost, and its earlier form kept in `History.convertedFrom`. Target splits between the buy and the move are divided out so the replay scales correctly. The new stock is created if needed; the old one is deleted and its name added to the new one's `aliases`. Refused: sales on the old stock, a fractional result, an unlisted target, a date before the last buy. The app offers it from the "no longer listed" note ("Move into BHARTIARTL" when `convertedTo` is known, else "Move into another stock").

Upstox's `/v2/instruments/search` is a fuzzy text search (autocomplete only; it can't look up a token). Zerodha's public `api.kite.trade/instruments` has the same tokens but no ISIN, so it can't build Upstox keys.

---

## Planned Work

**Phase 5, real price history for stock chart: done, merged.**
- `GET /api/market/history/:instrument?range=1W|1M|3M|6M|1Y|ALL` (JWT). `:instrument` = URL-encoded instrument key, or bare symbol for pre-Phase-1 stocks (resolved via `subscriptionService.keyForSymbol`).
- `market-history.service.mjs` → Upstox `/v3/historical-candle/{key}/days/1/{to}/{from}`, normalised to ascending `{date, price(close), open, high, low, volume}`, 1h in-memory cache per key+range. ALL = 5 years, single request.
- Frontend fetches ALL once per stock (`util/api/market.mjs`, React Query key `["priceHistory", instrument]`), range pills filter client-side. Today's LTP appended as a live tip. Buy/sell markers snap to last trading day on or before the event. Recharts animation disabled (1240-point series).

**Phase 6, polish: done.** Teal theme on auth pages (shared `AuthShell`), no navy header in dark mode, a11y/Lighthouse pass.

**Broker import.** Zerodha tradebook CSV is supported. Groww and Upstox need their own parsers in `services/transfer/parsers/`. Kite Connect cannot replace the CSV: its trades endpoint covers the current day only, it is licensed for the developer's own account, and tokens expire daily. Rules the parsers follow:
- A broker file is parsed into the same `CanonicalTrade[]` the VittNest backup produces, then reuses dedupe → simulate → preview → commit unchanged.
- Matching a broker trade against one the user typed in by hand: same calendar day (not timestamp), same side, same quantity **after grouping the broker's fills** by order id (or by day+symbol+side when the file has none), and price within 1%. Ambiguous matches are never merged silently; the preview asks.
- The broker file is the source of truth for a matched trade: its price **and its trade time** replace the manual values (manual entries store midnight, so ordering of same-day lots can change, which the preview must show as a P&L delta).
- Charges (brokerage, STT) are out of scope: manual entries have none, so mixing them would make realised P&L part net, part gross.
- Trades imported this way carry `externalTradeId`, so re-imports match exactly and the fuzzy rule runs only once per trade.

**Splits, bonuses and the live instrument list: built.** See FIFO Ledger, Splits and Instruments above. Still open:
- Price checks cover the last 5 years of candles; older buys are not checked.
- Demergers: the listed entity keeps the token (TATAMOTORS became TMPV), but shares of the new company (TMCV) must be added by hand.
- A holding with sales cannot be moved into another stock; the remaining shares are moved by hand.
- Live prices come over `wsfeeder-api.upstox.com`; REST LTP covers it when the socket is down.

---

## Key Limitations (Current State)

- **Email sender**: Gmail SMTP via personal `GMAIL_USER`; needs dedicated account or Resend + custom domain for production. All mail goes through `sendEmail` in `utils/email.mjs`; without credentials nothing is sent, and the link is logged only outside production.
- **Caches** (`utils/ttl-cache.mjs`) are in memory per process and capped: 500 search queries, 200 price-history series.
- **Instrument list**: if Upstox's download fails, the bundled list is used and stored keys are left alone until the next successful refresh.
- **Upstox account must be active**: if Upstox segments deactivate (error `UDAPI100058`), WS feed 401s while REST LTP still works. Reactivate from Upstox app.

---

## Environment Variables

Backend `.env.development` / `.env.production`:
```
PORT, DB_URI, FE_URL
JWT_SECRET
TRUST_PROXY                      ← number of proxies in front of the app (e.g. 1); unset = none
UPSTOX_ANALYTICS_TOKEN           ← single 1-year token for all market data
GMAIL_USER, GMAIL_APP_PASSWORD, APP_URL
CONTACT_EMAIL                    ← where contact-form messages go; without it the form answers 503
GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI
```

Frontend `.env` (Vite):
```
VITE_API_URL=http://localhost:3000
```

---

## Continuous integration

`.github/workflows/ci.yml` runs on every pull request, on pushes to master, and by hand from the Actions tab. A new push to a pull request cancels its older run; runs on master are never cancelled. Two jobs, both must pass:

- **Backend:** `npm ci`, `npm test`. The tests start an in-memory MongoDB replica set, so no database or env file is needed. The MongoDB binary is cached between runs, keyed on the `mongodb-memory-server-core` version, and downloaded in its own step before the tests: the test files run in parallel, and on a cold cache they raced on the download's lock file.
- **Frontend:** `npm ci`, `npm run lint`, `npm test`, `npm run build`.

`.github/dependabot.yml` opens one pull request a month when the actions used here have new versions; npm packages are not included.

Run the same commands locally before pushing. Use `npm run lint`, not `npx eslint src`: on ESLint 8 a bare directory lints only `.js` files and silently skips every `.jsx`.

## Testing

Frontend tests live in `frontend/src/test/` (Vitest, jsdom, Testing Library): `dashboard`, `portfolioSummary`, `portfolioMetrics`, `authFlows` (login, Google code exchange, logout), `hydrateAuth` (restoring a session on load), `verifyEmail` (one request per link under StrictMode, resend), `passwordPages` (forgot and reset password send once, server messages), `lazyWithReload`.

Backend tests live in `backend/tests/` (`unit/`, `integration/`). Run with Vitest in Node environment.

- `ledger.test.mjs`: replayLedger unit tests incl. 500 randomized ledgers vs the legacy algorithm
- `transfer-file.test.mjs`: backup parsing and CSV escaping (formula-injection guard)
- `zerodha-parser.test.mjs`: tradebook columns in either order, IST times, skipped segments, missing columns
- `zerodha-import.test.mjs`: tradebook over a hand-typed portfolio: corrections, split fills, ambiguity, re-import, undo
- `import-export.test.mjs`: export→import round trip, dedupe, conflicts, undo, replace-all (memory replica set)
- `transfer-routes.test.mjs`: download headers, 413 on oversized upload, undo routing
- `list-stocks.test.mjs`: batched holdings list matches the per-stock oracle on 20 random portfolios and issues one History query
- `ledger-service.test.mjs`: service tests against in-memory Mongo replica set (mongodb-memory-server)
- `instrument-master.test.mjs`: list filtering, ISIN issuer code, lookup by token, key, issuer and symbol, BSE-only shares
- `instrument-sync.test.mjs`: daily sync (keys, tokens, renames, split flag, keyless stocks, unlisted and partly-paid), blocked adds and sales, clearing the flag, imports under an old symbol, adding by an old symbol, BSE-only stocks, the price check
- `symbol-change.test.mjs`: NSE's rename file, rename chains
- `price-check.test.mjs`: split and bonus ratios, matching buys to adjusted candles
- `conversion.test.mjs`, `conversion-routes.test.mjs`: moving a holding into another stock (call money, mergers, target splits, refusals)
- `ledger-actions.test.mjs`: replay with splits and bonuses (earlier sales unchanged, ex-date boundary, compounding)
- `corporate-action.test.mjs`: recording and removing splits, fractional and starved-sale refusals, cascades
- `split-backup.test.mjs`: splits in export, restore, merge, replace and undo
- `corporate-action-routes.test.mjs`: auth, validation and status codes of the split routes
- `auth-validation.test.mjs`: 400 responses for invalid auth inputs
- `auth-security.test.mjs`: no secrets in user responses, one login answer, rate limits, logout and reset revocation, algorithm pinning, Google code exchange
- `http-security.test.mjs`: security headers, body limits, removed Upstox login routes
- `instrument-search-route.test.mjs`: search requires a token and validates `q`
- `market-data-websocket.test.mjs`: 4 KB frame limit, revoked tokens, per-user price feeds
- `contact-route.test.mjs`: contact form delivery, validation, header-injection guard, rate limit, 503 when unconfigured
- `ttl-cache.test.mjs`, `oauth-state-store.test.mjs`, `html.test.mjs`: unit tests
- `portfolio-routes.test.mjs`: Route integration tests with mocked services
- `portfolio-auth-guard.test.mjs`: 401 without bearer token
- `frontend-contract.test.mjs`: Response envelope shape assertions
- `system-api.test.mjs`: Health check + 404 handling
