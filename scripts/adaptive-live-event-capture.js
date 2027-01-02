"use strict";

const fs = require("node:fs");
const path = require("node:path");
const WebSocket = require("ws");
const { DeltaPublicMarketFeed } = require("./delta-public-market-feed");
const { buildEventFeatures } = require("./adaptive-event-features");
const { scoreSnapshot } = require("./adaptive-market-intelligence");

const API = "https://api.india.delta.exchange/v2";
const CAPTURE_SECONDS = Math.max(60, Math.min(300, Number(process.env.CAPTURE_SECONDS || 90)));
const MAX_SYMBOLS = 25;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function getJSON(url) {
  const response = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Delta REST HTTP " + response.status + " for " + url);
  const body = await response.json();
  if (!body || body.success !== true) throw new Error("Delta REST returned success=false for " + url);
  return body;
}

async function getAllLivePerpetualProducts() {
  const all = [];
  const seen = new Set();
  let after = null;
  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({
      contract_types: "perpetual_futures",
      states: "live",
      page_size: "500"
    });
    if (after) params.set("after", after);
    const response = await getJSON(API + "/products?" + params.toString());
    all.push(...(response.result || []).filter(p => p.symbol && p.state === "live"));
    const next = response.meta && response.meta.after;
    if (!next || seen.has(next)) break;
    seen.add(next);
    after = next;
  }
  return [...new Map(all.map(p => [p.symbol, p])).values()];
}

async function selectSymbols() {
  const [products, tickersResponse] = await Promise.all([
    getAllLivePerpetualProducts(),
    getJSON(API + "/tickers?contract_types=perpetual_futures")
  ]);
  const liveSymbols = new Set(products.map(p => p.symbol));
  const ranked = (tickersResponse.result || [])
    .filter(t => liveSymbols.has(t.symbol))
    .map(t => ({
      symbol: t.symbol,
      turnover: Number(t.turnover_usd || t.turnover || t.volume || 0)
    }))
    .filter(t => Number.isFinite(t.turnover) && t.turnover > 0)
    .sort((a, b) => b.turnover - a.turnover)
    .slice(0, MAX_SYMBOLS);
  if (ranked.length < 1) throw new Error("No live perpetual symbols matched product and ticker endpoints");
  return ranked;
}

(async () => {
  const startedAt = new Date().toISOString();
  const ranked = await selectSymbols();
  const symbols = ranked.map(x => x.symbol);
  const errors = [];
  const subscriptionAcks = [];
  let status = "starting";
  const feed = new DeltaPublicMarketFeed({
    WebSocket,
    symbols,
    maxEvents: 512,
    reconnectMs: 5000,
    onStatus: value => {
      status = value.status;
      if (value.status === "subscriptions_acknowledged") subscriptionAcks.push({ at: new Date().toISOString(), ...value });
      console.log("FEED_STATUS=" + JSON.stringify(value));
    },
    onError: value => { errors.push({ at: new Date().toISOString(), ...value }); console.error("FEED_ERROR=" + JSON.stringify(value)); }
  });

  feed.start();
  await sleep(CAPTURE_SECONDS * 1000);
  feed.stop();

  const nowMs = Date.now();
  const results = symbols.map(symbol => {
    const snapshot = feed.getSnapshot(symbol);
    const built = buildEventFeatures(snapshot, { nowMs });
    const decision = built.status === "READY"
      ? scoreSnapshot(built.snapshot, { nowMs })
      : { decision: "WAIT", reasons: [built.reason], executionAllowed: false, mode: "SHADOW_ONLY" };
    return {
      symbol,
      turnover: ranked.find(x => x.symbol === symbol).turnover,
      coverage: {
        trades: snapshot.trades.length,
        books: snapshot.books.length,
        tickerOi: snapshot.ticker.length,
        fundingPresent: Boolean(snapshot.funding),
        tradeSpanMs: snapshot.trades.length > 1 ? snapshot.trades.at(-1).timestampMs - snapshot.trades[0].timestampMs : 0,
        tickerSpanMs: snapshot.ticker.length > 1 ? snapshot.ticker.at(-1).timestampMs - snapshot.ticker[0].timestampMs : 0
      },
      featureStatus: built.status,
      featureReason: built.reason || null,
      features: built.snapshot ? built.snapshot.features : null,
      decision,
      rawEvents: snapshot
    };
  });

  const report = {
    engine: "adaptive-event-driven-v1",
    mode: "SHADOW_ONLY",
    executionAllowed: false,
    startedAt,
    completedAt: new Date().toISOString(),
    captureSeconds: CAPTURE_SECONDS,
    endpoint: "wss://public-socket.india.delta.exchange",
    symbols,
    feedFinalStatus: status,
    subscriptionAcks,
    connectionErrors: errors,
    summary: {
      symbolsRequested: symbols.length,
      symbolsWithTradeEvents: results.filter(x => x.coverage.trades > 0).length,
      symbolsWithOrderbookEvents: results.filter(x => x.coverage.books > 0).length,
      symbolsWithTickerOiEvents: results.filter(x => x.coverage.tickerOi > 0).length,
      symbolsWithFunding: results.filter(x => x.coverage.fundingPresent).length,
      featureReady: results.filter(x => x.featureStatus === "READY").length,
      long: results.filter(x => x.decision.decision === "LONG").length,
      short: results.filter(x => x.decision.decision === "SHORT").length,
      wait: results.filter(x => x.decision.decision === "WAIT").length
    },
    results
  };

  fs.mkdirSync("artifacts", { recursive: true });
  fs.writeFileSync(path.join("artifacts", "adaptive-live-event-capture.json"), JSON.stringify(report, null, 2));
  console.log("CAPTURE_SUMMARY=" + JSON.stringify(report.summary));
  if (report.summary.symbolsWithTradeEvents === 0 || report.summary.symbolsWithOrderbookEvents === 0 || report.summary.symbolsWithTickerOiEvents === 0) {
    process.exitCode = 1;
  }
})().catch(error => {
  console.error("CAPTURE_FATAL=" + (error.stack || error.message));
  fs.mkdirSync("artifacts", { recursive: true });
  fs.writeFileSync(path.join("artifacts", "adaptive-live-event-capture.json"), JSON.stringify({
    mode: "SHADOW_ONLY", executionAllowed: false, fatalError: error.message,
    completedAt: new Date().toISOString()
  }, null, 2));
  process.exitCode = 1;
});
