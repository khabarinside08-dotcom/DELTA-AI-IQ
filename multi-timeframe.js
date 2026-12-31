(function () {
  "use strict";

  const APIS = [
    "https://api.india.delta.exchange/v2",
    "https://cdn.india.deltaex.org/v2",
    "https://api.delta.exchange/v2"
  ];
  const CONFIG = { "1h": 3600, "4h": 14400 };
  const BASE_INTERVAL = 900;

  async function requestCandles(resolution, symbol, start, end, interval) {
    let lastError = null;
    for (const api of APIS) {
      try {
        const url = new URL(api + "/history/candles");
        url.searchParams.set("resolution", resolution);
        url.searchParams.set("symbol", symbol);
        url.searchParams.set("start", String(start));
        url.searchParams.set("end", String(end));
        const response = await fetch(url.toString());
        if (!response.ok) throw new Error("HTTP " + response.status);
        const json = await response.json();
        if (!json.success || !Array.isArray(json.result)) throw new Error("Invalid candle response");
        const closedBefore = Math.floor(end / interval) * interval;
        const candles = json.result.map(c => ({
          time:Number(c.time), open:Number(c.open), high:Number(c.high),
          low:Number(c.low), close:Number(c.close)
        })).filter(c => Object.values(c).every(Number.isFinite) && c.close > 0 &&
          c.time + interval <= closedBefore).sort((a,b)=>a.time-b.time);
        if (candles.length) return candles;
        throw new Error("No closed candles returned");
      } catch (error) { lastError = error; }
    }
    throw lastError || new Error("All Delta candle endpoints failed");
  }

  async function fetchCandles(symbol, resolution, interval, count) {
    const end = Math.floor(Date.now() / 1000);
    const start = end - interval * count;
    return requestCandles(resolution, symbol, start, end, interval);
  }

  // Fallback: build 1H/4H candles from real 15m Delta candles when the
  // exchange's direct higher-timeframe endpoint is unavailable/incomplete.
  async function aggregateFrom15m(symbol, timeframe, interval) {
    const end = Math.floor(Date.now() / 1000);
    const barsNeeded = 110;
    const baseCount = Math.ceil(interval / BASE_INTERVAL);
    const start = end - interval * barsNeeded;
    const source = await requestCandles("15m", symbol, start, end, BASE_INTERVAL);
    const closedBefore = Math.floor(end / interval) * interval;
    const groups = new Map();
    for (const candle of source) {
      const bucket = Math.floor(candle.time / interval) * interval;
      if (bucket + interval > closedBefore) continue;
      if (!groups.has(bucket)) groups.set(bucket, []);
      groups.get(bucket).push(candle);
    }
    const aggregated = [];
    for (const [time, parts] of groups) {
      if (parts.length !== baseCount) continue;
      let complete = true;
      for (let i=1;i<parts.length;i++) {
        if (parts[i].time - parts[i-1].time !== BASE_INTERVAL) complete = false;
      }
      if (!complete || parts[0].time !== time) continue;
      aggregated.push({
        time, open:parts[0].open, high:Math.max(...parts.map(x=>x.high)),
        low:Math.min(...parts.map(x=>x.low)), close:parts[parts.length-1].close
      });
    }
    if (aggregated.length < 100) throw new Error("Only " + aggregated.length + " complete aggregated candles");
    return aggregated.slice(-200);
  }

  async function getCandles(symbol, timeframe) {
    const interval = CONFIG[timeframe];
    try {
      const direct = await fetchCandles(symbol, timeframe, interval, 200);
      if (direct.length >= 100) return direct;
      throw new Error("Only " + direct.length + " direct closed candles");
    } catch (directError) {
      try {
        return await aggregateFrom15m(symbol, timeframe, interval);
      } catch (fallbackError) {
        throw new Error("Direct " + timeframe + " + 15m aggregation failed: " + fallbackError.message);
      }
    }
  }

  function ema(values, period) {
    let result = values.slice(0,period).reduce((a,b)=>a+b,0)/period;
    const multiplier=2/(period+1);
    for(let i=period;i<values.length;i++) result=(values[i]-result)*multiplier+result;
    return result;
  }

  function calculate(candles,timeframe) {
    const closes=candles.map(c=>c.close);
    const e20=ema(closes,20), e50=ema(closes,50), e100=ema(closes,100);
    const previousE20=ema(closes.slice(0,-1),20), previousE50=ema(closes.slice(0,-1),50);
    const last=closes[closes.length-1];
    const bullish=last>e50 && e20>e50 && e50>=previousE50 && e20>=previousE20;
    const bearish=last<e50 && e20<e50 && e50<=previousE50 && e20<=previousE20;
    return {timeframe,trend:bullish?"BULLISH":bearish?"BEARISH":"NEUTRAL",
      price:last,ema20:e20,ema50:e50,ema100:e100,
      candleTime:candles[candles.length-1].time,candlesUsed:candles.length,error:null};
  }

  async function analyzeTimeframe(symbol,timeframe) {
    try {
      const candles=await getCandles(symbol,timeframe);
      return calculate(candles,timeframe);
    } catch(error) {
      return {timeframe,trend:"UNAVAILABLE",error:error.message};
    }
  }

  async function analyze(symbol) {
    const [oneHour,fourHour]=await Promise.all([
      analyzeTimeframe(symbol,"1h"),analyzeTimeframe(symbol,"4h")
    ]);
    return {symbol,oneHour,fourHour,updatedAt:Date.now()};
  }
  window.DeltaMultiTimeframe={analyze};
})();