/* DELTA AI IQ — Phase 2 Data Validation
 * Read-only diagnostics. Does not alter live signal decisions.
 * Uses real Delta Exchange public API responses only.
 */
(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";
  const TIMEFRAMES = { "15m": 900, "1h": 3600, "4h": 14400 };
  const HISTORY_CANDLES = 200;
  const MIN_CANDLES = 100;

  async function request(path, params) {
    const url = new URL(API + path);
    Object.entries(params || {}).forEach(([key, value]) =>
      url.searchParams.set(key, String(value))
    );
    const response = await fetch(url.toString(), { cache: "no-store" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const json = await response.json();
    if (!json || json.success !== true || !Array.isArray(json.result)) {
      throw new Error("Invalid Delta API response");
    }
    return json.result;
  }

  function normalizeCandles(rows, interval, nowSeconds) {
    if (!Array.isArray(rows)) throw new Error("Candle result is not an array");

    const mapped = rows.map(row => ({
      time: Number(row.time),
      open: Number(row.open),
      high: Number(row.high),
      low: Number(row.low),
      close: Number(row.close),
      volume: row.volume == null ? null : Number(row.volume)
    }));

    const invalid = mapped.filter(c =>
      !Number.isFinite(c.time) ||
      !Number.isFinite(c.open) ||
      !Number.isFinite(c.high) ||
      !Number.isFinite(c.low) ||
      !Number.isFinite(c.close) ||
      c.close <= 0 ||
      c.high < Math.max(c.open, c.close, c.low) ||
      c.low > Math.min(c.open, c.close, c.high) ||
      (c.volume !== null && (!Number.isFinite(c.volume) || c.volume < 0))
    ).length;

    const sorted = mapped
      .filter(c => Number.isFinite(c.time))
      .sort((a, b) => a.time - b.time);

    const unique = [];
    let duplicates = 0;
    for (const candle of sorted) {
      if (unique.length && unique[unique.length - 1].time === candle.time) {
        duplicates++;
        unique[unique.length - 1] = candle;
      } else {
        unique.push(candle);
      }
    }

    const closedBoundary = Math.floor(nowSeconds / interval) * interval;
    const closed = unique.filter(c => c.time + interval <= closedBoundary);
    const gaps = [];
    for (let i = 1; i < closed.length; i++) {
      const delta = closed[i].time - closed[i - 1].time;
      if (delta > interval) {
        gaps.push({ from: closed[i - 1].time, to: closed[i].time,
          missingIntervals: Math.max(0, Math.round(delta / interval) - 1) });
      }
    }

    const latest = closed.length ? closed[closed.length - 1] : null;
    const ageSeconds = latest ? nowSeconds - (latest.time + interval) : null;
    const fresh = ageSeconds !== null && ageSeconds >= 0 && ageSeconds <= interval * 2;

    return {
      candles: closed,
      checks: {
        received: rows.length,
        valid: mapped.length - invalid,
        invalid,
        duplicates,
        closedCount: closed.length,
        sufficientHistory: closed.length >= MIN_CANDLES,
        gapCount: gaps.length,
        gaps: gaps.slice(-10),
        latestClosedCandleTime: latest ? latest.time : null,
        latestClosedAgeSeconds: ageSeconds,
        fresh,
        ohlcValid: invalid === 0
      }
    };
  }

  async function auditTimeframe(symbol, timeframe, nowSeconds) {
    const interval = TIMEFRAMES[timeframe];
    const end = nowSeconds;
    const start = end - interval * HISTORY_CANDLES;
    try {
      const rows = await request("/history/candles", {
        resolution: timeframe, symbol, start, end
      });
      const normalized = normalizeCandles(rows, interval, nowSeconds);
      const c = normalized.checks;
      const passed = c.sufficientHistory && c.fresh && c.ohlcValid &&
        c.duplicates === 0 && c.gapCount === 0;
      return {
        timeframe, status: passed ? "PASS" : "CHECK",
        checks: c,
        candles: normalized.candles
      };
    } catch (error) {
      return { timeframe, status: "UNAVAILABLE", error: error.message, checks: null, candles: [] };
    }
  }

  function alignSeries(priceCandles, oiCandles, fundingCandles) {
    const toMap = rows => new Map((Array.isArray(rows) ? rows : [])
      .map(row => [Number(row.time), Number(row.close)])
      .filter(([time, close]) => Number.isFinite(time) && Number.isFinite(close)));
    const price = toMap(priceCandles);
    const oi = toMap(oiCandles);
    const funding = toMap(fundingCandles);
    const aligned = [];
    for (const [time, priceClose] of price) {
      if (oi.has(time)) {
        aligned.push({
          time,
          price: priceClose,
          openInterest: oi.get(time),
          funding: funding.has(time) ? funding.get(time) : null
        });
      }
    }
    aligned.sort((a, b) => a.time - b.time);
    return aligned;
  }

  async function auditDerivatives(symbol, nowSeconds) {
    const end = nowSeconds;
    const start = end - 48 * 60 * 60;
    const settled = await Promise.allSettled([
      request("/history/candles", { resolution: "1h", symbol, start, end }),
      request("/history/candles", { resolution: "1h", symbol: "OI:" + symbol, start, end }),
      request("/history/candles", { resolution: "1h", symbol: "FUNDING:" + symbol, start, end })
    ]);

    const names = ["price", "openInterest", "funding"];
    const raw = {};
    settled.forEach((item, index) => {
      raw[names[index]] = item.status === "fulfilled" ? item.value : null;
    });
    const aligned = alignSeries(raw.price, raw.openInterest, raw.funding);
    const valid = aligned.filter(x => x.openInterest > 0);
    return {
      status: valid.length >= 2 ? "CHECK" : "INSUFFICIENT",
      priceRows: raw.price ? raw.price.length : 0,
      oiRows: raw.openInterest ? raw.openInterest.length : 0,
      fundingRows: raw.funding ? raw.funding.length : 0,
      alignedPriceOiRows: valid.length,
      latestAligned: valid.length ? valid[valid.length - 1] : null,
      fundingUnitStatus: "UNVERIFIED — raw exchange values only; not used as a directional gate",
      sourceStatus: {
        price: settled[0].status,
        openInterest: settled[1].status,
        funding: settled[2].status
      },
      errors: settled.map((x, i) => x.status === "rejected"
        ? names[i] + ": " + x.reason.message : null).filter(Boolean)
    };
  }

  async function audit(symbol) {
    if (!symbol || typeof symbol !== "string") {
      throw new Error("A valid Delta futures symbol is required");
    }
    const nowSeconds = Math.floor(Date.now() / 1000);
    const [m15, h1, h4, derivatives] = await Promise.all([
      auditTimeframe(symbol, "15m", nowSeconds),
      auditTimeframe(symbol, "1h", nowSeconds),
      auditTimeframe(symbol, "4h", nowSeconds),
      auditDerivatives(symbol, nowSeconds)
    ]);
    return {
      symbol,
      checkedAt: new Date(nowSeconds * 1000).toISOString(),
      timeframes: { "15m": m15, "1h": h1, "4h": h4 },
      derivatives,
      liveSignalEngineChanged: false
    };
  }

  window.DeltaDataAudit = { audit, normalizeCandles, alignSeries };
})();
