const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx={window:{DeltaSignalEngine:{calculateRiskPlan:(c,s,p,a)=>({stopLoss:p-a,risk:a,targets:[p+a,p+2*a,p+3*a],riskReward:[1,2,3]})}}};
vm.runInNewContext(fs.readFileSync("hybrid-intelligence.js","utf8"),ctx);
const candles=[];let p=100;for(let i=0;i<96;i++){const o=p;p+=.12;candles.push({time:1700000000+i*900,open:o,high:p+.2,low:o-.1,close:p,volume:i===95?2500:1000})}
const base={symbol:"TEST",side:"LONG",score:80,entry:p,indicators:{sma24h:p-2,ema20:p-1,ema50:p-2,supertrend:{trend:"BULLISH"},rsi14:60,macd:{histogram:1},adx14:30,atr14:1,vwap24h:p-1}};
const result=ctx.window.DeltaHybridIntelligence.evaluate(candles,base,{oiChangePercent:2,priceChangePercent:1,fundingRate:.0001});
assert.equal(result.model,"HYBRID_FINAL_24H_96");assert.equal(result.side,"LONG");assert.equal(result.hybridMetrics.candles,96);assert.equal(result.hybridMetrics.timeframe,"15m");
assert.ok(result.score>=0&&result.score<=100);assert.ok(result.longScore>result.shortScore);assert.equal(result.stopLoss,p-1);assert.equal(result.targets.length,3);
assert.equal(result.fundingContext.warning,false);
assert.throws(()=>ctx.window.DeltaHybridIntelligence.evaluate(candles.slice(1),base,null),/Exactly 96 closed 15m candles/);
const missingOI=ctx.window.DeltaHybridIntelligence.evaluate(candles,base,null);assert.equal(missingOI.hybridMetrics.coveragePercent,90);assert.equal(missingOI.side,"LONG");
console.log("Hybrid Intelligence 24H tests passed.");