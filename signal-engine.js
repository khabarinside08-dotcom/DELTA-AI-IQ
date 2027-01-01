
/* DELTA AI IQ - Futures Signal Engine
   Real Delta Exchange market data only
   Signals only - No order execution
*/

(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";
  const INTERVAL = 15 * 60;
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

  function calculate(candles, symbol) {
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

    // Balanced evidence model: each category has a fixed maximum.
    // Scores are evidence strength, NOT win probabilities.
    const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
    let longScore=0, shortScore=0;
    const reasons=[];

    // Trend structure: 30 points maximum per side.
    if(price>e20[last])longScore+=10; else if(price<e20[last])shortScore+=10;
    if(e20[last]>e50[last])longScore+=10; else if(e20[last]<e50[last])shortScore+=10;
    if(e50[last]>e100[last])longScore+=10; else if(e50[last]<e100[last])shortScore+=10;

    // Momentum: RSI contributes up to 15, MACD up to 15.
    longScore+=clamp((rsiValue-45)/20,0,1)*15;
    shortScore+=clamp((55-rsiValue)/20,0,1)*15;
    if(macdValue.histogram>0)longScore+=15;
    else if(macdValue.histogram<0)shortScore+=15;

    // Trend strength: ADX measures strength, while EMA alignment sets direction.
    const trendStrength=clamp((adxValue-15)/25,0,1)*15;
    if(e20[last]>e50[last])longScore+=trendStrength;
    else if(e20[last]<e50[last])shortScore+=trendStrength;

    // Relative volume only confirms the direction of the latest closed candle.
    if(avgVolume>0&&currentVolume>avgVolume){
      if(closes[last]>closes[last-1])longScore+=10;
      else if(closes[last]<closes[last-1])shortScore+=10;
    }

    // Recent price impulse, normalized by ATR, contributes at most 15.
    const impulse=clamp(Math.abs(closes[last]-closes[last-1])/Math.max(atrValue,1e-12),0,1)*15;
    if(closes[last]>closes[last-1])longScore+=impulse;
    else if(closes[last]<closes[last-1])shortScore+=impulse;

    longScore=Math.round(clamp(longScore,0,100));
    shortScore=Math.round(clamp(shortScore,0,100));

    if(longScore>shortScore)reasons.push("Bullish evidence leads");
    if(shortScore>longScore)reasons.push("Bearish evidence leads");
    if(adxValue<20)reasons.push("Weak trend strength");
    if(rsiValue>70||rsiValue<30)reasons.push("RSI extreme; late-entry/reversal risk");
    if(Math.abs(longScore-shortScore)<12)reasons.push("Directional evidence is closely balanced");

    const score=Math.max(longScore,shortScore);
    const scoreGap=Math.abs(longScore-shortScore);
    const side=
      score>=55&&scoreGap>=12&&longScore>shortScore?"LONG":
      score>=55&&scoreGap>=12&&shortScore>longScore?"SHORT":
      "WAIT";

    const risk = atrValue * 1.5;

    return {
      symbol,
      timeframe: "15m",
      side,
      score: score,
      bullishScore: longScore,
      bearishScore: shortScore,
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

    if (closed.length < 100) {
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
    getSignal
  };
})();

