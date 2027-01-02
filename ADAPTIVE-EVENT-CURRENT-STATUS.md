# Adaptive Event Engine — Current Integration Status

This document supersedes the earlier fixed-timeframe roadmap only for the experimental branch. It does not change the production engine or main-branch roadmap.

## Current status
- Experimental scorer and feature builder are isolated under scripts/.
- Public WebSocket adapter and read-only live capture runner are on the feature branch.
- All outputs are shadow-only; no authenticated channels or order endpoints are used.
- CI unit tests use deterministic synthetic fixtures; passing CI is not a trading-accuracy result.

## Delta public data contracts
- Public production WebSocket endpoint: wss://public-socket.india.delta.exchange
- Channels: trades, ob_l2, ticker, funding_rate.
- Exchange timestamps in these compact feed examples are microseconds; normalize to milliseconds only after checking the field.
- Trade aggressor side must be derived from buyer_role per the documented compact trades message.
- Ticker OI is the first element of the oi array in the documented compact ticker response.
- Funding-rate values are converted from the documented decimal fraction to basis points.
- Funding can be slow-changing; its freshness policy is separate from the high-frequency feeds.
- A successful subscription acknowledgement must be inspected for per-channel errors. A connected socket alone is not proof that all channels are subscribed.

## Known limitations before strategy evaluation
1. The live capture workflow only gathers a bounded snapshot (default 90 seconds, adjustable to 300); it is a connectivity/schema smoke test, not enough data to claim predictive edge.
2. The current L2 module uses the best level from the L2 snapshot as a spread/liquidity check; it does not maintain a full depth book.
3. Event-count windows have variable elapsed durations across symbols. Capture and report event coverage and elapsed spans before comparing scores.
4. Funding is contextual and must not independently determine direction. Validate the feature's sign and magnitude against REST ticker/funding data.
5. Open-interest comparisons must use samples from the same symbol and known timestamp interval.
6. Build a persistent historical event archive before replay testing; short live captures cannot replace this.
7. Evaluate walk-forward/out-of-sample net expectancy with actual fee tier, spread, slippage, funding payments, and contract multipliers.
8. Keep executionAllowed=false. Do not connect this branch to the live UI or order execution.

## Decision gate
Only after real feed coverage is verified, data schemas and units are audited, event replay is implemented, and out-of-sample metrics beat the baseline should the team consider a separate activation proposal.
