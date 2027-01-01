/* Read-only Delta Exchange API audit. No account access or order endpoints. */
"use strict";

const API = "https://api.india.delta.exchange/v2";
const now = Math.floor(Date.now() / 1000);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function get(path, params = {}) {
  const url = new URL(API + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { accept: "application/json" } });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body?.success) {
    throw new Error(path + " HTTP " + response.status + " " + JSON.stringify(body).slice(0, 250));
  }
  return body;
}

function inspectCandles(items, interval, requestedStart) {
  const rows = Array.isArray(items) ? items.map(c => ({
    time: Number(c.time), open: Number(c.open), high: Number(c.high),
    low: Number(c.low), close: Number(c.close), volume: Number(c.volume)
  })).sort((a,b) => a.time-b.time) : [];
  const valid = rows.filter(c =>
    [c.time,c.open,c.high,c.low,c.close].every(Number.isFinite) &&
    c.close > 0 && c.high >= Math.max(c.open,c.close,c.low) &&
    c.low <= Math.min(c.open,c.close,c.high)
  );
  const closed = valid.filter(c => c.time + interval <= now - (now % interval));
  const gaps = [];
  for (let i=1;i<closed.length;i++) {
    if (closed[i].time - closed[i-1].time > interval * 1.5) gaps.push(closed[i].time - closed[i-1].time);
  }
  const latest = closed.length ? closed[closed.length-1].time : null;
  return {
    returned: rows.length, valid: valid.length, closed: closed.length,
    latestClosedCandleUtc: latest ? new Date(latest*1000).toISOString() : null,
    ageSeconds: latest ? now-(latest+interval) : null,
    gapsOver1_5Intervals: gaps.length,
    firstCandleUtc: rows.length ? new Date(rows[0].time*1000).toISOString() : null,
    sufficientFor100: closed.length >= 100,
    requestedStartUtc: new Date(requestedStart*1000).toISOString()
  };
}

async function auditSymbol(symbol) {
  const report = { symbol, candles: {}, derivatives: {} };
  for (const [resolution, interval, count] of [["15m",900,200],["1h",3600,200],["4h",14400,200]]) {
    const start = now - interval * count;
    try {
      const data = await get("/history/candles", { resolution, symbol, start, end: now });
      report.candles[resolution] = inspectCandles(data.result, interval, start);
    } catch (e) { report.candles[resolution] = { error: e.message }; }
    await sleep(120);
  }

  try {
    const t = await get("/tickers/" + encodeURIComponent(symbol));
    const ticker = t.result || {};
    report.derivatives.ticker = {
      available: true,
      close: ticker.close ?? null,
      open_interest: ticker.open_interest ?? ticker.oi ?? null,
      funding_rate_raw: ticker.funding_rate ?? null,
      timestamp: ticker.timestamp ?? ticker.updated_at ?? null
    };
  } catch (e) { report.derivatives.ticker = { available: false, error: e.message }; }

  for (const [kind, prefix] of [["oi","OI:"],["funding","FUNDING:"]]) {
    const start = now - 7*86400;
    try {
      const data = await get("/history/candles", {
        resolution: "1h", symbol: prefix + symbol, start, end: now
      });
      const raw = Array.isArray(data.result) ? data.result : [];
      const closed = raw.filter(c => Number(c.time)+3600 <= now-(now%3600))
        .sort((a,b)=>Number(a.time)-Number(b.time));
      report.derivatives[kind] = {
        available: true, returned: raw.length, closed: closed.length,
        lastTwo: closed.slice(-2).map(c=>({
          time: Number(c.time), close: Number(c.close), volume: c.volume ?? null
        })),
        rawLatestClose: closed.length ? Number(closed[closed.length-1].close) : null
      };
    } catch (e) { report.derivatives[kind] = { available: false, error: e.message }; }
    await sleep(120);
  }
  return report;
}

async function main() {
  const productData = await get("/products", {
    contract_types: "perpetual_futures", states: "live", page_size: 500
  });
  const products = productData.result || [];
  const tickerData = await get("/tickers", { contract_types: "perpetual_futures" });
  const allowed = new Set(products.map(p=>p.symbol));
  const top = (tickerData.result || []).filter(t=>allowed.has(t.symbol))
    .map(t=>({symbol:t.symbol, turnover:Number(t.turnover_usd ?? t.turnover ?? 0)}))
    .filter(t=>Number.isFinite(t.turnover)&&t.turnover>0)
    .sort((a,b)=>b.turnover-a.turnover).slice(0,10);

  const symbols = [...new Set(["BTCUSD", ...top.map(x=>x.symbol)])];
  const results = [];
  for (const symbol of symbols) {
    console.log("Auditing", symbol);
    results.push(await auditSymbol(symbol));
    await sleep(250);
  }
  const summary = {
    generatedAt: new Date().toISOString(),
    endpoint: API,
    productsReturned: products.length,
    tickersReturned: (tickerData.result||[]).length,
    top10ByTurnover: top,
    results
  };
  console.log("DELTA_API_AUDIT_JSON_START");
  console.log(JSON.stringify(summary, null, 2));
  console.log("DELTA_API_AUDIT_JSON_END");
}
main().catch(error=>{ console.error(error); process.exitCode=1; });
