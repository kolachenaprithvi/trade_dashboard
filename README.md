# Tradely Index Terminal

A private NSE index F&O dashboard foundation with a React + Vite + TypeScript frontend and a FastAPI backend. The backend owns all Upstox calls and secrets. The UI supports NIFTY, BANK NIFTY and India VIX, with index overview, futures, option chain, OI analytics, technicals, and connection freshness modules. The left rail also includes a Swing Trade screen for an on-demand directional stock scan and Excel export.

## Current data behavior

- With no `UPSTOX_ACCESS_TOKEN`, the app shows clearly labeled demo/empty states. It never invents prices.
- With a valid server-side Upstox access token, index quotes, daily OHLC snapshots, and live quotes for SBI, Axis Bank, ICICI Bank, HDFC Bank, and Kotak Mahindra Bank can be requested. The bank box shows quotes and price change only; it does not invent constituent weights. Upstox says manual access tokens are generated from Developer Apps; auth is OAuth, and the access token is sent as a bearer token. Tokens should be treated as private and may need regular regeneration.
- The browser connects to the backend WebSocket, which relays snapshot refreshes and heartbeat/freshness state. This is **snapshot mode**, not Upstox's streaming Market Data Feed V3. The official V3 feed requires a bearer-authenticated WebSocket, follows a redirect, and uses binary Protobuf messages. Implementing that upstream feed safely requires confirming the exact account entitlement and testing its current Protobuf schema with your token. No feed scope is assumed here.
- BANK NIFTY is the initial selected index across the dashboard; a previously selected index is restored from this browser's saved chart settings. The cards below the bank constituents show call/put OI changes and the put/call OI-change ratio across 10 strikes on either side of ATM, then total call/put OI and PCR across 20 strikes on either side of ATM. The Overview font-size control adjusts key market-data values from 18–36px, defaults to 24px, and remembers the selection in this browser; important figures use stronger font weights for readability. The Futures tab resolves current-month index contracts through Upstox Instrument Search and displays returned futures quotes, spot basis, and OI change when Upstox supplies the fields. Overview shows the five NIFTY or BANK NIFTY option contracts with the largest absolute OI change among strikes within 10 strikes above and below ATM (21 strikes including ATM), colored green for increases and red for decreases; the chain refreshes every minute during NSE market hours. OI Analytics loads the current option chain; its PCR, OI totals, and OI changes update with the chart's selected ATM strike range (±5/10/15/20 or all returned strikes). The chart shows call/put OI change by strike when Upstox provides previous OI. The Technicals and Strategy Lab views request daily candles for EMA 20/50, RSI 14, MACD histogram, and Supertrend (10, 3). The option chain defaults to the five strikes on either side of ATM and can be expanded to all returned strikes. A Light/Dark selector remembers the choice in this browser.
- The Overview chart displays verified Upstox candles at selectable 1/3/5/10/15/30-minute, 1/2/3/4-hour, daily, weekly, monthly, and yearly intervals. The yearly interval aggregates monthly OHLCV data. Horizontal and vertical scroll controls complement the chart's built-in zoom and drag controls. EMA 50/100/200, RSI 14, session-reset VWAP, and Supertrend overlays are available. When Upstox supplies no index volume, VWAP displays an equal-weight candle-price proxy and identifies it as such. Supertrend period and multiplier are configurable. The index, timeframe, overlays, and Supertrend settings save in this browser and restore on return; this does not sync across browsers or devices. The chart supports fullscreen, but uses Upstox candle data rather than TradingView market data.
- Swing Trade scans NSE single-stock F&O underlyings matched to NSE equities, then filters for a ₹200–₹5,000 latest close and at least 1,000,000 daily volume. It applies the notebook's daily continuation/reversal rules, requires EMA/RSI confirmation plus aligned Supertrend 7,2 and 10,3 on the latest completed 75-minute candle, and applies a 20-session relative-strength filter versus NIFTY 50: LONGs must outperform NIFTY and SHORTs must underperform. Relative strength is calculated from the last 21 completed common daily closes (20 return intervals); the displayed excess return is in percentage points. The 75-minute bars come directly from Upstox Historical Candle V3; they are not resampled. The scanner tries the newest 89 calendar days first and fetches older chunks only if that history does not contain 220 completed candles, reducing unnecessary requests while retaining the indicator-history fallback. Historical requests are serialized and paced, 429 responses honor `Retry-After` or use bounded backoff. The rate-limit protection can make a full-universe scan take several minutes. The indicator-alignment score is a heuristic, not a probability. The scan does not fetch options or calculate spread legs; those workbook tabs are intentionally cleared. Completed scans appear in the dashboard notification bell with a password-protected Excel download for 30 minutes; the generated workbook is held in backend memory and may be lost if that service restarts. Results are exported into the supplied workbook template from `backend/app/templates/`.

