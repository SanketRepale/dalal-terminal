# How the Stocks page works

This is the original app's reference for the Stocks page, its alerts and the Edge report.

## Where the stock list comes from

**Upstox (or Zerodha) alone is enough for the full list.** The stock list comes from the first of these that works:

1. **Tredye's live order-flow list**, when available.
2. **The connected broker's F&O list:** every stock Upstox (or Zerodha) has live futures for, about 218. Names and sectors come from `src/market/fno-sectors.json`. Prices, VWAP, buy %, CVD, POC, book imbalance and futures OI all come from the broker's quotes and live tape. This is also used instead of a Tredye list saved on an earlier day (`data/last-live-snapshot.json`).
3. **That saved Tredye copy**, if no broker is connected (the page notes its date).
4. **The built-in NSE Sample Replay** (10 stocks: `RELIANCE`, `ICICIBANK`, `BHARTIARTL`, `TATAMOTORS`, `INFY`, `TCS`, etc.). The header then reads **SAMPLE**, never LIVE, and hovering over it says why.

`/api/state` reports which one is in use (`universeSource`: `TREDYE`, `BROKER`, `TREDYE_SNAPSHOT` or `SAMPLE`) and why (`universeNote`).

## Ranking Modes, Flow Scoring & Order Blocks

For full formulas and examples, see [docs/ORDER_FLOW_RANKING.md](ORDER_FLOW_RANKING.md). For how order-block retests actually performed on 3 months of history (and which block traits matter), see [docs/ORDER_BLOCK_BACKTEST.md](ORDER_BLOCK_BACKTEST.md).

1. **5-Signal Confluence Check (`src/engine/flow.js`):**
   - `LTP > VWAP`
   - `LTP > POC` (Point of Control)
   - `Buy% > 50%`
   - `CVD > 0` (Cumulative Volume Delta)
   - `Book Imbalance > 0` (live Upstox `tbq`/`tsq` or `depth` levels)
2. **Strength Score (`0–100`):**
   Weights confluence agreement (`40%`), buy/sell dominance (`20%`), P90-normalized rupee CVD (`15%`), order-book imbalance (`10%`), and VWAP extension (`15%`).
3. **Setup Score (`0–100`):**
   Combines **60% Flow Strength**, **20% Price Momentum** (`|chgPct|` up to 5%), and **20% Aligned Order Block Proximity** (`IN_ZONE` = 20, `RETESTED_HELD <= 0.5%` = 17, `UNTESTED <= 0.5%` = 15, `<= 1.5%` = 10, active = 5), scaled by the block's **quality** (below).
4. **Terminal Sort Modes (`/app/orderblock`):**
   - **`Max Gains (Bulls & Bears)`** *(default)* — Pure `|chgPct|` descending (ties broken by `strengthScore` and directional flow).
   - **`Setup Score (Flow + OB)`** — Ranks by `setupScore` (`0–100`).
   - **`Strongest Flow`** — Ranks by `agree` count (`5/5` first) then `strengthScore`.
   - **Live inputs:** when the Tredye feed is not from the current session, the flow inputs only it supplies — **POC**, **CVD** and **buy %** (until the live buy/sell classifier is reliable) — are rebuilt from each stock's own 1-minute Upstox tape (`src/engine/tape-flow.js`: volume-at-price POC, bar tick-rule CVD, up-volume share). VWAP, volume and book imbalance were already live, so both score-based sorts rank on today's data. The snapshot reports `meta.flowSource` (`UPSTOX_TAPE` or `TREDYE`).
   - **On the funnel:** each side's 3 picks under the active sort are named at their lane's end (`#1 TVSMOTOR +3.70%`), and the ladder bars right of NOW show the sort's own measure (|%|, setup score, or agree-then-strength), so they shrink from the top in rank order.
5. **Order Block Detection (`src/engine/orderblocks.js`):**
   - **Bullish OB (Buy Zone):** Last down candle (`close < open`) before a 1–3 candle impulse (`>= 1.8×` average candle range) breaking the prior 7-candle high.
   - **Bearish OB (Sell Zone):** Last up candle (`close > open`) before a 1–3 candle impulse (`>= 1.8×` average candle range) breaking the prior 7-candle low.
   - **Closed candles only:** the still-forming candle is ignored, so a block cannot appear and vanish within the minute. Tredye tuples and Upstox candle objects are both accepted.
