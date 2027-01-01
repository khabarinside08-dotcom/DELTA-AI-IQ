# DELTA AI IQ — Advanced Hybrid Intelligence Roadmap

## Objective
Build a signal-only futures intelligence engine using real Delta Exchange public market data. No order execution, no fabricated or fallback market values, and no guaranteed-profit claims.

## Non-negotiable safeguards
- Preserve the current dashboard layout and navigation.
- Keep 15-minute closed candles as the entry-timing source.
- Higher-timeframe and derivatives data are context/confirmation, not substitutes for the entry trigger.
- Missing, stale, malformed, or insufficient data must be marked unavailable internally and must never be treated as bullish or bearish.
- Never force LONG/SHORT when evidence conflicts.
- Keep bullish and bearish scores independent, each on a 0–100 scale.
- Calculate SL/targets only for a valid directional signal, using volatility and nearby market structure.
- Keep the engine explainable: every score contribution and rejection reason must be inspectable.

## Proposed modules and initial weights
These weights are hypotheses for testing, not claims of predictive accuracy.

| Module | Initial weight |
|---|---:|
| Trend / regime | 20 |
| Momentum | 15 |
| Volume / money flow | 15 |
| Market structure / liquidity | 20 |
| Futures positioning (OI / funding) | 15 |
| Volatility / risk | 10 |
| Entry trigger | 5 |
| Total | 100 |

## Indicators and evidence
- Trend/regime: EMA 20/50/100/200, ADX +DI/-DI, Supertrend, Ichimoku cloud; classify trend vs range.
- Momentum: RSI, MACD histogram/slope, Stochastic RSI, ROC; avoid double-counting highly correlated oscillators.
- Volume/money flow: relative volume, VWAP, OBV, CMF; use only fields and candle volume that the exchange actually supplies.
- Structure/liquidity: confirmed swing highs/lows, BOS/CHoCH, equal highs/lows and sweep/reclaim patterns; no look-ahead or unconfirmed pivots.
- Futures: OI change aligned to a matching time window, funding rate with verified units, and price/OI divergence. Do not infer long/short positioning from funding alone.
- Risk: ATR and volatility regime, structure-aware invalidation, minimum reward/risk threshold.
- Entry: closed 15m candle confirmation after the setup; no intrabar signal repainting.

## Multi-timeframe roles
- 4H: broad regime / major directional context.
- 1H: trend and structure confirmation.
- 15m: actual entry trigger and trade levels.
- Timeframes must be independently fetched, closed-candle filtered, freshness checked, and validated for sufficient history before being enabled. If unavailable, do not silently substitute another timeframe.

## Decision policy
- Compute separate bullish and bearish evidence totals.
- A signal requires a minimum score, a minimum directional gap, valid data coverage, a non-conflicting regime, a confirmed 15m trigger, and acceptable reward/risk.
- Conflicting or incomplete evidence returns WAIT with a precise reason.
- OI/funding are supporting evidence, not a hard-coded requirement that funding must have a particular sign for every valid trade.

## Execution phases
1. **Data audit:** verify live Delta API availability, candle counts, timestamps, closure, units, OI/funding fields, and rate limits for the candidate universe.
2. **Indicator correctness:** test calculations against known sample series; fix edge cases and correlated/double-counted evidence.
3. **Backtest harness:** use chronological data, fees/slippage assumptions, no look-ahead, walk-forward splits, and out-of-sample results.
4. **Shadow engine:** calculate proposed signals beside the current engine without changing the live decision.
5. **Evaluation:** compare trade count, win rate, expectancy, profit factor, max drawdown, coverage, and performance by market regime.
6. **Controlled activation:** enable the new decision policy only after it beats the baseline out-of-sample and passes data-quality checks.

## Required validation metrics
- Number of eligible signals and rejected/WAIT reasons
- Win rate and average win/loss
- Expectancy after estimated fees and slippage
- Profit factor and maximum drawdown
- Performance by symbol and market regime
- Out-of-sample / walk-forward stability
- Data availability and stale-data rate

## Current baseline caveats to audit
- Existing technical engine scores a small set of 15m indicators and does not yet include full structure, money-flow, or volatility-regime analysis.
- Existing OI comparison can mix current ticker OI with historical hourly OI; align comparable timestamps before using its percentage change.
- Existing final signal gate requires a narrow OI/price/funding confirmation label. Replace this only after the shadow engine and backtest demonstrate a safer, better rule.
- Existing 1H/4H module requires a live API and closed-candle validation test before it can be trusted.
