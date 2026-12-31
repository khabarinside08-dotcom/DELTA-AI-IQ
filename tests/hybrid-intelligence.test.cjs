const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const ctx={window:{DeltaSignalEngine:{calculateRiskPlan:(c,s,p,a)=>({stopLoss:p-a,risk:a,targets:[p+a,p+2*a,p+3*a],riskReward:[1,2,3]})}}};
vm.runInNewContext(fs.readFileSync("hybrid-intelligence.js","utf8"),ctx);
const candles=[];let p=100;for(let n=0;n<260;n++){const o=p;p+=.12;candles.push({time:1700000000+n*900,open:o,high:p+.2,low:o-.1,close:p,volume:n>240?2000:1000})}
const base={symbol:"TEST",side:"LONG",score:80,entry:p,indicators:{ema20:p-1,ema50:p-2,ema200:p-3,supertrend:{trend:"BULLISH"},rsi14:60,macd:{histogram:1},adx14:30,atr14:1,vwap24h:p-1}};
const result=ctx.window.DeltaHybridIntelligence.evaluate(candles,base,{oiChangePercent:2,priceChangePercent:1,fundingRate:.0001},{oneHour:{trend:"BULLISH"},fourHour:{trend:"BULLISH"}});
assert.equal(result.model,"HYBRID_QUANT_SMC_V2");assert.equal(result.scoreBreakdown.reduce((a,x)=>a+x.weight,0),100);assert.ok(result.score>=0&&result.score<=100);assert.equal(result.bullishPercent+result.bearishPercent,100);
const missing=ctx.window.DeltaHybridIntelligence.evaluate(candles,base,null,{oneHour:{trend:"UNAVAILABLE"},fourHour:{trend:"UNAVAILABLE"}});assert.equal(missing.side,"WAIT");
console.log("Hybrid Quant SMC tests passed.");