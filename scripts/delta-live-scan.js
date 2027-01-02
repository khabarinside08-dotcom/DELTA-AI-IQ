/* Live Delta Exchange scan validation — read-only, no order execution. */
"use strict";
const fs = require("node:fs");
const path = require("node:path");
global.window = globalThis;
require("../signal-engine.js");
require("../oi-funding.js");
require("../multi-timeframe.js");
require("../market-structure.js");
require("../entry-quality.js");
require("../hybrid-decision.js");

const API = "https://api.india.delta.exchange/v2";
const TIMEOUT_MS = 20000;
const MAX_CONTRACTS = 25;
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getJSON(url) {
  let lastError;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, { signal: controller.signal, headers: { "Accept": "application/json" } });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const json = await response.json();
      if (!json || json.success !== true) throw new Error("Delta API success=false");
      return json;
    } catch (error) {
      lastError = error;
      if (attempt === 0) await sleep(800);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function getProducts() {
  const all = [];
  const seen = new Set();
  let after = null;
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ contract_types: "perpetual_futures", states: "live", page_size: "500" });
    if (after) qs.set("after", after);
    const data = await getJSON(API + "/products?" + qs);
    all.push(...(data.result || []).filter(x => x.symbol));
    const next = data.meta && data.meta.after;
    if (!next || seen.has(next)) break;
    seen.add(next);
    after = next;
  }
  return [...new Map(all.map(x => [x.symbol, x])).values()];
}

async function analyzeContract(contract) {
  const started = Date.now();
  const [signalR, oiR, mtfR] = await Promise.allSettled([
    window.DeltaSignalEngine.getSignal(contract.symbol),
    window.DeltaOIFunding.getAnalysis(contract.symbol),
    window.DeltaMultiTimeframe.analyze(contract.symbol)
  ]);
  const signal = signalR.status === "fulfilled" ? signalR.value : null;
  const oi = oiR.status === "fulfilled" ? oiR.value : null;
  const mtf = mtfR.status === "fulfilled" ? mtfR.value : null;
  let structure = null, entry = null, candleError = null;
  try {
    const candles = await window.DeltaSignalEngine.getCandles(contract.symbol);
    structure = window.DeltaMarketStructure.analyze(candles);
    entry = window.DeltaEntryQuality.analyze(signal, candles, mtf, structure);
  } catch (e) { candleError = e.message; }
  let hybrid = null;
  if (signal) hybrid = window.DeltaHybridDecision.analyze(signal, oi, mtf, structure, entry);
  const errors = [];
  if (signalR.status === "rejected") errors.push("15m: " + signalR.reason.message);
  if (oiR.status === "rejected") errors.push("OI: " + oiR.reason.message);
  if (mtfR.status === "rejected") errors.push("MTF: " + mtfR.reason.message);
  if (candleError) errors.push("Structure/entry: " + candleError);
  return {
    symbol: contract.symbol, turnover: contract.turnover,
    technicalSide: signal?.side || "ERROR",
    finalSide: hybrid?.finalSide || "ERROR",
    bullishEvidence: hybrid?.bullishScore ?? null,
    bearishEvidence: hybrid?.bearishScore ?? null,
    scoreGap: hybrid?.scoreGap ?? null,
    mtf: mtf ? { daily: mtf.daily.trend, fourHour: mtf.fourHour.trend, oneHour: mtf.oneHour.trend } : null,
    oi: oi ? { bias: oi.interpretation.bias, exactFourHourWindow: oi.alignment.exactFourHourWindow } : null,
    entryGrade: entry?.grade || "UNAVAILABLE",
    entryDiagnostics: entry ? {
      status: entry.status, reason: entry.reason, distanceATR: entry.distanceATR,
      rsiExtreme: entry.rsiExtreme, mtfAligned: entry.mtfAligned,
      structureAligned: entry.structureAligned, candleAligned: entry.candleAligned,
      breakout: entry.breakout
    } : null,
    structure: structure ? {
      trend: structure.trend, event: structure.event, liquidity: structure.liquidity
    } : null,
    hybridChecks: hybrid?.checks || null,
    hybridReasons: hybrid?.reasons || [],
    errors, elapsedMs: Date.now() - started
  };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      out[i] = await fn(items[i]);
      console.log("Scanned " + (i + 1) + "/" + items.length + ": " + out[i].symbol + " => " + out[i].finalSide);
      await sleep(250);
    }
  }));
  return out;
}

