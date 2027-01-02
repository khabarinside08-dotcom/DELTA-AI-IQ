"use strict";
const assert = require("node:assert/strict");
const q = require("../quant-shadow-formulas");

const trend = q.kaufmanEfficiencyRatio([1,2,3,4,5,6], 5);
assert.equal(trend.valid, true);
assert.equal(trend.value, 1);
assert.equal(trend.regime, "DIRECTIONAL");
const chop = q.kaufmanEfficiencyRatio([1,2,1,2,1,2], 5);
assert.equal(chop.valid, true);
assert.equal(chop.regime, "CHOPPY");
assert.equal(q.kaufmanEfficiencyRatio([1,2], 10).valid, false);

assert.equal(q.priceOiDivergence(110,100,120,100).pattern, "LONG_BUILDUP");
assert.equal(q.priceOiDivergence(90,100,120,100).pattern, "SHORT_BUILDUP");
assert.equal(q.priceOiDivergence(110,100,80,100).pattern, "SHORT_COVERING");
assert.equal(q.priceOiDivergence(90,100,80,100).pattern, "LONG_UNWINDING");
assert.equal(q.priceOiDivergence(0,100,80,100).valid, false);

assert.equal(q.normalizedAtr(2,100).natrPct, 2);
assert.equal(q.normalizedAtr(2,0).valid, false);
assert.equal(q.expectedValue(0.6,10,8,1).expectedValue, 1.8);
assert.equal(q.expectedValue(1.2,10,8,1).valid, false);

const early = q.estimateHistoricalExpectedValue([10,-5,10], 30);
assert.equal(early.ready, false);
assert.equal(early.reason, "INSUFFICIENT_PRIOR_CLOSED_TRADES");
const ev = q.estimateHistoricalExpectedValue(Array(20).fill(10).concat(Array(10).fill(-5)), 30);
assert.equal(ev.ready, true);
assert.equal(ev.sampleSize, 30);
assert.equal(ev.expectedValue, 5);
assert.equal(ev.source, "PRIOR_CLOSED_TRADES_NET_OF_COSTS");
console.log("Quant shadow formula tests passed.");
