// Trigger audit after workflow registration.
// Finalization note: this is an independent historical research engine, not a replay of live hybrid-decision.js.
// BTCUSD-only historical 1H/30M/15M audit. Does not touch live signals or place orders.
const fs = require("node:fs");
const vm = require("node:vm");

async function main() {
  const context = {
    window: {},
    fetch: globalThis.fetch.bind(globalThis),
    URL, Date, Math, Number, String, Object, Array, Map, Set, Promise,
    Error, TypeError, JSON,
    setTimeout,
    console
  };
  vm.runInNewContext(fs.readFileSync("hybrid-backtest-engine-1h30m15m.js", "utf8"), context, {
    filename: "hybrid-backtest-engine-1h30m15m.js"
  });
  const engine = context.window.DeltaHybridBacktest;
  if (!engine) throw new Error("Hybrid backtest engine did not initialize");

  console.log("Fetching BTCUSD contract metadata and 365-day closed candles/OI...");
  const product = await engine.fetchProduct("BTCUSD");
  const data = await engine.load("BTCUSD");
  console.log("Data loaded:", JSON.stringify(data.quality));

  const report = await engine.run(
    data,
    product,
    { feePct: 0.10, slippageBps: 1, startCapital: 10000 },
    p => { if (p.percent === 0 || p.percent === 99) console.log(p.stage + " " + p.percent + "%"); }
  );

  const output = {
    auditType: "BTCUSD 1H/30M/15M historical research backtest",
    importantScope: "This validates hybrid-backtest-engine-1h30m15m.js rules, NOT the separate live hybrid-decision.js weighted composite. Do not interpret as proof of live engine accuracy.",
    testedAt: new Date().toISOString(),
    symbol: report.symbol,
    dataQuality: report.dataQuality,
    splitTime: report.splitTime,
    settings: report.settings,
    full: report.full,
    inSample: report.inSample,
    outOfSample: report.outOfSample,
    directional: report.directional,
    tradeAudit: report.tradeAudit,
    rejectedSetups: report.rejectedSetups,
    diagnostics: report.diagnostics,
    costScenarios: report.costScenarios,
    tradeLog: report.tradeLog
  };
  fs.writeFileSync("btc-hybrid-1h30m15m-audit.json", JSON.stringify(output, null, 2));
  console.log("AUDIT_SUMMARY " + JSON.stringify({
    symbol: output.symbol,
    dataQuality: output.dataQuality,
    splitTime: output.splitTime,
    full: output.full,
    inSample: output.inSample,
    outOfSample: output.outOfSample,
    directional: output.directional,
    tradeAudit: output.tradeAudit,
    rejectedSetups: output.rejectedSetups,
    diagnostics: output.diagnostics,
    costScenarios: output.costScenarios
  }));
  console.log("Full trade log saved to btc-hybrid-1h30m15m-audit.json");
}
main().catch(e => { console.error("BACKTEST_FAILED", e && e.stack || e); process.exitCode = 1; });
