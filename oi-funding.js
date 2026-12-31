
/* DELTA AI IQ
   Open Interest & Funding Intelligence
   Real Delta Exchange Public API
   No trading or order execution
*/

(function () {
  "use strict";

  const API = "https://api.india.delta.exchange/v2";

  async function request(path, params = {}) {
    const url = new URL(API + path);

    Object.entries(params).forEach(([key, value]) => {
      url.searchParams.set(key, String(value));
    });

    const response = await fetch(url.toString());

    if (!response.ok) {
      throw new Error("API HTTP " + response.status);
    }

    const json = await response.json();

    if (!json.success) {
      throw new Error("Delta API returned unsuccessful response");
    }

    return json.result;
  }

  function number(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function percentChange(current, previous) {
    if (previous === null || previous === 0 || current === null) {
      return null;
    }
    return ((current - previous) / Math.abs(previous)) * 100;
  }

  function lastClose(items) {
    if (!Array.isArray(items) || !items.length) return null;
    return number(items[items.length - 1].close);
  }

  function analyze(priceChange, oiChange, funding) {
    const result = [];

    if (priceChange === null || oiChange === null) {
      return {
        bias: "INSUFFICIENT DATA",
        explanation: "Price or OI history is unavailable",
        observations: result
      };
    }

    const priceUp = priceChange > 0;
    const oiUp = oiChange > 0;

    if (priceUp && oiUp) {
      result.push("Price rising with OI rising");
      result.push("Possible fresh long positioning");
    } else if (!priceUp && oiUp) {
      result.push("Price falling with OI rising");
      result.push("Possible fresh short positioning");
    } else if (priceUp && !oiUp) {
      result.push("Price rising while OI falling");
      result.push("Possible short covering");
    } else {
      result.push("Price falling while OI falling");
      result.push("Possible long position unwinding");
    }

    if (funding !== null) {
      if (funding > 0) {
        result.push("Positive funding: longs pay shorts");
      } else if (funding < 0) {
        result.push("Negative funding: shorts pay longs");
      } else {
        result.push("Funding approximately neutral");
      }
    }

    let bias = "NEUTRAL";

    if (priceUp && oiUp && funding !== null && funding < 0) {
      bias = "BULLISH CONFIRMATION";
    } else if (!priceUp && oiUp && funding !== null && funding > 0) {
      bias = "BEARISH CONFIRMATION";
    } else if (priceUp && oiUp) {
      bias = "BULLISH BUILDUP";
    } else if (!priceUp && oiUp) {
      bias = "BEARISH BUILDUP";
    } else if (priceUp && !oiUp) {
      bias = "SHORT COVERING";
    } else if (!priceUp && !oiUp) {
      bias = "LONG UNWINDING";
    }

    return {
      bias,
      explanation: result.join(". "),
      observations: result
    };
  }

  async function getAnalysis(symbol) {
    if (!symbol || typeof symbol !== "string") {
      throw new Error("Valid contract symbol required");
    }

    const end = Math.floor(Date.now() / 1000);
    const start = end - 24 * 60 * 60;

    const [tickerResult, oiResult, fundingResult, priceResult] =
      await Promise.allSettled([
        request("/tickers/" + encodeURIComponent(symbol)),
        request("/history/candles", {
          resolution: "1h",
          symbol: "OI:" + symbol,
          start,
          end
        }),
        request("/history/candles", {
          resolution: "1h",
          symbol: "FUNDING:" + symbol,
          start,
          end
        }),
        request("/history/candles", {
          resolution: "1h",
          symbol,
          start,
          end
        })
      ]);

    const ticker =
      tickerResult.status === "fulfilled"
        ? tickerResult.value
        : null;

    const oiCandles =
      oiResult.status === "fulfilled"
        ? oiResult.value
        : [];

    const fundingCandles =
      fundingResult.status === "fulfilled"
        ? fundingResult.value
        : [];

    const priceCandles =
      priceResult.status === "fulfilled"
        ? priceResult.value
        : [];

    const oiValues = Array.isArray(oiCandles)
      ? oiCandles.map(x => number(x.close)).filter(x => x !== null)
      : [];

    const priceValues = Array.isArray(priceCandles)
      ? priceCandles.map(x => number(x.close)).filter(x => x !== null)
      : [];

    const fundingValues = Array.isArray(fundingCandles)
      ? fundingCandles.map(x => number(x.close)).filter(x => x !== null)
      : [];

    const currentOI =
      number(ticker?.open_interest) ??
      number(ticker?.oi) ??
      (oiValues.length ? oiValues[oiValues.length - 1] : null);

    const previousOI =
      oiValues.length >= 2
        ? oiValues[oiValues.length - 2]
        : null;

    const oiChange = percentChange(currentOI, previousOI);

    const priceChange =
      priceValues.length >= 2
        ? percentChange(
            priceValues[priceValues.length - 1],
            priceValues[priceValues.length - 2]
          )
        : null;

    const fundingRate =
      number(ticker?.funding_rate) ??
      (fundingValues.length
        ? fundingValues[fundingValues.length - 1]
        : null);

    const interpretation = analyze(
      priceChange,
      oiChange,
      fundingRate
    );

    return {
      symbol,
      timeframe: "1H",
      currentOI,
      previousOI,
      oiChangePercent: oiChange,
      priceChangePercent: priceChange,
      fundingRate,
      fundingPercent:
        fundingRate === null ? null : fundingRate * 100,
      interpretation,
      dataStatus: {
        ticker: tickerResult.status === "fulfilled",
        oiHistory: oiResult.status === "fulfilled",
        fundingHistory: fundingResult.status === "fulfilled",
        priceHistory: priceResult.status === "fulfilled"
      },
      updatedAt: Date.now()
    };
  }

  window.DeltaOIFunding = {
    getAnalysis
  };

})();
