/**
 * Timeframe-independent, event/rolling-window market intelligence scorer.
 *
 * Shadow-only pure decision module: it does not fetch data, place orders, or
 * alter the legacy signal engine. The caller must supply normalized features
 * computed from timestamped rolling observations (not fixed candle intervals).
 *
 * Each directional feature is normalized to [-1, 1]:
 *   +1 = strongly bullish, 0 = neutral, -1 = strongly bearish.
 */
"use strict";

const WEIGHTS = Object.freeze({
  marketStructure: 0.25,
  momentum: 0.20,
  volumeImbalance: 0.15,
  openInterest: 0.15,
  fundingPositionBias: 0.10,
  volatilityLiquidity: 0.15
});

const REQUIRED = Object.keys(WEIGHTS);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const finite = n => typeof n === "number" && Number.isFinite(n);

function scoreSnapshot(snapshot, options = {}) {
  const now = finite(options.nowMs) ? options.nowMs : Date.now();
  const maxAgeMs = finite(options.maxAgeMs) ? options.maxAgeMs : 120000;
  const minConfidence = finite(options.minConfidence) ? options.minConfidence : 65;
  const maxSpreadBps = finite(options.maxSpreadBps) ? options.maxSpreadBps : 25;

  if (!snapshot || !finite(snapshot.observedAtMs)) {
    return wait("MISSING_OR_INVALID_SNAPSHOT_TIME");
  }
  const ageMs = now - snapshot.observedAtMs;
  if (ageMs < -5000 || ageMs > maxAgeMs) return wait("STALE_OR_FUTURE_DATA");
  if (snapshot.dataQuality !== "valid") return wait("DATA_QUALITY_NOT_VALID");

  const features = snapshot.features || {};
  const missing = REQUIRED.filter(key => !finite(features[key]));
  if (missing.length) return wait("MISSING_FEATURES:" + missing.join(","));

  const spreadBps = snapshot.microstructure && snapshot.microstructure.spreadBps;
  if (!finite(spreadBps) || spreadBps < 0 || spreadBps > maxSpreadBps) {
    return wait("SPREAD_UNSAFE_OR_UNAVAILABLE");
  }

  const components = {};
  let raw = 0;
  for (const key of REQUIRED) {
    const value = clamp(features[key], -1, 1);
    components[key] = {
      value,
      weight: WEIGHTS[key],
      contribution: value * WEIGHTS[key] * 100
    };
    raw += value * WEIGHTS[key];
  }

  const directionalScore = raw * 100;
  const confidence = Math.round(Math.abs(directionalScore));
  const side = directionalScore >= minConfidence
    ? "LONG"
    : directionalScore <= -minConfidence
      ? "SHORT"
      : "WAIT";

  const risk = buildDynamicRisk(snapshot, side);
  if (side !== "WAIT" && !risk.valid) {
    return wait("DYNAMIC_RISK_INPUTS_INVALID", { components, directionalScore, confidence });
  }

  return {
    engine: "adaptive-event-driven-v1",
    mode: "SHADOW_ONLY",
    decision: side,
    directionalScore: Number(directionalScore.toFixed(2)),
    confidence,
    observedAtMs: snapshot.observedAtMs,
    dataAgeMs: ageMs,
    components,
    risk: side === "WAIT" ? null : risk,
    reasons: side === "WAIT" ? ["EDGE_BELOW_REQUIRED_CONFIDENCE"] : [],
    executionAllowed: false
  };
}

function buildDynamicRisk(snapshot, side) {
  const price = snapshot.price;
  const atrFraction = snapshot.volatility && snapshot.volatility.atrFraction;
  const minRewardRisk = snapshot.risk && snapshot.risk.minRewardRisk;
  if (!finite(price) || price <= 0 || !finite(atrFraction) ||
      atrFraction <= 0 || atrFraction > 0.10 ||
      !finite(minRewardRisk) || minRewardRisk < 1) {
    return { valid: false };
  }

  // Volatility-scaled stop distance, bounded to avoid pathological levels.
  const stopFraction = clamp(atrFraction * 1.5, 0.0025, 0.03);
  const direction = side === "LONG" ? 1 : -1;
  const stop = price * (1 - direction * stopFraction);
  const target = price * (1 + direction * stopFraction * minRewardRisk);
  return {
    valid: Number.isFinite(stop) && Number.isFinite(target) && stop > 0 && target > 0,
    method: "rolling-volatility-scaled",
    stop: Number(stop.toPrecision(10)),
    target: Number(target.toPrecision(10)),
    stopFraction,
    rewardRisk: minRewardRisk
  };
}

function wait(reason, extra = {}) {
  return {
    engine: "adaptive-event-driven-v1",
    mode: "SHADOW_ONLY",
    decision: "WAIT",
    confidence: 0,
    reasons: [reason],
    executionAllowed: false,
    ...extra
  };
}

module.exports = { WEIGHTS, scoreSnapshot, buildDynamicRisk };
