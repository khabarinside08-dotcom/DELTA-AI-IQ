/* DELTA AI IQ
   Open Interest & Funding Intelligence
   Timestamp-aligned, closed-candle derivatives analysis.
   Funding is display-only until its unit/contract semantics are verified.
   No trading or order execution.
*/
(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";
  const INTERVAL = 3600;
  const LOOKBACK_HOURS = 48;

  async function request(path, params = {}) {
    const url = new URL(API + path);
    Object.entries(params).forEach(([key, value]) =>
      url.searchParams.set(key, String(value))
    );
    const response = await fetch(url.toString(), { cache: "no-store" });
    if (!response.ok) throw new Error("API HTTP " + response.status);
    const json = await response.json();
    if (!json || json.success !== true || !Array.isArray(json.result)) {
      throw new Error("Invalid Delta API response");
    }
    return json.result;
  }

  function num(value) {
    if (value === null || value === undefined || value === "") return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function normalizeClosed(rows, nowSeconds) {
    if (!Array.isArray(rows)) return [];
    const boundary = Math.floor(nowSeconds / INTERVAL) * INTERVAL;
    const byTime = new Map();

    for (const row of rows) {
      const time = num(row.time);
      const close = num(row.close);
      if (time === null || close === null || close <= 0) continue;
      // Keep only fully closed hourly candles; use exact candle open timestamps.
      if (time + INTERVAL > boundary) continue;
      byTime.set(time, { time, close });
    }
    return [...byTime.values()].sort((a, b) => a.time - b.time);
  }

  function pct(current, previous) {
    if (current === null || previous === null || previous === 0) return null;
    return ((current - previous) / Math.abs(previous)) * 100;
  }

  function alignedSeries(priceRows, oiRows, fundingRows, nowSeconds) {
    const prices = normalizeClosed(priceRows, nowSeconds);
    const oi = normalizeClosed(oiRows, nowSeconds);
    const funding = normalizeClosed(fundingRows, nowSeconds);
    const oiMap = new Map(oi.map(x => [x.time, x.close]));
    const fundingMap = new Map(funding.map(x => [x.time, x.close]));

    return prices
      .filter(x => oiMap.has(x.time))
      .map(x => ({
        time: x.time,
        price: x.close,
        openInterest: oiMap.get(x.time),
        fundingRaw: fundingMap.has(x.time) ? fundingMap.get(x.time) : null
      }))
      .filter(x => x.openInterest > 0)
      .sort((a, b) => a.time - b.time);
  }

  function analyze(priceChange, oiChange) {
    const observations = [];
    if (priceChange === null || oiChange === null) {
      return {
        bias: "INSUFFICIENT DATA",
        explanation: "Timestamp-aligned closed price/OI history is insufficient.",
        observations
      };
    }

    const priceUp = priceChange > 0;
    const oiUp = oiChange > 0;

    if (priceUp && oiUp) {
      observations.push("Price and open interest both increased over the aligned window.");
      observations.push("Consistent with possible fresh long positioning; not proof of trader intent.");
      return { bias: "BULLISH CONFIRMATION", explanation: observations.join(" "), observations };
    }
    if (!priceUp && oiUp) {
      observations.push("Price decreased while open interest increased over the aligned window.");
      observations.push("Consistent with possible fresh short positioning; not proof of trader intent.");
      return { bias: "BEARISH CONFIRMATION", explanation: observations.join(" "), observations };
    }
    if (priceUp && !oiUp) {
      observations.push("Price increased while open interest decreased.");
      observations.push("May reflect short covering rather than fresh long build-up.");
      return { bias: "SHORT COVERING", explanation: observations.join(" "), observations };
    }

    observations.push("Price and open interest both decreased.");
    observations.push("May reflect long unwinding; no fresh directional confirmation.");
    return { bias: "LONG UNWINDING", explanation: observations.join(" "), observations };
  }

  async function getAnalysis(symbol) {
    if (!symbol || typeof symbol !== "string") {
      throw new Error("Valid contract symbol required");
    }

    const now = Math.floor(Date.now() / 1000);
    const end = now;
    const start = end - LOOKBACK_HOURS * INTERVAL;

    const [priceResult, oiResult, fundingResult] = await Promise.allSettled([
      request("/history/candles", { resolution: "1h", symbol, start, end }),
      request("/history/candles", { resolution: "1h", symbol: "OI:" + symbol, start, end }),
      request("/history/candles", { resolution: "1h", symbol: "FUNDING:" + symbol, start, end })
    ]);

    const priceRows = priceResult.status === "fulfilled" ? priceResult.value : [];
    const oiRows = oiResult.status === "fulfilled" ? oiResult.value : [];
    const fundingRows = fundingResult.status === "fulfilled" ? fundingResult.value : [];
    const aligned = alignedSeries(priceRows, oiRows, fundingRows, now);

    // Compare the latest closed aligned observation with the observation 4 hours earlier.
    // Require exact hourly continuity to avoid comparing across missing intervals.
    const latest = aligned.length ? aligned[aligned.length - 1] : null;
    const comparison = latest
      ? aligned.find(x => x.time === latest.time - 4 * INTERVAL)
      : null;

    const priceChange = latest && comparison
      ? pct(latest.price, comparison.price) : null;
    const oiChange = latest && comparison
      ? pct(latest.openInterest, comparison.openInterest) : null;

    const interpretation = analyze(priceChange, oiChange);

    return {
      symbol,
      timeframe: "1H aligned closed candles; 4-hour change",
      currentOI: latest ? latest.openInterest : null,
      previousOI: comparison ? comparison.openInterest : null,
      oiChangePercent: oiChange,
      priceChangePercent: priceChange,
      // Intentionally null: funding units and ticker-vs-history semantics are not verified.
      fundingRate: null,
      fundingPercent: null,
      fundingRawLatest: latest ? latest.fundingRaw : null,
      interpretation,
      alignment: {
        alignedRows: aligned.length,
        latestAlignedTime: latest ? latest.time : null,
        comparisonTime: comparison ? comparison.time : null,
        exactFourHourWindow: !!(latest && comparison),
        fundingAligned: !!(latest && latest.fundingRaw !== null),
        fundingUnitStatus: "UNVERIFIED — raw value only; excluded from signal decisions"
      },
      dataStatus: {
        priceHistory: priceResult.status === "fulfilled",
        oiHistory: oiResult.status === "fulfilled",
        fundingHistory: fundingResult.status === "fulfilled",
        alignedClosedHistory: !!(latest && comparison)
      },
      updatedAt: Date.now()
    };
  }

  window.DeltaOIFunding = { getAnalysis };
})();
