"use strict";

/** Delta AI IQ — Quant Shadow Formula Pack v1.
 * Pure deterministic features for historical/shadow evaluation only.
 * No order execution and no live decision-engine changes.
 */
const finite = Number.isFinite;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

function kaufmanEfficiencyRatio(closes, period = 10) {
  if (!Array.isArray(closes) || !Number.isInteger(period) || period < 2 ||
      closes.length < period + 1 || !closes.every(finite)) {
    return { valid: false, value: null, regime: "UNAVAILABLE" };
  }
  const end = closes.length - 1;
  const net = Math.abs(closes[end] - closes[end - period]);
  let path = 0;
  for (let i = end - period + 1; i <= end; i++) path += Math.abs(closes[i] - closes[i - 1]);
  const value = path === 0 ? 0 : clamp(net / path, 0, 1);
  return { valid: true, value: Number(value.toFixed(6)),
    regime: value >= 0.50 ? "DIRECTIONAL" : value >= 0.25 ? "MIXED" : "CHOPPY" };
}

function priceOiDivergence(priceNow, pricePast, oiNow, oiPast) {
  if (![priceNow, pricePast, oiNow, oiPast].every(finite) ||
      priceNow <= 0 || pricePast <= 0 || oiNow <= 0 || oiPast <= 0) {
    return { valid: false, pattern: "UNAVAILABLE" };
  }
  const priceChangePct = (priceNow / pricePast - 1) * 100;
  const oiChangePct = (oiNow / oiPast - 1) * 100;
  const eps = 1e-9;
  let pattern = "FLAT_OR_MIXED";
  if (priceChangePct > eps && oiChangePct > eps) pattern = "LONG_BUILDUP";
  else if (priceChangePct < -eps && oiChangePct > eps) pattern = "SHORT_BUILDUP";
  else if (priceChangePct > eps && oiChangePct < -eps) pattern = "SHORT_COVERING";
  else if (priceChangePct < -eps && oiChangePct < -eps) pattern = "LONG_UNWINDING";
  return { valid: true, priceChangePct: Number(priceChangePct.toFixed(6)),
    oiChangePct: Number(oiChangePct.toFixed(6)), pattern };
}

function normalizedAtr(atr, close) {
  if (!finite(atr) || !finite(close) || atr < 0 || close <= 0) return { valid: false, natrPct: null };
  return { valid: true, natrPct: Number((atr / close * 100).toFixed(6)) };
}

function expectedValue(winProbability, averageWin, averageLoss, costs = 0) {
  if (![winProbability, averageWin, averageLoss, costs].every(finite) ||
      winProbability < 0 || winProbability > 1 || averageWin < 0 || averageLoss < 0 || costs < 0) {
    return { valid: false, expectedValue: null };
  }
  const value = winProbability * averageWin - (1 - winProbability) * averageLoss - costs;
  return { valid: true, expectedValue: Number(value.toFixed(8)) };
}

/* Only closed trades preceding the decision may enter this estimate.
 * Outcomes must already be net of fees, slippage and any applicable funding.
 */
function estimateHistoricalExpectedValue(netOutcomes, minTrades = 30) {
  if (!Array.isArray(netOutcomes) || !Number.isInteger(minTrades) || minTrades < 1 ||
      !netOutcomes.every(finite)) {
    return { valid: false, ready: false, reason: "INVALID_INPUT", sampleSize: 0 };
  }
  if (netOutcomes.length < minTrades) {
    return { valid: true, ready: false, reason: "INSUFFICIENT_PRIOR_CLOSED_TRADES", sampleSize: netOutcomes.length };
  }
  const wins = netOutcomes.filter(x => x > 0), losses = netOutcomes.filter(x => x < 0);
  const winProbability = wins.length / netOutcomes.length;
  const averageWin = wins.length ? wins.reduce((a,b) => a+b,0) / wins.length : 0;
  const averageLoss = losses.length ? Math.abs(losses.reduce((a,b) => a+b,0) / losses.length) : 0;
  const ev = expectedValue(winProbability, averageWin, averageLoss, 0);
  return { valid: true, ready: true, sampleSize: netOutcomes.length,
    winProbability: Number(winProbability.toFixed(6)),
    averageWin: Number(averageWin.toFixed(8)), averageLoss: Number(averageLoss.toFixed(8)),
    expectedValue: ev.expectedValue, source: "PRIOR_CLOSED_TRADES_NET_OF_COSTS" };
}

module.exports = { kaufmanEfficiencyRatio, priceOiDivergence, normalizedAtr, expectedValue, estimateHistoricalExpectedValue };
