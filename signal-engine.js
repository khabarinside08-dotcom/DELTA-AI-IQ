
/* DELTA AI IQ - Futures Signal Engine
   Real Delta Exchange market data only
   Signals only - No order execution
*/

(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";
  const RESOLUTION_SECONDS = { "15m": 15 * 60, "1h": 60 * 60, "6h": 6 * 60 * 60 };
  const CANDLE_COUNT = 200;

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

  function calculate(candles, symbol, timeframe = "15m") {
    if (!Array.isArray(candles) || candles.length < 100) {
      throw new Error("Insufficient candle history for " + symbol);
    }

    const closes = candles.map(c => c.close);
    const volumes = candles.map(c => c.volume);

    const e20 = ema(closes, 20);
    const e50 = ema(closes, 50);
    const e100 = ema(closes, 100);
    const last = closes.length - 1;

    const price = closes[last];
    const rsiValue = rsi(closes);
    const atrValue = atr(candles);
    const adxValue = adx(candles);
    const macdValue = macd(closes);

    if (
      !e20[last] || !e50[last] || !e100[last] ||
      rsiValue === null || atrValue === null ||
      adxValue === null || !macdValue ||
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

    // RSI direction is measured around the neutral 50 line.
    // Extreme readings still count as directional evidence, but are flagged below.
    if (rsiValue > 50) longScore += 15;
    else if (rsiValue < 50) shortScore += 15;

    if (macdValue.histogram > 0) longScore += 15;
    else if (macdValue.histogram < 0) shortScore += 15;

    if (adxValue >= 25) {
      if (longScore > shortScore) longScore += 15;
      else if (shortScore > longScore) shortScore += 15;
    }

    // Short-term candle momentum adds the final 10 points.
    if (closes[last] > closes[last - 1]) longScore += 10;
    else if (closes[last] < closes[last - 1]) shortScore += 10;

    if (currentVolume > avgVolume) {
      if (longScore > shortScore) longScore += 10;
      else if (shortScore > longScore) shortScore += 10;
    }

    if (longScore > shortScore) reasons.push("Bullish trend");
    if (shortScore > longScore) reasons.push("Bearish trend");
    if (adxValue < 20) reasons.push("Weak trend strength");
    if (rsiValue > 70 || rsiValue < 30) reasons.push("RSI extreme");

    const score = Math.max(longScore, shortScore);
    const scoreGap = Math.abs(longScore - shortScore);
    // Directional signals require a minimum evidence score and clear
    // separation between bullish and bearish evidence.
    const side =
      score >= 45 && scoreGap >= 8 && longScore > shortScore ? "LONG" :
      score >= 45 && scoreGap >= 8 && shortScore > longScore ? "SHORT" :
      "WAIT";

    const risk = atrValue * 1.5;

    return {
      symbol,
      timeframe,
      side,
      score: Math.min(100, Math.round(score)),
      bullishScore: Math.min(100, Math.round(longScore)),
      bearishScore: Math.min(100, Math.round(shortScore)),
      scoreGap: Math.round(scoreGap),
      entry: price,
      stopLoss: side === "LONG" ? price - risk :
                side === "SHORT" ? price + risk : null,
      targets: side === "LONG"
        ? [price + risk, price + risk * 2, price + risk * 3]
        : side === "SHORT"
          ? [price - risk, price - risk * 2, price - risk * 3]
          : [],
      indicators: {
        ema20: e20[last],
        ema50: e50[last],
        ema100: e100[last],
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

  async function getCandles(symbol, resolution = "15m") {
    const interval = RESOLUTION_SECONDS[resolution];
    if (!interval) throw new Error("Unsupported candle resolution: " + resolution);
    const end = Math.floor(Date.now() / 1000);
    const start = end - interval * CANDLE_COUNT;

    const url = new URL(API + "/history/candles");
    url.searchParams.set("resolution", resolution);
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
    const closedBefore = Math.floor(Date.now() / 1000 / interval) * interval;
    const closed = candles.filter(c => c.time + interval <= closedBefore);

    if (closed.length < 100) {
      throw new Error("Not enough closed " + resolution + " candles for " + symbol);
    }

    return closed;
  }

  async function getSignal(symbol) {
    const candles = await getCandles(symbol, "15m");
    return calculate(candles, symbol, "15m");
  }

  // 15m remains the entry trigger. 1h checks the intermediate trend and 6h
  // observes the broader trend. All three use fully closed Delta candles and
  // the same established indicator calculation; no old shadow engine is used.
  async function getMultiTimeframeSignal(symbol) {
    const resolutions = ["15m", "1h", "6h"];
    const checks = await Promise.allSettled(resolutions.map(async resolution =>
      calculate(await getCandles(symbol, resolution), symbol, resolution)
    ));
    if (checks[0].status === "rejected") throw checks[0].reason;
    const signal = checks[0].value;
    const oneHour = checks[1].status === "fulfilled"
      ? { ...checks[1].value, status: "READY" }
      : { timeframe: "1h", side: "UNAVAILABLE", status: "UNAVAILABLE", error: String(checks[1].reason?.message || checks[1].reason) };
    const sixHour = checks[2].status === "fulfilled"
      ? { ...checks[2].value, status: "READY" }
      : { timeframe: "6h", side: "UNAVAILABLE", status: "UNAVAILABLE", error: String(checks[2].reason?.message || checks[2].reason) };

    let finalSide = "WAIT";
    let reason = "1H or 6H confirmation is unavailable; fail-safe WAIT.";
    if (oneHour.status === "READY" && sixHour.status === "READY") {
      if (signal.side === "LONG" && oneHour.side === "LONG" && sixHour.side === "LONG") {
        finalSide = "LONG";
        reason = "6H bullish observation + 1H bullish check + 15m LONG trigger aligned.";
      } else if (signal.side === "SHORT" && oneHour.side === "SHORT" && sixHour.side === "SHORT") {
        finalSide = "SHORT";
        reason = "6H bearish observation + 1H bearish check + 15m SHORT trigger aligned.";
      } else {
        reason = "6H observation, 1H check and 15m trigger are not fully aligned; WAIT.";
      }
    }
    return { symbol, signal, oneHour, sixHour, finalSide, reason, updatedAt: Date.now() };
  }

  window.DeltaSignalEngine = {
    getCandles,
    calculate,
    getSignal,
    getMultiTimeframeSignal
  };
})();