## Paper trading ledger

- Paper Trading is a manual simulation ledger. Saving or closing a position only records user-entered prices; the app never sends broker orders or fabricates fills.
- Each record stores strategy, instrument, long/short direction, entry and exit price, quantity, multiplier, estimated total fees, optional stop/target levels, notes, and UTC timestamps. Single-instrument P&L is calculated as direction × price change × quantity × multiplier − fees. Builder-created options positions also store every leg; closing one requires an exit premium for each leg, and the server calculates leg-weighted P&L after fees. For options, use lots as quantity and the contract lot size as multiplier.
- The Strategy Library saves a reusable name, notes, and (for builder-created strategies) the full option structure. In Strategy Lab, “Save & record paper trade” saves the template and logs its simulated entry together. Existing trade names are copied into the library at startup so prior history remains usable.
- Results include closed-trade win rate, net realized P&L, average win/loss, profit factor, realized max drawdown, and expectancy, grouped by strategy name. Open positions are excluded from realized statistics; unrealized P&L is not guessed. Use a consistent strategy label to compare its trades.
- Local development uses SQLite at `backend/tradely.db` with `DATABASE_URL=sqlite:///./tradely.db` in the repository-root `.env`. For free cloud hosting, use a managed PostgreSQL provider such as Neon and set its PostgreSQL connection URL as the Render `DATABASE_URL` secret. SQLite remains available for local work; the API uses the same paper-trade schema on both databases. Local and hosted databases are separate, so trades do not sync between them automatically.

## Local run

1. Copy `.env.example` to `.env` in the repository root and set a long `DASHBOARD_PASSWORD`. Keep `UPSTOX_ACCESS_TOKEN` blank for an empty-state preview, or set it privately in your local environment. Never paste a real token into source files or commit it.
2. Backend (Python 3.11+):

   ```sh
   cd backend
   python -m venv .venv
   # Windows: .venv\\Scripts\\Activate.ps1
   # macOS/Linux: source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn app.main:app --reload --port 8000
   ```

3. Frontend (Node 20+):

   ```sh
   cd frontend
   npm install
   npm run dev
   ```

The Vite dev server proxies `/api` and `/ws` to `http://localhost:8000`. Enter `DASHBOARD_PASSWORD` in the app's access prompt. The browser keeps that password only for its current tab session. To persist local paper trades, set `DATABASE_URL=sqlite:///./tradely.db` in `.env`. The local SQLite database and hosted PostgreSQL database are separate; import/export or synchronization is not included.

If the page reports that the dashboard password is not configured, confirm that `.env` exists in the repository root, contains your `DASHBOARD_PASSWORD`, and restart the backend. The password entered in the browser must match it.

## Private zero-cost hosting outline

The project source is available in this public GitHub repository. Apply the root `render.yaml` Blueprint to create the backend from `backend/`. The Blueprint prompts you to set `DASHBOARD_PASSWORD` in Render. Keep credentials out of this public repository.

### Render backend

- Apply the root `render.yaml` Blueprint to create the **Web Service** from `backend/`. The Blueprint prompts you for `DASHBOARD_PASSWORD`. When ready, add `UPSTOX_ACCESS_TOKEN` in Render Environment. After creating the Cloudflare Pages site, set `CORS_ORIGINS` to its exact origin. Do not place credentials in build arguments, frontend variables, logs, or Git.
- Create a free managed PostgreSQL database (recommended: Neon), choose the Singapore region for proximity to the Render service, copy its pooled PostgreSQL connection URL, and set it as `DATABASE_URL` in Render Environment. Keep it private and never put it in Git or chat. The API creates the paper-trading table automatically when it starts. Local SQLite is refused in production unless it is on an attached persistent disk; Render Free's filesystem is ephemeral. Do not put a local database file in Git.
- Neon Free currently includes 1 GB PostgreSQL storage and 100 compute-hours per project each month; its compute suspends after 5 minutes idle and wakes when the API reconnects. Free projects include one manual snapshot and a short restore window, not scheduled backups. Check Neon's plan page before relying on current quotas. Render Free also sleeps after 15 minutes idle, so the first request can take longer while both services wake.
- The dashboard currently uses one shared password and one shared paper-trading ledger. Anyone who can sign in to the dashboard can see and modify the same trades; per-user accounts/isolated portfolios are a later change.
- Free instances sleep after 15 minutes without inbound HTTP/WebSocket traffic, can take about a minute to wake, and have an ephemeral filesystem. This app doesn't rely on local persistence. It is unsuitable for uninterrupted intraday monitoring on the free tier.
- For stronger private access, put the Pages hostname behind Cloudflare Access and restrict it to your identity. The backend's password gate remains enabled as a second app-level check.

