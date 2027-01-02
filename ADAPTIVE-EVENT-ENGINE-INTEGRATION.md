# Adaptive Event-Driven Engine — Integration Contract

## Status
Experimental shadow-only implementation. This does not replace `signal-engine.js`, `hybrid-decision.js`, or any production/live signal path. No orders can be submitted by these modules.

## Timeframe policy
The proposed engine has no fixed 15m, 30m, 1h, or 4h candle dependency. It derives rolling features from timestamped events and event-count windows. Wall-clock timestamps remain mandatory for ordering, freshness checks, replay, and audit.

## Modules
- `scripts/adaptive-event-features.js`: maps normalized trade, order-book, ticker/OI, and funding events to six directional features.
- `scripts/adaptive-market-intelligence.js`: scores those features with explicit weights and fail-closed data/risk checks.
- `scripts/tests/*adaptive*`: deterministic synthetic unit tests only; these are not evidence of predictive accuracy.

## Canonical adapter input
The upstream Delta WebSocket adapter must normalize messages to:
- trades: `{ timestampMs, price, size }`
- books: `{ timestampMs, bidPrice, askPrice, bidSize, askSize }`
- ticker/OI: `{ timestampMs, price, openInterest }`
- funding: `{ timestampMs, rateBps }`

Do not assume the exchange wire schema matches this contract. Validate message fields, timestamps, units, product symbol, and sequence/update semantics in the adapter. In particular, funding must not be used until its unit conversion has been verified against official Delta API documentation and live payloads. Until then, pass no funding feature and let the scorer return WAIT.

## Required production-grade work before any activation
1. Implement a reconnecting Delta public WebSocket adapter for trades, L2 order book, ticker/OI and verified funding channels; validate actual channel names, payload schemas and rate limits against current official docs.
2. Add sequence-gap detection, book snapshot/delta recovery, deduplication, out-of-order handling, exchange timestamp checks, symbol isolation, and stale-data rejection.
3. Derive OI change from comparable timestamped samples; do not compare unrelated polling intervals.
4. Correct the current event feature prototype before use: book imbalance is a depth imbalance proxy, not traded-volume imbalance; funding is contrarian context, not a standalone side signal; event-count windows vary in elapsed time and must be calibrated by event coverage and volatility.
5. Build a historical event replay dataset from real, timestamped exchange events. Candle history alone cannot validate a truly timeframe-independent event engine.
6. Run chronological walk-forward and out-of-sample replay, with realistic taker/maker fees, spread, latency, slippage, funding payments, tick/lot sizes, and no look-ahead.
7. Compare against the existing baseline using trade count, coverage, WAIT reasons, net expectancy, profit factor, drawdown and regime stability.
8. Shadow-run live without orders. Only consider promotion after independently reviewed evidence shows robust out-of-sample improvement.

## Safety
- `executionAllowed` remains false.
- Missing, stale, malformed or unverified inputs must produce WAIT.
- The current tests use synthetic fixtures and only prove basic software behavior.
- Do not describe this engine as accurate, profitable, live-ready, or validated until the replay and shadow gates above pass.
