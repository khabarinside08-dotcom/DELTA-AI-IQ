
(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";

  const CONFIG = {
    "1h": 3600,
    "4h": 14400
  };

  async function getCandles(symbol, timeframe) {
    const interval = CONFIG[timeframe];
    const end = Math.floor(Date.now() / 1000);
    const start = end - interval * 200;

    const url = new URL(API + "/history/candles");
    url.searchParams.set("resolution", timeframe);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("start", start);
    url.searchParams.set("end", end);

    const response = await fetch(url);

    if (!response.ok) {
      throw new Error("HTTP " + response.status);
    }

    const json = await response.json();

    if (!json.success || !Array.isArray(json.result)) {
      throw new Error("Invalid candle API response");
    }

    const closedBefore =
      Math.floor(end / interval) * interval;

    const candles = json.result.map(c => ({
      time: Number(c.time),
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close)
    })).filter(c =>
      Object.values(c).every(Number.isFinite) &&
      c.close > 0 &&
      c.time + interval <= closedBefore
    ).sort((a, b) => a.time - b.time);

    if (candles.length < 100) {
      throw new Error(
        "Insufficient closed candles: " + candles.length
      );
    }

    return candles;
  }

  function ema(values, period) {
    let result = values
      .slice(0, period)
      .reduce((a, b) => a + b, 0) / period;

    const multiplier = 2 / (period + 1);

    for (let i = period; i < values.length; i++) {
      result =
        (values[i] - result) * multiplier + result;
    }

    return result;
  }

  function calculate(candles, timeframe) {
    const closes = candles.map(c => c.close);

    const e20 = ema(closes, 20);
    const e50 = ema(closes, 50);
    const e100 = ema(closes, 100);
    const previousE20 = ema(closes.slice(0, -1), 20);
    const previousE50 = ema(closes.slice(0, -1), 50);

    const last = closes[closes.length - 1];
    const bullish =
      last > e50 &&
      e20 > e50 &&
      e50 >= previousE50 &&
      e20 >= previousE20;

    const bearish =
      last < e50 &&
      e20 < e50 &&
      e50 <= previousE50 &&
      e20 <= previousE20;

    return {
      timeframe,
      trend: bullish ? "BULLISH" :
             bearish ? "BEARISH" : "NEUTRAL",
      price: last,
      ema20: e20,
      ema50: e50,
      ema100: e100,
      candleTime: candles[candles.length - 1].time,
      candlesUsed: candles.length,
      error: null
    };
  }

  async function analyzeTimeframe(symbol, timeframe) {
    try {
      const candles = await getCandles(symbol, timeframe);
      return calculate(candles, timeframe);
    } catch (error) {
      return {
        timeframe,
        trend: "UNAVAILABLE",
        error: error.message
      };
    }
  }

  async function analyze(symbol) {
    const [oneHour, fourHour] = await Promise.all([
      analyzeTimeframe(symbol, "1h"),
      analyzeTimeframe(symbol, "4h")
    ]);

    return {
      symbol,
      oneHour,
      fourHour,
      updatedAt: Date.now()
    };
  }

  window.DeltaMultiTimeframe = { analyze };

})();