### Cloudflare Pages frontend

- Create a Pages project from this repository; root directory `frontend`, build command `npm ci && npm run build`, output directory `dist`.
- Set `VITE_API_BASE_URL` to the Render service URL, for example `https://your-service.onrender.com`.
- Add the Pages production URL to backend `CORS_ORIGINS`, then redeploy the backend.
- Pages static assets are suitable for the free tier; serverless Functions have separate request quotas. This frontend uses a static build and calls the Render API directly.

The repository is public, but dashboard API routes are password-protected. Configure Cloudflare Access for the Pages site as an additional private access layer before sharing its URL. Free-tier terms and quotas can change; verify provider dashboards before relying on them.

## API and security

- `GET /api/health` reports readiness without revealing credentials.
- `GET /api/dashboard` returns index snapshots if configured.
- `GET /api/option-chain/{symbol}?expiry=current_month` fetches the current-month option chain by default.
- `GET /api/futures` resolves current-month index futures and fetches their quotes.
- `GET /api/candles/{symbol}?timeframe=daily` returns verified daily candles for technical analysis.
- `POST /api/swing-trade/scan` runs the authenticated NSE F&O directional scan and prepares a workbook export.
- `GET/POST /api/paper-trading/strategies` lists saved strategies or saves a strategy definition.
- `GET/POST /api/paper-trading` lists saved paper trades or records a simulated entry linked by its saved strategy name.
- `PATCH /api/paper-trading/{trade_id}/close` records a manually entered simulated exit.
- `GET /api/paper-trading/performance` reports realized results overall and by strategy.
- `GET /api/swing-trade/export/{scan_id}` downloads that scan's workbook; it requires the dashboard password and expires after 30 minutes.
- `WS /ws` is authenticated by a password in the first WebSocket frame (browser WebSockets do not support custom authorization headers). Use HTTPS/WSS in deployment. The REST API uses `X-Dashboard-Password`.
- The backend redacts bearer tokens and password values from errors/logging. Do not enable request header/body logging at the proxy.

## Official API references checked (3 Nov 2026)

- [Upstox Authentication](https://upstox.com/developer/api-documentation/authentication/)
- [Upstox Market Data Feed V3](https://upstox.com/developer/api-documentation/v3/get-market-data-feed/)
- [Upstox Full Market Quotes V3](https://upstox.com/developer/api-documentation/get-full-market-quote-v3/)
- [Upstox Instrument Search](https://upstox.com/developer/api-documentation/instrument-search/)
- [Upstox Option Contracts](https://upstox.com/developer/api-documentation/get-option-contracts/)
- [Upstox Put/Call Option Chain](https://upstox.com/developer/api-documentation/get-pc-option-chain/)
- [Upstox Historical Candle Data V3](https://upstox.com/developer/api-documentation/v3/get-historical-candle-data/)
- [Render Free Services](https://render.com/docs/free)
- [Neon Free plan limits](https://neon.com/docs/introduction/plans)
- [Neon connection strings](https://neon.com/docs/connect/connect-from-any-app)
- [Neon regions](https://neon.com/docs/introduction/regions)
- [Cloudflare Pages Functions Pricing](https://developers.cloudflare.com/pages/functions/pricing/)


## Indicators and strategy context

- Indicator calculations use daily OHLC candles returned by Upstox. Missing history or insufficient bars produce empty indicator values, never synthetic data.
- Strategy Lab includes an editable multi-leg options builder for the supported indices and NSE F&O stocks, arranged with a leg editor and ready-made bullish/bearish/neutral/other templates beside the payoff analysis. Templates include single legs, verticals, ratio backspreads, condors, butterflies, straddles/strangles, and synthetic futures; custom positions can contain up to eight same-expiry legs. It displays expiry payoff, P&L scenarios, entry credit/debit, breakevens, max gain/loss, and Greeks when returned by Upstox. Saved templates are shared with the Paper Trading strategy library, and a builder position can be recorded with all entry legs then closed by entering each exit premium. Target-date/time-decay pricing, multi-expiry calendar strategies, probability of profit, and margin are not modeled because the necessary inputs are not available; the interface leaves those values unavailable rather than estimating them. Enter contract lot size and fees yourself.
- The dashboard does not claim a spread win rate or predictive probability. A credible rate requires historical option-chain prices, conservative fills, costs, and out-of-sample validation. The displayed swing context and spread are research aids, not orders or a guarantee of results.