6. **Actionable Block Selection** (rules from the [3-month retest backtest](ORDER_BLOCK_BACKTEST.md), `OB_RULES`):
   - **Hard filters:** only blocks within **1.5%** of price and narrower than **2.5 × ATR** are attached to a stock.
   - **Ranking:** status (`IN_ZONE` → `UNTESTED` → `RETESTED_HELD`), then **quality**, then distance. Impulse size (`str`) no longer earns priority.
   - **Quality (0–100):** −10 thin (< 0.5 ATR) or wide (≥ 1.5 ATR) zone · −10 aging (30+ bars) / −25 stale (60+ bars) · −20 `str ≥ 5` / −35 `str ≥ 8` · −15 against session VWAP · −15 after 14:30. Shown as `quality` / `qualityNotes` on each block.
   - **Reference stop:** 0.5 × ATR beyond the zone's far edge.
   - **Alerts:** `IN_ZONE` / `APPROACHING_OB` alerts after 14:30 or against VWAP fire one priority lower with a caution note.
   - **Flow snapshots:** every live in-session poll stores each stock's flow state (`flow_snapshots`, 60-day retention, ~9 KB per poll) so flow + order-block setups can be backtested next.

---

## Reading the Order Block Tiles

Each tile in the funnel (top 20 contenders per side) is a **volume-at-price ladder**: one horizontal bar per price level, highest price at the top. Nothing in it is simulated.

| Element | Meaning |
| :--- | :--- |
| **Bar length** | Volume traded at that price today, from the stock's real 5-minute candles (each candle's volume spread evenly across its high–low range). Measured against the stock's own average level, so the scale is the **same on every tile**: full width = 4× an average level. |
| **🟩 Green** | **Aggressive buy** volume — trades that lifted the offer (paid the ask). |
| **🟥 Red** | **Aggressive sell** volume — trades that hit the bid. |
| **⬜ Grey** | Volume whose side is **unknown**: it traded before the live feed started, or it could not be classified. |
| **White bar + `POC`** | Point of Control — the day's busiest price. |
| **Brighter bars + left-edge bracket** | Value area — the band holding 70% of the day's volume. |
| **End tick on a bar** | That level is above 4× average and is capped at full width. |
| **Empty rows** | Prices the stock did not trade today. |
| **Green / red box** | The Order Block zone. **Blue dotted line** = VWAP. **White chip** = LTP. |
| **`NO VOLUME DATA`** | No candles were available for that stock. |

**How to read it:** at a bullish Order Block, mostly **green** rows mean buyers defended the zone; mostly **red** means sellers were hitting it; mostly **grey** means there is not enough classified volume to judge. Hover a tile to see when the split started and what share of the day's volume is classified.

**Hover a ladder row** for its exact numbers: price band, POC / value area / OB tags, volume and × average, aggressive buy / sell, buy %, Δ, and how much of the row's volume has a known side.

### Funnel lanes and the hover card

- **Every lane is the stock's real session path.** One 1-minute tape per stock is built from live Upstox ticks and backfilled from Upstox's 1-minute intraday candles once a day (`src/engine/live-path.js`, saved in `data/live-candles/` so restarts do not re-fetch). Lanes and order blocks use 3-minute candles from it, charts and tiles 5-minute candles — so a lane and its chart are the same data. A lane is modelled only when a stock has no candles from 09:15 yet, and the hover card then says `Path: modelled`.
- **Time (horizontal):** 09:15 → now across the full width while the market is open (the session stretches to fit as the day goes on); the whole session after the close.
- **Height (vertical): % change, each side filling its own space.** The zero line sits at the bullish / bearish split by count (e.g. 123 : 95 gives the bulls 123/218 of the height). The day's highest % touches the top edge and the lowest % the bottom edge; each side is linear, so a lane keeps the shape of its own chart. The two sides have their own px-per-% — read % across sides from the axis labels. After NOW, a short curve hands each lane to its rank row in the ladder.
- **10%+ movers** are highlighted along their real path and labelled with their % at NOW (labels stack when several end close together):
  - **Down 10% or more — amber "event":** `EVENT RISK · NO TRADE`, left out of the picks; each one (up to 3) gets its own event card.
  - **Up 10% or more — cyan "surge":** still an ordinary bullish pick, with a cyan tile outline, a `▲ +10% SURGE` tag on its card and a line in the hover card.
