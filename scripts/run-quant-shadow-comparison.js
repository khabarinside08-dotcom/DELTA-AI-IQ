"use strict";
const fs=require("node:fs");
const vm=require("node:vm");

async function main(){
 const context={window:{},fetch:globalThis.fetch.bind(globalThis),URL,Date,Math,Number,String,Object,Array,Map,Set,Promise,Error,TypeError,JSON,setTimeout,console};
 vm.runInNewContext(fs.readFileSync("hybrid-backtest-engine-1h30m15m.js","utf8"),context,{filename:"hybrid-backtest-engine-1h30m15m.js"});
 const engine=context.window.DeltaHybridBacktest;
 if(!engine)throw new Error("Historical engine failed to initialize");
 const symbol=process.env.SYMBOL||"BTCUSD";
 const product=await engine.fetchProduct(symbol);
 const data=await engine.load(symbol);
 // Shared raw candle/OI dataset is loaded once and reused by every variant.\n const variants=["BASELINE","KER","KER_OI_ENHANCED","KER_OI_ENHANCED_EV"];
 const reports=[];
 for(const variant of variants){
  console.log("Running shadow variant:",variant);
  const r=await engine.run(data,product,{feePct:0.10,slippageBps:1,startCapital:10000,variant},p=>{if(p.percent===0||p.percent===99)console.log(variant,p.stage,p.percent+"%");});
  reports.push({variant,full:r.full,inSample:r.inSample,outOfSample:r.outOfSample,directional:r.directional,diagnostics:r.diagnostics,rejectedSetups:r.rejectedSetups,tradeAudit:r.tradeAudit,costScenarios:r.costScenarios,settings:r.settings});
 }
 const report={auditType:"Historical shadow formula comparison",symbol,testedAt:new Date().toISOString(),dataQuality:data.quality,splitMethod:"chronological 70% in-sample / 30% out-of-sample",sharedData:true,variants:reports,limitations:["This research engine is distinct from the live hybrid-decision.js engine.","KER threshold 0.35 and incremental OI magnitude threshold 0.10% are exploratory fixed values, not optimized or validated thresholds.","EV uses only prior closed trades within each simulation; EV filter is inactive until 30 prior trades.","Funding is excluded by the underlying engine pending verified funding semantics.","NATR risk-management variant is not included in this comparison and requires a separate test."]};
 fs.writeFileSync("quant-shadow-comparison.json",JSON.stringify(report,null,2));
 console.log("SHADOW_COMPARISON_SUMMARY "+JSON.stringify({symbol,dataQuality:report.dataQuality,variants:reports.map(x=>({variant:x.variant,full:x.full,outOfSample:x.outOfSample,diagnostics:x.diagnostics.full}))}));
}
main().catch(e=>{console.error("SHADOW_COMPARISON_FAILED",e&&e.stack||e);process.exitCode=1;});
