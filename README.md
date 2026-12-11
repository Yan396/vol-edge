# Volatility Edge Dashboard

Local full-stack web app for options vol edge analysis (IV vs GARCH forecast RV) with a Variance Risk Premium-style framing: dynamic VIX baseline, Kelly-style sizing, skew and earnings flags.

## Prerequisites

- Python **3.10+** (3.11 recommended; use `py -m` on Windows if `python` is not on `PATH`)
- Node.js **18+** and npm

## Backend setup

From the `vol-edge-dashboard` folder:

```powershell
pip install -r backend/requirements.txt
```

Or:

```powershell
py -m pip install -r backend/requirements.txt
```

Start the API (port **8000**):

```powershell
py -m uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```

On Unix/macOS where `python` resolves correctly:

```bash
uvicorn backend.main:app --reload --host 127.0.0.1 --port 8000
```

Data files (created automatically if missing):

- `backend/data/watchlist.json` — ticker list
- `backend/data/cache.json` — last full scan
- `backend/data/settings.json` — UI / scanner thresholds / Feishu webhook / IBKR host
- `backend/data/scan_history.json` — rolling history for net-edge chart (last 50 scans)

### IBKR mode

1. Run IB Gateway or TWS with API enabled (default live port **7496**, paper **7497**).
2. In the app **Settings** drawer, enable **IBKR mode** and set host/port to match.
3. If the gateway is down, the scanner falls back to **yfinance** IV; the UI marks yfinance-sourced rows with a small **[yf]** hint where applicable.

## Frontend setup

```powershell
cd frontend
npm install
npm run dev
```

Vite serves on **http://localhost:5173** and proxies `/api` to **http://127.0.0.1:8000**.

## Quick API checks

```powershell
Invoke-WebRequest http://127.0.0.1:8000/api/watchlist -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:8000/api/scan/cached -UseBasicParsing
```

## Metrics glossary

| Metric | Meaning |
|--------|--------|
| **ATM IV** | Market implied volatility at-the-money (annualized %), from options chain (IBKR or yfinance). |
| **GARCH RV** | Model forecast of realized volatility (GJR-GARCH where possible; annualized %). |
| **IV − RV** | Raw spread between implied and model RV. |
| **Net edge** | `(IV − RV) − VIX baseline`. Positive values tilt toward **sell vol** (per configured threshold); negative toward **buy vol**. |
| **Half Kelly** | Half-Kelly style suggested risk scale as % of portfolio (simplified proxy). |
| **OU multiplier** | Mean-reversion dampener: trims size when the IV−RV spread looks extreme vs a simple z-score grid. |
| **25Δ skew** | Proxy using OTM put vs call IV — put-heavy vs call-heavy flow bias. |
| **Persistence (α+β)** | GARCH sum; higher values mean shocks decay more slowly (use as a rough “memory” read, not a trade signal alone). |

## Missing market data

An options chain can load without usable near-ATM quotes. The scanner ignores placeholder IV and requires positive, uncrossed quotes on both legs. It checks nearby strikes (within 5% of spot), up to three nearby expirations, and retries Yahoo once. Local IBKR mode can use its connected gateway during market hours; cloud scans do not have that gateway. Without a valid IV or GARCH forecast, the row shows `NO_DATA` with no net edge. Without enough history, IVP and the affordability grade are unavailable; incomplete rows never get a Grade A alert. IVP compares current IV against historical realized volatility, not against a paid history of option IV.

## Charts note

Historical ATM IV time series is not freely available per ticker in this stack. The detail chart shows **current ATM IV level** as a flat series across dates alongside **GARCH conditional volatility** path from a single fit — useful for shape, not for true historical IV carry.

## License

Use at your own risk. Not financial advice.

## Deploy to Railway (Backend)

