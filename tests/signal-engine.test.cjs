const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const context = { window: {} };
vm.runInNewContext(fs.readFileSync("signal-engine.js", "utf8"), context);
const engine = context.window.DeltaSignalEngine;
assert.ok(engine && typeof engine.calculate === "function", "signal engine exposes calculate");
assert.throws(() => engine.calculate([], "TEST"), /Insufficient candle history/, "rejects insufficient history");
const candles = [];
let close = 100;
for (let i = 0; i < 360; i++) {
  const drift = i < 250 ? 0.12 : (i % 7 === 0 ? -0.04 : 0.10);
  const open = close;
  close += drift;
  candles.push({
    time: 1700000000 + i * 900,
    open,
    high: Math.max(open, close) + 0.08,
    low: Math.min(open, close) - 0.08,
    close,
    volume: 1000 + i * 2
  });
}
const first = engine.calculate(candles.slice(0, 300), "TEST");
assert.ok(["LONG", "SHORT", "WAIT"].includes(first.side), "returns an allowed direction");
assert.ok(Number.isFinite(first.score), "score is finite");
assert.ok(first.score >= 0 && first.score <= 100, "score is normalized to 100 points");
assert.equal(first.bullishPercent + first.bearishPercent, 100, "bullish and bearish percentages total 100");
assert.ok(first.bullishPercent >= 0 && first.bullishPercent <= 100, "bullish percentage is bounded");
assert.ok(first.bearishPercent >= 0 && first.bearishPercent <= 100, "bearish percentage is bounded");
assert.ok(Number.isFinite(first.indicators.atr14) && first.indicators.atr14 > 0, "ATR is positive");
assert.ok(Number.isFinite(first.indicators.adx14), "ADX is finite");
assert.ok(Number.isFinite(first.indicators.macd.histogram), "MACD histogram is finite");
assert.ok(Number.isFinite(first.indicators.ema200), "EMA 200 is finite");
assert.ok(Number.isFinite(first.indicators.vwap24h), "24h VWAP is finite");
assert.ok(["BULLISH", "BEARISH"].includes(first.indicators.supertrend.trend), "Supertrend direction is valid");
assert.ok(Number.isFinite(first.indicators.supertrend.value), "Supertrend band is finite");
const repeat = engine.calculate(candles.slice(0, 300), "TEST");
assert.equal(first.side, repeat.side, "same closed-candle input gives deterministic side");
assert.equal(first.score, repeat.score, "same input gives deterministic score");
const bullishContext = engine.applyContext(
  {side:"LONG", score:80, stopLoss:99, targets:[102,104,106], reasons:[]},
  {fundingRate:0.0001, oiChangePercent:2, dataStatus:{ticker:true}},
  {oneHour:{trend:"BULLISH"}, fourHour:{trend:"BULLISH"}}
);
assert.equal(bullishContext.side, "LONG", "aligned higher timeframe context confirms LONG");
const oneTimeframeContext = engine.applyContext(
  {side:"LONG", score:80, stopLoss:99, targets:[102,104,106], reasons:[]},
  {fundingRate:0.0001, oiChangePercent:2, dataStatus:{ticker:true}},
  {oneHour:{trend:"BULLISH"}, fourHour:{trend:"UNAVAILABLE"}}
);
assert.equal(oneTimeframeContext.side, "LONG", "one available confirming timeframe is sufficient when the other is unavailable");
const opposingContext = engine.applyContext(
  {side:"LONG", score:80, stopLoss:99, targets:[102,104,106], reasons:[]},
  {fundingRate:0.0001, oiChangePercent:2, dataStatus:{ticker:true}},
  {oneHour:{trend:"BEARISH"}, fourHour:{trend:"BULLISH"}}
);
assert.equal(opposingContext.side, "WAIT", "conflicting higher timeframe blocks LONG");
assert.equal(opposingContext.stopLoss, null, "blocked signal has no active stop");
const missingContext = engine.applyContext(
  {side:"SHORT", score:80, stopLoss:101, targets:[98,96,94], reasons:[]},
  null,
  {oneHour:{trend:"UNAVAILABLE"}, fourHour:{trend:"BEARISH"}}
);
assert.equal(missingContext.side, "SHORT", "one available confirming timeframe can confirm SHORT");
const noTimeframeContext = engine.applyContext(
  {side:"SHORT", score:80, stopLoss:101, targets:[98,96,94], reasons:[]},
  null,
  {oneHour:{trend:"UNAVAILABLE"}, fourHour:{trend:"UNAVAILABLE"}}
);
assert.equal(noTimeframeContext.side, "WAIT", "both unavailable higher timeframes keep the signal waiting");
const crowdedLong = engine.applyContext(
  {side:"LONG", score:80, stopLoss:99, targets:[102,104,106], reasons:[]},
  {fundingRate:0.002, oiChangePercent:2, dataStatus:{ticker:true}},
  {oneHour:{trend:"BULLISH"}, fourHour:{trend:"BULLISH"}}
);
assert.equal(crowdedLong.side, "WAIT", "extreme positive funding blocks crowded LONG");


const longPlan = engine.calculateRiskPlan(candles.slice(0, 300), "LONG", 140, 10);
assert.ok(longPlan && longPlan.stopLoss < 140, "LONG stop is below entry");
assert.ok(longPlan.targets[0] > 140 && longPlan.targets[1] > longPlan.targets[0] && longPlan.targets[2] > longPlan.targets[1], "LONG targets ascend");
assert.ok(Math.abs((140 - longPlan.stopLoss) - longPlan.risk) < 1e-9, "LONG risk matches stop distance");
assert.deepEqual(Array.from(longPlan.riskReward), [1, 2, 3], "targets use 1R, 2R, 3R");
const shortPlan = engine.calculateRiskPlan(candles.slice(0, 300), "SHORT", 140, 10);
assert.ok(shortPlan && shortPlan.stopLoss > 140, "SHORT stop is above entry");
assert.ok(shortPlan.targets[0] < 140 && shortPlan.targets[1] < shortPlan.targets[0] && shortPlan.targets[2] < shortPlan.targets[1], "SHORT targets descend");
assert.equal(engine.calculateRiskPlan(candles.slice(0, 5), "LONG", 140, 1), null, "insufficient structure returns no risk plan");
assert.equal(engine.calculateRiskPlan(candles.slice(0, 300), "LONG", 140, 0), null, "invalid ATR returns no risk plan");

const later = engine.calculate(candles.slice(0, 360), "TEST");
assert.equal(first.candleTime, candles[299].time, "signal timestamp matches last input candle");
assert.equal(later.candleTime, candles[359].time, "later calculation uses later candle only");
console.log("Signal engine tests passed.");
