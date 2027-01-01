# Phase 1 — Data & Indicator Audit

Date: 2027-01-01

## Exchange API capability verified from Delta documentation
- The India REST endpoint is `GET /v2/history/candles`.
- Documented resolutions include `15m`, `1h`, and `4h`.
- Candle requests require `resolution`, `symbol`, `start`, and `end`; the documented maximum is 2,000 candles per response.
- Historical candles support regular price, funding, mark-price, and open-interest series using symbol prefixes such as `FUNDING:`, `MARK:`, and `OI:`.
- Documentation proves the API supports these intervals; it does **not** prove that every listed contract has complete, fresh history at runtime. That still needs live per-symbol validation.

## Current repository findings

### 1. Multi-timeframe module
- `multi-timeframe.js` requests 200 candles for 1h and 4h and requires at least 100 closed candles.
- It uses EMA20/50/100 plus the last candle direction only.
- It does not validate candle gaps, duplicate timestamps, OHLC consistency, or freshness beyond the closed-candle filter.
- It is not currently loaded by `signals.html`; therefore the scanner is not actually using 1h/4h confirmation today.
- The code currently has no runtime evidence proving 1h/4h availability for the Top 25 universe.

### 2. OI / funding module — important correctness issue
- `oi-funding.js` compares the current ticker OI (when available) with the penultimate historical OI candle. These values are not guaranteed to represent matching timestamps.
- Its price change uses the last two returned hourly candles without removing an unfinished current hourly candle.
- It accepts funding from ticker or history but does not expose which source won or validate the units.
- It maps price/OI/funding into categorical labels; these labels should not be treated as proof of actual long/short trader positioning.
- Do not use its current categorical confirmation as a strict final trade gate until the timestamp alignment and funding units are validated.

### 3. Current 15m indicator engine
- It correctly filters to fully closed 15m candles and requires at least 100.
- Existing score uses EMA20/50/100, RSI, MACD histogram, ADX, last-candle direction, and relative volume.
- EMA stack, RSI, MACD and candle direction can be correlated; adding all indicators as independent points risks double-counting the same price movement.
- EMA200, DI+/DI-, Supertrend, Ichimoku, VWAP, OBV, CMF, market structure, and volatility regime are not implemented in the current engine.
- Current ADX is a simplified average of recent DX values, not a full Wilder-smoothed ADX series. Validate/replace before relying on its threshold.

## Phase 1 status
- [x] Confirmed documented 1h and 4h REST resolutions.
- [x] Inspected current 15m, OI/funding, and 1h/4h source modules.
- [ ] Run live per-symbol API checks for BTCUSD and a sample of current Top 25 contracts.
- [ ] Confirm candle counts, timestamp freshness, gaps, and OHLC validity for 15m/1h/4h.
- [ ] Confirm OI/funding response shape, source precedence, timestamp alignment, and funding units.
- [ ] Build deterministic indicator tests and a chronological backtest dataset.

## Next implementation rule
Do not activate the proposed weighted hybrid score yet. First correct and test the data layer. Keep the existing live decision path unchanged until the new engine has shadow-tested and passed out-of-sample evaluation.