1. Push code to GitHub.
2. Go to [railway.app](https://railway.app) -> New Project -> Deploy from GitHub.
3. Select your repo, set root directory to `backend`.
4. Add environment variable: `FRONTEND_URL=https://your-vercel-url.vercel.app`.
5. Railway auto-detects Python and deploys automatically.
6. Copy your Railway URL (for example `https://vol-edge.railway.app`).

## Deploy to Vercel (Frontend)

1. Go to [vercel.com](https://vercel.com) -> New Project -> Import GitHub repo.
2. Set root directory to `frontend`.
3. Add environment variable:
   `VITE_API_URL=https://vol-edge.railway.app` (your Railway URL).
4. Deploy and get your URL (for example `https://vol-edge.vercel.app`).

## Access from any device

Open your deployed frontend URL (for example `https://vol-edge.vercel.app`) on phone, iPad, or any browser.

## IBKR Mode (home computer only)

- Run locally: `uvicorn backend.main:app --reload`
- Toggle IBKR on in Settings (only works on local network)
- Cloud version always uses yfinance mode

## Deploy to GitHub Pages and Netlify with GitHub Actions

Live site: `https://yan396.github.io/vol-edge/`

Netlify mirror: `https://vol-edge-dashboard-yuehan.netlify.app/`

- GitHub Pages hosts the Vite frontend from `frontend/dist`.
- GitHub Actions runs the Python scanner on a weekday cron.
- Netlify Blobs stores the shared cloud watchlist behind the `/api/vol-edge-config` function.
- The intraday scheduler probes every five minutes in `America/New_York` time, starting just after the 09:30 open. Scans run when the current session's snapshot is at least 12 minutes old (normally about every 15 minutes), independently of notification settings. A queued run checks the actual clock again; DST, pre-open snapshots, duplicates and invalid timestamps are handled. The regular end-of-day scan remains at 21:30 UTC.
- GitHub scheduled events can be delayed or dropped by the provider. This is a target cadence, not a precise timer or live market feed. The page polls for new snapshots every minute by default and on return/focus/reconnection. During an open session, missing/current-session-invalid or >30-minute-old data is hidden instead of continuing to show old BUY/SELL signals. Closed-session data is explicitly labeled historical.
- A separate UTC-scheduled watchdog requests a recovery scan only when the current-session snapshot is at least 17 minutes old and no scan build is queued/running. It uses a short-lived, repository-scoped Actions token; no credentials are exposed to the browser. Both schedules depend on GitHub availability, so this fallback does not provide a hard delivery-time guarantee.
- Desktop browsers use the same full set of table columns. Narrow desktop windows scroll horizontally rather than silently hiding GARCH RV, position size, earnings or expiry at screen-width breakpoints. Mobile keeps the card view.
- `build-info.json` records the non-secret deployed commit and layout version for comparing Windows localhost with the hosted site.
- The scanner writes `frontend/public/data/*.json` before the frontend build.
- The Pages site reads `/vol-edge/data/cache.json` in static mode.
- When Netlify credentials are configured, the same workflow rebuilds for the root path and updates the Netlify mirror from the same scan.
- Scanning/Netlify and GitHub Pages publication have separate concurrency groups. A pending Pages environment approval must not stall fresh Netlify data; Pages environment protection remains in place.
- A configured cloud-watchlist endpoint must return valid JSON and a nonempty watchlist. Scans fail closed on an endpoint outage instead of silently dropping user-added tickers.
- Every Netlify deployment must include `frontend/netlify/functions` as well as `frontend/dist`. Static-only ZIP/drop uploads remove the configuration function and make its URL fall through to the SPA homepage. After publishing, run `node scripts/verify_netlify.mjs` against the matching build to verify both the function and the scan snapshot.
- Cloud scans reuse published scan/momentum history before adding a new result. Scan timestamps describe execution time, not a guarantee of live quotes while markets are closed.
- Feishu IV Grade A pushes are sent from GitHub Actions when `VOL_EDGE_FEISHU_WEBHOOK` is configured.
- Watchlist changes made in the website are shared across devices and included in the next cloud scan. Inputs are validated, the list is capped, and cloud writes are rate-limited.
- Feishu movement alerts are batched and sent only for signal flips, net-edge moves of at least 5 percentage points, price moves of at least 3%, or a new IV$ Grade A setup.

Required GitHub repository secrets:

- `VOL_EDGE_FEISHU_WEBHOOK` (optional, for Feishu pushes)
- `NETLIFY_AUTH_TOKEN` and `NETLIFY_SITE_ID` (optional, for the Netlify mirror)

Optional GitHub repository variable:

- `VOL_EDGE_TICKERS` (fallback only; example: `GOOG,AMD,META,MSFT,NVDA,TSLA,AAPL,AMZN`)

Manual run:

```powershell
python scripts/generate_static_data.py
cd frontend
$env:VITE_STATIC_DATA="true"
$env:VITE_STATIC_DATA_BASE="/vol-edge/data"
$env:VITE_BASE_PATH="/vol-edge/"
npm run build
```
