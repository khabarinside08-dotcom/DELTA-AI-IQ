"use strict";
const assert = require("node:assert/strict");
const { scoreSnapshot, WEIGHTS } = require("../adaptive-market-intelligence");

const base = {
  observedAtMs: 1000000,
  dataQuality: "valid",
  price: 100,
  microstructure: { spreadBps: 5 },
  volatility: { atrFraction: 0.01 },
  risk: { minRewardRisk: 2 },
  features: {
    marketStructure: 1,
    momentum: 1,
    volumeImbalance: 1,
    openInterest: 1,
    fundingPositionBias: 1,
    volatilityLiquidity: 1
  }
};

const long = scoreSnapshot(base, { nowMs: 1001000 });
assert.equal(long.decision, "LONG");
assert.equal(long.executionAllowed, false);
assert.ok(long.risk.stop < 100 && long.risk.target > 100);

const short = scoreSnapshot({
  ...base,
  features: Object.fromEntries(Object.keys(WEIGHTS).map(k => [k, -1]))
}, { nowMs: 1001000 });
assert.equal(short.decision, "SHORT");
assert.ok(short.risk.stop > 100 && short.risk.target < 100);

assert.equal(scoreSnapshot(base, { nowMs: 1300000 }).decision, "WAIT");
assert.equal(scoreSnapshot({ ...base, dataQuality: "invalid" }, { nowMs: 1001000 }).decision, "WAIT");
assert.equal(scoreSnapshot({ ...base, microstructure: { spreadBps: 80 } }, { nowMs: 1001000 }).decision, "WAIT");
assert.equal(scoreSnapshot({ ...base, features: { ...base.features, momentum: undefined } }, { nowMs: 1001000 }).decision, "WAIT");
assert.equal(scoreSnapshot({ ...base, risk: { minRewardRisk: 0.5 } }, { nowMs: 1001000 }).decision, "WAIT");

console.log("PASS: adaptive market intelligence unit tests");