- **Breadth line (white):** (advancers − decliners) ÷ stocks at every 3-minute step from the real paths, around the zero line — above it when more names are up — and named at NOW (`breadth 123↑ 95↓`).
- **Crowd walls (blue):** the day's busiest % levels — where the most stock-minutes were spent, outside the ±0.15% crowd at zero, visited by at least 5 different stocks (or 3%), up to 2 a side. A wall starts when that level first held 40% of its peak crowd and ends with a white dot if the crowd later left; it is labelled with its %. A side with no such level draws none.
- **OI build-up mix:** under the breadth label, a bar splitting the stocks with futures into long build-up · short covering · short build-up · long unwinding (hover it for the counts) — whether the move is new positions or old ones exiting.
- The same live candles feed order-block detection, ATR and outcome tracking.
- **Hover card honesty:** rupee flow and flow signals come from the Tredye feed; when that feed is not from today (and the tape could not stand in) they are greyed with its last-update date. Order-block levels and the full-day chart appear only for the top 20 per side, whose candles are real.

### Live open interest (stock futures)

OI change and the build-up label on every tile, ticket and hover card come from each stock's own futures on Upstox, not the Tredye feed:

- **Contracts:** the near + next-month future of each stock (from the Upstox instrument list), subscribed on the same WebSocket as the stocks. Summing both keeps the change honest in the rollover week, when positions move from one contract to the next.
- **Change:** current OI vs the previous session's official close (Upstox daily candles, which match NSE's bhavcopy). Fetched once per session — one request per contract, ~4 a second, after the tape backfill — and saved in `data/futures-oi/<session>.json`.
- **While trading:** current = live OI from the feed. **After the close:** current = the session's official close OI as soon as Upstox publishes it (re-checked hourly until then). The exchange's live OI drifts from the official figure during the day — SWIGGY's December future on 11 Dec 2026 ended at 126,987,150 live vs 100,754,600 official — so the official figure wins once it exists. The hover card says which one it shows (`live` / `NSE close`).
- **Build-up:** price up + OI up → long build-up · price down + OI up → short build-up · price up + OI down → short covering · price down + OI down → long unwinding.
- Stocks without futures (e.g. IREDA, IEX) show no OI; their label is inferred from price + CVD and greyed as such.

### Stale feed warnings

A dead feed sends nothing, so the page used to keep showing `WS LIVE` and the last prices as if they were current. Now, while NSE is open:

