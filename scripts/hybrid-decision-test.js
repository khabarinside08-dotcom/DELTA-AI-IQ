const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const context = { window: {} };
vm.runInNewContext(fs.readFileSync("hybrid-decision.js", "utf8"), context);
const analyze = context.window.DeltaHybridDecision.analyze;

function fixture(side) {
  const bullish = side === "LONG";
  const trend = bullish ? "BULLISH" : "BEARISH";
  const event = bullish ? "BULLISH BOS" : "BEARISH BOS";
  return {
    signal: {
      side,
      bullishScore: bullish ? 80 : 20,
      bearishScore: bullish ? 20 : 80,
      entry: 100,
      stopLoss: bullish ? 98 : 102,
      targets: bullish ? [102, 104, 106] : [98, 96, 94]
    },
    oi: {
      interpretation: { bias: bullish ? "BULLISH CONFIRMATION" : "BEARISH CONFIRMATION" },
      alignment: { exactFourHourWindow: true },
      priceChangePercent: bullish ? 1 : -1,
      oiChangePercent: 1
    },
    mtf: {
      daily: { status: "READY", trend },
      fourHour: { status: "READY", trend },
      oneHour: { status: "READY", trend }
    },
    structure: { trend, event, liquidity: "NO CONFIRMED SWEEP" },
    entry: { status: "MOMENTUM CONFIRMED", grade: "BETTER", side }
  };
}

for (const side of ["LONG", "SHORT"]) {
  const f = fixture(side);
  const result = analyze(f.signal, f.oi, f.mtf, f.structure, f.entry);
  assert.equal(result.finalSide, side, side + " aligned fixture should approve");
  assert.ok(result.bullishScore <= 100 && result.bearishScore <= 100);
}

{
  const f = fixture("LONG");
  f.oi.alignment.exactFourHourWindow = false;
  assert.equal(analyze(f.signal, f.oi, f.mtf, f.structure, f.entry).finalSide, "WAIT",
    "missing aligned OI window must fail closed");
}
{
  const f = fixture("LONG");
  f.mtf.oneHour.trend = "BEARISH";
  assert.equal(analyze(f.signal, f.oi, f.mtf, f.structure, f.entry).finalSide, "WAIT",
    "conflicting higher timeframe must not approve");
}
{
  const f = fixture("LONG");
  f.structure.event = "NO CONFIRMED BOS";
  const result = analyze(f.signal, f.oi, f.mtf, f.structure, f.entry);
  assert.equal(result.finalSide, "WAIT", "matching structure trend without a confirmed BOS/CHoCH must remain WAIT");
  assert.equal(result.checks.matchingStructureTrend, true);
  assert.equal(result.checks.matchingStructureEvent, false);
}
{
  const f = fixture("SHORT");
  f.structure.event = "BULLISH BOS";
  assert.equal(analyze(f.signal, f.oi, f.mtf, f.structure, f.entry).finalSide, "WAIT",
    "opposing structure must not approve");
}
{
  const f = fixture("LONG");
  f.entry.grade = "LOW";
  assert.equal(analyze(f.signal, f.oi, f.mtf, f.structure, f.entry).finalSide, "WAIT",
    "low entry quality must not approve");
}


{
  const f = fixture("LONG");
  f.signal.side = "WAIT";
  f.signal.bullishScore = 40;
  f.signal.bearishScore = 35;
  const result = analyze(f.signal, f.oi, f.mtf, f.structure, null);
  assert.equal(result.finalSide, "WAIT", "15m WAIT must remain WAIT");
  assert.ok(!result.missing.includes("Entry quality unavailable"),
    "entry quality is not applicable when 15m has no directional setup");
}

console.log("Hybrid decision tests passed: LONG, SHORT, missing OI, conflicting MTF, structure trend/event separation, opposing structure, low entry quality.");
