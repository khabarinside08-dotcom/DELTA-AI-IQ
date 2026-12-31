
/* DELTA AI IQ - Futures Signal Engine
   Real Delta Exchange market data only
   Signals only - No order execution
*/

(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";
  const INTERVAL = 15 * 60;
  const CANDLE_COUNT = 300;

  function average(values) {
    return values.reduce((a, b) => a + b, 0) / values.length;
  }

  function ema(values, period) {
    if (values.length < period) return [];
    const result = [];
    const multiplier = 2 / (period + 1);
    let previous = average(values.slice(0, period));
    result[period - 1] = previous;

    for (let i = period; i < values.length; i++) {
      previous = (values[i] - previous) * multiplier + previous;
      result[i] = previous;
    }
    return result;
  }

  function rsi(values, period = 14) {
    if (values.length <= period) return null;

    let gains = 0, losses = 0;
    for (let i = 1; i <= period; i++) {
      const change = values[i] - values[i - 1];
      if (change > 0) gains += change;
      else losses -= change;
    }

    let avgGain = gains / period;
    let avgLoss = losses / period;

    for (let i = period + 1; i < values.length; i++) {
      const change = values[i] - values[i - 1];
      avgGain = (avgGain * (period - 1) + Math.max(change, 0)) / period;
      avgLoss = (avgLoss * (period - 1) + Math.max(-change, 0)) / period;
    }

    if (avgLoss === 0) return 100;
    return 100 - 100 / (1 + avgGain / avgLoss);
  }

  function atr(candles, period = 14) {
    if (candles.length <= period) return null;
    const ranges = [];

    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const prev = candles[i - 1];
      ranges.push(Math.max(
        c.high - c.low,
        Math.abs(c.high - prev.close),
        Math.abs(c.low - prev.close)
      ));
    }

    return average(ranges.slice(-period));
  }

  function adx(candles, period = 14) {
    if (candles.length < period * 2 + 1) return null;

    const plusDM = [], minusDM = [], tr = [];

    for (let i = 1; i < candles.length; i++) {
      const c = candles[i];
      const p = candles[i - 1];
      const up = c.high - p.high;
      const down = p.low - c.low;

      plusDM.push(up > down && up > 0 ? up : 0);
      minusDM.push(down > up && down > 0 ? down : 0);
      tr.push(Math.max(
        c.high - c.low,
        Math.abs(c.high - p.close),
        Math.abs(c.low - p.close)
      ));
    }

    const dx = [];
    for (let i = period - 1; i < tr.length; i++) {
      const sumTR = tr.slice(i - period + 1, i + 1).reduce((a,b)=>a+b,0);
      if (!sumTR) continue;

      const plus = plusDM.slice(i-period+1,i+1).reduce((a,b)=>a+b,0);
      const minus = minusDM.slice(i-period+1,i+1).reduce((a,b)=>a+b,0);

      const pdi = 100 * plus / sumTR;
      const mdi = 100 * minus / sumTR;
      dx.push(100 * Math.abs(pdi - mdi) / Math.max(pdi + mdi, 0.000001));
    }

    return dx.length >= period ? average(dx.slice(-period)) : null;
  }

  function macd(values) {
    const fast = ema(values, 12);
    const slow = ema(values, 26);
    const line = values.map((_, i) =>
      fast[i] !== undefined && slow[i] !== undefined
        ? fast[i] - slow[i]
        : null
    );

    const valid = line.filter(v => v !== null);
    const signal = ema(valid, 9);

    if (!valid.length || !signal.length) return null;

    return {
      line: valid[valid.length - 1],
      signal: signal[signal.length - 1],
      histogram: valid[valid.length - 1] - signal[signal.length - 1]
    };
  }


  // Rolling 24-hour VWAP for 15-minute candles (96 bars).
  function vwap(candles, period = 96) {
    const sample = candles.slice(-period);
    let pv = 0, volume = 0;
    for (const candle of sample) {
      const typical = (candle.high + candle.low + candle.close) / 3;
      const vol = Number.isFinite(candle.volume) && candle.volume > 0 ? candle.volume : 0;
      pv += typical * vol;
      volume += vol;
    }
    return volume > 0 ? pv / volume : null;
  }

  // Classic ATR-based Supertrend. Returns the latest band and direction.
  function supertrend(candles, period = 10, multiplier = 3) {
    if (candles.length < period + 2) return null;
    const trs = [];
    for (let i = 1; i < candles.length; i++) {
      const candle = candles[i], previous = candles[i - 1];
      trs.push(Math.max(candle.high - candle.low, Math.abs(candle.high - previous.close), Math.abs(candle.low - previous.close)));
    }
    let finalUpper = null, finalLower = null, direction = 1, line = null;
    for (let i = period - 1; i < trs.length; i++) {
      const atrNow = average(trs.slice(i - period + 1, i + 1));
      const candle = candles[i + 1];
      const midpoint = (candle.high + candle.low) / 2;
      const basicUpper = midpoint + multiplier * atrNow;
      const basicLower = midpoint - multiplier * atrNow;
      const previousClose = candles[i].close;
      const upper = finalUpper === null || basicUpper < finalUpper || previousClose > finalUpper ? basicUpper : finalUpper;
      const lower = finalLower === null || basicLower > finalLower || previousClose < finalLower ? basicLower : finalLower;
      if (line !== null) {
        if (direction === 1 && candle.close < lower) direction = -1;
        else if (direction === -1 && candle.close > upper) direction = 1;
      }
      finalUpper = upper;
      finalLower = lower;
      line = direction === 1 ? lower : upper;
    }
    return line === null ? null : {value:line, trend:direction === 1 ? "BULLISH" : "BEARISH"};
  }


  // Structure-aware risk plan: recent swing + ATR buffer, capped at 2.5 ATR.
  function calculateRiskPlan(candles, side, entry, atrValue) {
    if (!Array.isArray(candles) || candles.length < 10 ||
        !Number.isFinite(entry) || entry <= 0 ||
        !Number.isFinite(atrValue) || atrValue <= 0 ||
        !["LONG", "SHORT"].includes(side)) return null;
    const recent = candles.slice(-10);
    const buffer = atrValue * 0.2;
    const swingLow = Math.min(...recent.map(c => c.low));
    const swingHigh = Math.max(...recent.map(c => c.high));
    const stopLoss = side === "LONG"
      ? Math.min(entry - atrValue * 1.5, swingLow - buffer)
      : Math.max(entry + atrValue * 1.5, swingHigh + buffer);
    const risk = side === "LONG" ? entry - stopLoss : stopLoss - entry;
    if (!Number.isFinite(risk) || risk <= 0 || risk > atrValue * 2.5) return null;
    const sign = side === "LONG" ? 1 : -1;
    return {
      stopLoss,
      risk,
      targets: [1, 2, 3].map(r => entry + sign * risk * r),
      riskReward: [1, 2, 3]
    };
  }

  function calculate(candles, symbol) {
    if (!Array.isArray(candles) || candles.length < 100) {
      throw new Error("Insufficient candle history for " + symbol);
    }

    const closes = candles.map(c => c.close);
    const volumes = candles.map(c => c.volume);

    const e20 = ema(closes, 20);
    const e50 = ema(closes, 50);
    const e100 = ema(closes, 100);
    const e200 = ema(closes, 200);
    const last = closes.length - 1;

    const price = closes[last];
    const rsiValue = rsi(closes);
    const atrValue = atr(candles);
    const adxValue = adx(candles);
    const macdValue = macd(closes);
    const vwapValue = vwap(candles);
    const supertrendValue = supertrend(candles);

    if (
      !e20[last] || !e50[last] || !e100[last] || !e200[last] ||
      rsiValue === null || atrValue === null ||
      adxValue === null || !macdValue || !supertrendValue ||
      !Number.isFinite(price) || price <= 0
    ) {
      throw new Error("Indicator calculation incomplete");
    }

    const avgVolume = average(volumes.slice(-21, -1));
    const currentVolume = volumes[last];

    let longScore = 0;
    let shortScore = 0;
    const reasons = [];

    if (price > e20[last]) longScore += 10;
    else shortScore += 10;

    if (e20[last] > e50[last]) longScore += 15;
    else shortScore += 15;

    if (e50[last] > e100[last]) longScore += 10;
    else shortScore += 10;

    if (rsiValue >= 52 && rsiValue <= 68) longScore += 15;
    if (rsiValue <= 48 && rsiValue >= 32) shortScore += 15;

    if (macdValue.histogram > 0) longScore += 15;
    else if (macdValue.histogram < 0) shortScore += 15;

    if (adxValue >= 25) {
      if (longScore > shortScore) longScore += 10;
      else if (shortScore > longScore) shortScore += 10;
    }

    if (currentVolume > avgVolume) {
      if (longScore > shortScore) longScore += 10;
      else if (shortScore > longScore) shortScore += 10;
    }

    if (longScore > shortScore) reasons.push("Bullish trend");
    if (shortScore > longScore) reasons.push("Bearish trend");
    reasons.push(price > e200[last] ? "Above EMA 200" : "Below EMA 200");
    if (vwapValue !== null) reasons.push(price >= vwapValue ? "Above 24h VWAP" : "Below 24h VWAP");
    reasons.push("Supertrend " + supertrendValue.trend);
    if (adxValue < 20) reasons.push("Weak trend strength");
    if (rsiValue > 70 || rsiValue < 30) reasons.push("RSI extreme");

    const rawScore = Math.max(longScore, shortScore);
    // Convert the original 85-point model to a clear 0-100 scale.
    const score = Math.round(rawScore / 85 * 100);
    // Directional breadth is normalized so Bullish + Bearish always equals 100%.
    const directionalTotal = longScore + shortScore;
    const bullishPercent = directionalTotal > 0
      ? Math.round(longScore / directionalTotal * 100) : 50;
    const bearishPercent = 100 - bullishPercent;
    // Preserve the previous entry threshold (65/85) after score normalization.
    const MIN_SIGNAL_SCORE = 65;
    const candidateSide =
      rawScore >= MIN_SIGNAL_SCORE && longScore > shortScore ? "LONG" :
      rawScore >= MIN_SIGNAL_SCORE && shortScore > longScore ? "SHORT" :
      "WAIT";
    if (rawScore < MIN_SIGNAL_SCORE) reasons.push("Directional score below entry threshold (" + rawScore + "/85; minimum " + MIN_SIGNAL_SCORE + "/85)");
    else if (longScore === shortScore) reasons.push("No directional advantage: LONG and SHORT scores are tied");

    // Require 2 of 3 independent 15m trend checks. Missing VWAP is not
    // treated as bearish; it is excluded from the vote rather than fabricated.
    const longChecks = [price > e200[last], vwapValue === null ? null : price > vwapValue, supertrendValue.trend === "BULLISH"];
    const shortChecks = [price < e200[last], vwapValue === null ? null : price < vwapValue, supertrendValue.trend === "BEARISH"];
    const longVotes = longChecks.filter(v => v === true).length;
    const shortVotes = shortChecks.filter(v => v === true).length;
    const side = candidateSide === "LONG" && longVotes >= 2 ? "LONG" :
                 candidateSide === "SHORT" && shortVotes >= 2 ? "SHORT" : "WAIT";
    if (candidateSide !== "WAIT" && side === "WAIT") reasons.push("15m trend alignment below 2-of-3 confirmation");
    if (candidateSide !== "WAIT" && side !== "WAIT") reasons.push("15m trend alignment confirmed (2-of-3)");

    const riskPlan = side === "WAIT" ? null : calculateRiskPlan(candles, side, price, atrValue);
    const finalSide = side !== "WAIT" && !riskPlan ? "WAIT" : side;
    if (side !== "WAIT" && !riskPlan) reasons.push("Structure stop exceeds 2.5 ATR risk cap");

    return {
      symbol,
      timeframe: "15m",
      side: finalSide,
      score,
      bullishPercent,
      bearishPercent,
      longScore,
      shortScore,
      entry: price,
      stopLoss: riskPlan ? riskPlan.stopLoss : null,
      riskAmount: riskPlan ? riskPlan.risk : null,
      targets: riskPlan ? riskPlan.targets : [],
      riskReward: riskPlan ? riskPlan.riskReward : [],
      indicators: {
        ema20: e20[last],
        ema50: e50[last],
        ema100: e100[last],
        ema200: e200[last],
        vwap24h: vwapValue,
        supertrend: supertrendValue,
        rsi14: rsiValue,
        macd: macdValue,
        adx14: adxValue,
        atr14: atrValue,
        volume: currentVolume,
        averageVolume: avgVolume
      },
      reasons,
      candleTime: candles[last].time,
      generatedAt: Date.now()
    };
  }


  // Apply independently fetched derivatives and higher-timeframe context.
  // Missing confirmation data fails closed to WAIT; it is never fabricated.
  function applyContext(signal, oi, mtf) {
    const result = JSON.parse(JSON.stringify(signal));
    const one = mtf && mtf.oneHour ? mtf.oneHour.trend : "UNAVAILABLE";
    const four = mtf && mtf.fourHour ? mtf.fourHour.trend : "UNAVAILABLE";
    const funding = oi && Number.isFinite(oi.fundingRate) ? oi.fundingRate : null;
    const reasons = result.reasons || [];
    let blocked = false;

    if (result.side !== "WAIT") {
      const oneAvailable = one !== "UNAVAILABLE";
      const fourAvailable = four !== "UNAVAILABLE";
      const opposite = result.side === "LONG"
        ? one === "BEARISH" || four === "BEARISH"
        : one === "BULLISH" || four === "BULLISH";
      const confirmations = result.side === "LONG"
        ? [one, four].filter(t => t === "BULLISH").length
        : [one, four].filter(t => t === "BEARISH").length;
      // 15m is the entry trigger. One confirmed higher timeframe is enough;
      // missing data on the other timeframe is disclosed, never fabricated.
      if (opposite) {
        reasons.push("Higher timeframe opposes the 15m setup");
        blocked = true;
      } else if (!oneAvailable && !fourAvailable) {
        reasons.push("Both 1H and 4H data unavailable - confirmation pending");
        blocked = true;
      } else if (confirmations < 1) {
        reasons.push("Waiting for 1H or 4H trend confirmation");
        blocked = true;
      } else if (!oneAvailable || !fourAvailable) {
        reasons.push("One higher timeframe confirms; other timeframe unavailable");
      } else if (confirmations === 1) {
        reasons.push("One higher timeframe confirms; the other is neutral");
      } else {
        reasons.push("1H + 4H trend confirmation aligned");
      }
      // Extreme funding is a crowding warning, not a directional signal.
      if (funding !== null && result.side === "LONG" && funding >= 0.001) {
        reasons.push("Extreme positive funding: crowded LONG risk");
        blocked = true;
      } else if (funding !== null && result.side === "SHORT" && funding <= -0.001) {
        reasons.push("Extreme negative funding: crowded SHORT risk");
        blocked = true;
      }
    }

    if (blocked) {
      result.side = "WAIT";
      result.stopLoss = null;
      result.targets = [];
    }
    result.context = {
      oneHourTrend: one,
      fourHourTrend: four,
      openInterestChangePercent: oi && Number.isFinite(oi.oiChangePercent) ? oi.oiChangePercent : null,
      fundingRate: funding,
      derivativesDataAvailable: !!(oi && oi.dataStatus && oi.dataStatus.ticker)
    };
    result.reasons = reasons;
    return result;
  }

  async function getCandles(symbol) {
    const end = Math.floor(Date.now() / 1000);
    const start = end - INTERVAL * CANDLE_COUNT;

    const url = new URL(API + "/history/candles");
    url.searchParams.set("resolution", "15m");
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("start", String(start));
    url.searchParams.set("end", String(end));

    const response = await fetch(url.toString());
    if (!response.ok) throw new Error("Candle API HTTP " + response.status);

    const json = await response.json();
    if (!json.success || !Array.isArray(json.result)) {
      throw new Error("Invalid candle response for " + symbol);
    }

    const candles = json.result.map(c => ({
      time: Number(c.time),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: Number(c.volume)
    })).filter(c =>
      Number.isFinite(c.time) &&
      Number.isFinite(c.open) &&
      Number.isFinite(c.high) &&
      Number.isFinite(c.low) &&
      Number.isFinite(c.close) &&
      Number.isFinite(c.volume) &&
      c.close > 0
    ).sort((a, b) => a.time - b.time);

    // Only use fully closed 15-minute candles.
    const closedBefore = Math.floor(Date.now() / 1000 / INTERVAL) * INTERVAL;
    const closed = candles.filter(c => c.time + INTERVAL <= closedBefore);

    if (closed.length < 200) {
      throw new Error("Not enough closed 15m candles for " + symbol);
    }

    return closed;
  }

  async function getSignal(symbol) {
    const candles = await getCandles(symbol);
    return calculate(candles, symbol);
  }

  window.DeltaSignalEngine = {
    getCandles,
    calculate,
    calculateRiskPlan,
    getSignal,
    applyContext
  };
})();