(async () => {
  const startedAt = new Date().toISOString();
  const report = { startedAt, api: API, maxContracts: MAX_CONTRACTS, products: 0, tickers: 0, matched: 0, candidates: 0, results: [], summary: null };
  try {
    const products = await getProducts();
    report.products = products.length;
    const tickerData = await getJSON(API + "/tickers?contract_types=perpetual_futures");
    const tickers = tickerData.result || [];
    report.tickers = tickers.length;
    const allowed = new Set(products.map(x => x.symbol));
    const candidates = tickers.filter(x => allowed.has(x.symbol))
      .map(x => ({ symbol: x.symbol, turnover: Number(x.turnover_usd || x.turnover || x.volume || 0) }))
      .filter(x => Number.isFinite(x.turnover) && x.turnover > 0)
      .sort((a,b) => b.turnover - a.turnover)
      .slice(0, MAX_CONTRACTS);
    report.matched = tickers.filter(x => allowed.has(x.symbol)).length;
    report.candidates = candidates.length;
    if (!candidates.length) throw new Error("No matched live perpetual tickers");
    report.results = await mapLimit(candidates, 2, analyzeContract);
    const count = side => report.results.filter(x => x.finalSide === side).length;
    report.summary = {
      successful: report.results.filter(x => x.finalSide !== "ERROR").length,
      failed: count("ERROR"), long: count("LONG"), short: count("SHORT"), wait: count("WAIT"),
      errors: report.results.reduce((n,x) => n + x.errors.length, 0),
      averageElapsedMs: Math.round(report.results.reduce((n,x) => n + x.elapsedMs, 0) / report.results.length)
    };
  } catch (e) {
    report.fatalError = e.message;
  }
  // Diagnostic-only WAIT rejection audit. Does not alter decisions or thresholds.
  if (report.results.length) {
    const waits = report.results.filter(x => x.finalSide === "WAIT");
    const reasonCounts = {};
    for (const row of waits) {
      for (const reason of row.hybridReasons || []) reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    }
    const checkCounts = {};
    for (const key of ["allCriticalReady", "matchingTechnical", "matchingMTF", "matchingStructure", "matchingOI"]) {
      checkCounts[key] = waits.filter(x => x.hybridChecks && x.hybridChecks[key] === true).length;
    }
    report.waitAudit = {
      scope: "single live snapshot; diagnostics only; not a backtest",
      waitCount: waits.length,
      reasonCounts: Object.entries(reasonCounts).sort((a,b) => b[1]-a[1]).map(([reason,count]) => ({reason,count})),
      gatePassCounts: checkCounts,
      symbols: waits.map(x => ({
        symbol:x.symbol, technicalSide:x.technicalSide,
        bullishEvidence:x.bullishEvidence, bearishEvidence:x.bearishEvidence, scoreGap:x.scoreGap,
        mtf:x.mtf, oi:x.oi, structure:x.structure, entryGrade:x.entryGrade,
        entryDiagnostics:x.entryDiagnostics, checks:x.hybridChecks, reasons:x.hybridReasons, errors:x.errors
      }))
    };
    console.log("WAIT_REJECTION_AUDIT=" + JSON.stringify(report.waitAudit));
  }
  report.completedAt = new Date().toISOString();
  fs.mkdirSync("artifacts", { recursive: true });
  fs.writeFileSync(path.join("artifacts", "delta-live-scan-report.json"), JSON.stringify(report, null, 2));
  console.log("LIVE_SCAN_REPORT=" + JSON.stringify(report.summary || { fatalError: report.fatalError }));
  if (process.env.GITHUB_STEP_SUMMARY) {
    const lines = [
      "# Delta AI IQ — Live Scan Validation",
      "",
      "- Started: " + report.startedAt,
      "- Completed: " + report.completedAt,
      "- Live products: " + report.products,
      "- Perpetual tickers: " + report.tickers,
      "- Product/ticker matches: " + report.matched,
      "- Contracts scanned: " + report.candidates,
      "",
      "## Result",
      "",
      report.summary
        ? "| Successful | Failed | LONG | SHORT | WAIT | Input errors | Avg ms |\\n|---:|---:|---:|---:|---:|---:|---:|\\n| " +
          [report.summary.successful, report.summary.failed, report.summary.long, report.summary.short, report.summary.wait, report.summary.errors, report.summary.averageElapsedMs].join(" | ") + " |"
        : "Fatal error: " + report.fatalError,
      "",
      "## Contract details",
      "",
      "| Symbol | Final | Technical | Bull | Bear | Gap | 1D | 4H | 1H | OI bias | OI window | Entry | Errors |",
      "|---|---|---|---:|---:|---:|---|---|---|---|---|---|---|",
      ...report.results.map(x => "| " + [x.symbol, x.finalSide, x.technicalSide, x.bullishEvidence ?? "-", x.bearishEvidence ?? "-", x.scoreGap ?? "-", x.mtf?.daily ?? "-", x.mtf?.fourHour ?? "-", x.mtf?.oneHour ?? "-", x.oi?.bias ?? "-", x.oi?.exactFourHourWindow ?? "-", x.entryGrade, x.errors.join("; ") || "-"].join(" | ") + " |"),
      "",
      "Evidence scores are not win probabilities. Read-only scan; no orders placed.",
      ""
    ];
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\\n"));
  }
  if (report.fatalError || !report.summary || report.summary.successful === 0) process.exitCode = 1;
})();