- **Header:** no new market data for 30 s on the WebSocket (150 s when polling) turns the clock amber: `STALLED 42s 13:31:25`. It clears on the next tick.
- **Tiles:** a stock with no trade for 2 minutes gets a `NO TRADE 3m` tab on its tile's top edge (desktop and phone), and its hover card says `no trade for 3m · price is the last trade`. The age comes from the exchange's last-trade time on each tick (`src/engine/feed-health.js`), counted from 09:15 at the earliest, so the previous close never reads as a gap at the open.
- **Why 2 minutes:** on the 1-minute tape (11 and 14 Dec 2026), only 3–4 of 218 stocks a day ever went 2 minutes without a trade (SHREECEM's longest gap: 7 minutes), so the badge marks something unusual, not the market's normal pauses.
- **Silent-socket watchdog** (`src/upstox/client.js`, rule in `src/engine/feed-health.js`): a WebSocket can stay open while the feed behind it dies — on 14 Dec 2026 the stocks ticking per minute fell from 218 to 1 between 14:10 and 14:14 with no close or error, so the reconnect-on-close never fired and prices updated only from the once-a-minute REST poll. Every 10 s in market hours, if fewer than 10% of the subscribed stocks (and fewer than 5) ticked in the last minute, the socket is dropped and reconnected. Each reconnect gets a grace period before it is judged again — 45 s, doubling with every reconnect that brings nothing back (90 s, 180 s, then every 5 min) — so a real exchange halt is not hammered. `/api/upstox/status` shows `wsTickAt` (last WebSocket tick; `lastTickAt` also moves on REST polls), `wsActiveStocks` and `wsSilentReconnects`, plus `wsError` and `wsErrorSince`: why the feed is down and since when, kept until the socket opens again (unlike `lastError`, which the next successful REST call clears).
- **One live-feed connection, and patience when refused** (`src/upstox/client.js`): Upstox allows 2 live-feed connections per user (5 with Upstox Plus), counted across every app, script and device on the account, and refuses any more with HTTP 403. The client opens one connection at a time — the retry timer, the watchdog and the poll can all ask for the feed, but they share a single attempt, and a socket being replaced is always closed first so it never keeps a slot. A dropped connection is retried within seconds; a refused handshake waits 1, 2, 5 and 10 minutes, then every 15, instead of knocking every 30 s. Saving a new token in Settings skips the wait. `/api/upstox/status` reports `wsRefusals` and `wsRetryAt`, and the Settings page shows when the next try is due. A 403 that persists with this app's feed stopped means the slots are taken elsewhere (another app or device on the same Upstox account) or held on Upstox's side; per Upstox's developer forum, the Analytics Token needs no separate feed permission.

### Order-block rules over time (`/edge`)

One small chart per rule the live ranking applies (`OB_RULES`: zone width, the 2.5 ATR hard filter, staleness, impulse strength, VWAP side, time of day), from the same backtest as `npm run backtest:ob` (`src/engine/rule-trend.js`):

- **Trades:** the live setup only — limit at the zone edge, stop 0.5 × ATR beyond it, first retest, target 1.5R.
- **Lines:** weekly win % (target before stop) of trades that **met** the rule (blue, solid) vs trades that **broke** it (orange, dashed). Hollow points: under 30 trades that week. Shaded: the last 4 weeks. Hover or focus a chart for each week's win %, net R and trade count; the table view lists every number.
- **Verdict** (met − broken net R over the last 4 weeks, after a 0.05% cost, in standard errors): `holding` (≥ 2 SE ahead), `weakening` (it was ahead over the window, now 1–2 SE behind), `fading` (≥ 2 SE behind: the rule has stopped working), `no edge`, `unclear` (within noise).
- **Refresh:** after each session closes (once Upstox has its candles, ~15:50 IST), the server re-runs the backtest in a child process, fetching only the missing days into `data/backtest-cache/`. Upstox's historical endpoint never includes the current day, so the day just closed comes from its intraday endpoint. A cache counts only the days it holds full bars for.
- **Failures:** each Upstox request gives up after 30 s and is retried (up to 4 tries). A symbol that still fails falls back to its cached days. If more than 10% of symbols fail, nothing is written and the server retries 2 h later. The server log gives the reason: a timeout, or the exit code with the run's last error line.

**Buy / sell split limits** (`src/engine/aggressor.js`):
- It needs the live Upstox WebSocket feed and covers only the time **since the feed connected** — start at 11:00 and 09:15–11:00 stays grey.
- It is held in memory, so **restarting the server mid-session clears it**.
- The feed is a snapshot stream, not every print: volume between two snapshots is booked to one side at the snapshot's LTP. It is a sound estimate of who was aggressive, not an exchange-grade footprint.

---

## Background Alert Types

> **Market hours only:** with live data, alerts are evaluated only while NSE is open (09:15–15:30 IST on trading days, holidays from `src/market/hours.js`). Outside hours it polls only with `POLL_ALWAYS=true` in `.env` (default: market hours only, plus once at startup); even then no alerts fire and no confirmation streaks build on stale pre-open, after-close or weekend data. `npm run demo` is exempt so the demo works at any hour. The Edge Report likewise scores only alerts raised in session.

- **🎯 `IN_ZONE`:** Strong flow (`>= minAgree`) while price trades inside an aligned Order Block.
- **⚡ `APPROACHING_OB`:** Strong flow (`>= minAgree`) within `obProximityPct` (`0.5%` default) of an active aligned Order Block.
- **🟢/🔴 `NEW_STRONG_FLOW`:** Sustained Top-N flow across `confirmPolls` consecutive polls.
- **⚠️ `FLOW_FLIP`:** Previously alerted symbol flips to strong opposing flow.
- **⏰ `REMINDER_DUE`:** Re-evaluates scheduled reminder timers (`STILL HOLDS ✅`, `NOW IN OB ZONE 🎯`, or `FLIPPED ❌`).
