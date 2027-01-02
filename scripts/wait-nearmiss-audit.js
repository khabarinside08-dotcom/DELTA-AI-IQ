/* DELTA AI IQ — Historical WAIT Near-Miss Audit
 * Evaluates one frozen live-scan snapshot against the next 4 hours of closed 15m candles.
 * Diagnostic only: no live decision/threshold changes and no trade execution.
 */
"use strict";
const fs=require("node:fs");
const path=require("node:path");
const API="https://api.india.delta.exchange/v2";
const INPUT=path.join(__dirname,"..","data","wait-nearmiss-snapshot.json");
const OUT=path.join(process.cwd(),"artifacts","wait-nearmiss-audit.json");
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function candles(symbol,start,end){
 const u=new URL(API+"/history/candles");
 for(const [k,v] of Object.entries({resolution:"15m",symbol,start:String(start),end:String(end)}))u.searchParams.set(k,v);
 let last;
 for(let attempt=0;attempt<3;attempt++){
  try{
   const res=await fetch(u,{headers:{"accept":"application/json"}});
   if(!res.ok)throw Error("HTTP "+res.status);
   const j=await res.json();
   if(j.success!==true||!Array.isArray(j.result))throw Error("Invalid Delta candle response");
   return j.result.map(x=>({time:Number(x.time),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close)}))
    .filter(x=>Object.values(x).every(Number.isFinite)&&x.close>0&&x.high>=Math.max(x.open,x.close,x.low)&&x.low<=Math.min(x.open,x.close,x.high))
    .sort((a,b)=>a.time-b.time);
  }catch(e){last=e;if(attempt<2)await sleep(500*(attempt+1));}
 }
 throw last||Error("Candle request failed");
}
function atr14(a){
 const tr=[];
 for(let i=1;i<a.length;i++){const c=a[i],p=a[i-1];tr.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));}
 if(tr.length<14)return null;
 return tr.slice(-14).reduce((s,x)=>s+x,0)/14;
}
function evaluate(row,a,entryTime,snapshotMs,horizonMs,barrier){
 const prior=a.filter(x=>x.time*1000<entryTime);
 const future=a.filter(x=>x.time*1000>=entryTime&&x.time*1000<entryTime+horizonMs);
 if(prior.length<16)return {symbol:row.symbol,status:"INSUFFICIENT_PRE_ENTRY_CANDLES",priorCandles:prior.length};
 if(future.length<Math.ceil(horizonMs/900000))return {symbol:row.symbol,status:"HORIZON_NOT_MATURE",futureCandles:future.length};
 const atr=atr14(prior.slice(-15));
 if(!Number.isFinite(atr)||atr<=0)return {symbol:row.symbol,status:"INVALID_ATR"};
 const entry=future[0].open;
 const bias=row.technicalSide==="LONG"||row.technicalSide==="SHORT"?row.technicalSide:
  row.bullishScore>row.bearishScore?"LONG":row.bearishScore>row.bullishScore?"SHORT":"NONE";
 if(bias==="NONE")return {symbol:row.symbol,status:"NO_DIRECTIONAL_BIAS",entry,atr};
 const sign=bias==="LONG"?1:-1,target=entry+sign*barrier*atr,stop=entry-sign*barrier*atr;
 let first="OPEN",firstAt=null,ambiguous=false;
 let mfe=0,mae=0;
 for(const c of future){
  const fav=bias==="LONG"?(c.high-entry):(entry-c.low);
  const adv=bias==="LONG"?(entry-c.low):(c.high-entry);
  mfe=Math.max(mfe,fav/atr);mae=Math.max(mae,adv/atr);
  const hitTarget=bias==="LONG"?c.high>=target:c.low<=target;
  const hitStop=bias==="LONG"?c.low<=stop:c.high>=stop;
  if(hitTarget&&hitStop){first="AMBIGUOUS_SAME_CANDLE";firstAt=c.time;ambiguous=true;break;}
  if(hitTarget){first="TARGET_FIRST";firstAt=c.time;break;}
  if(hitStop){first="STOP_FIRST";firstAt=c.time;break;}
 }
 const last=future[future.length-1],closeMove=sign*(last.close-entry)/atr;
 return {symbol:row.symbol,status:"EVALUATED",technicalSide:row.technicalSide,bias,
  decisionClass:row.technicalSide==="WAIT"?"WAIT":"TECHNICAL_DIRECTIONAL",
  nearMissCandidate:row.technicalSide==="WAIT",
  bullishScore:row.bullishScore,bearishScore:row.bearishScore,
  entryTime:new Date(entryTime).toISOString(),entry,atr,barrierATR:barrier,
  horizonHours:horizonMs/3600000,futureCandles:future.length,
  firstBarrier:first,firstBarrierTime:firstAt?new Date(firstAt*1000).toISOString():null,
  ambiguous,mfeATR:Number(mfe.toFixed(3)),maeATR:Number(mae.toFixed(3)),
  directionalCloseReturnATR:Number(closeMove.toFixed(3))};
}
(async()=>{
 const input=JSON.parse(fs.readFileSync(INPUT,"utf8"));
 const snapshotMs=Date.parse(input.snapshotAt);
 if(!Number.isFinite(snapshotMs))throw Error("Invalid snapshotAt");
 const interval=900,entryTime=Math.ceil(snapshotMs/900000)*900000;
 const horizonMs=input.horizonHours*3600000,barrier=input.barrierATR;
 const start=Math.floor(snapshotMs/1000)-20*interval;
 const end=Math.ceil((entryTime+horizonMs)/1000)+interval;
 const results=[];
 for(const row of input.rows){
  try{const a=await candles(row.symbol,start,end);results.push(evaluate(row,a,entryTime,snapshotMs,horizonMs,barrier));}
  catch(e){results.push({symbol:row.symbol,status:"API_ERROR",error:String(e.message||e)});}
  await sleep(120);
 }
 const evaluated=results.filter(x=>x.status==="EVALUATED");
 const count=(xs,k)=>xs.filter(x=>x.firstBarrier===k).length;
 const waitRows=evaluated.filter(x=>x.decisionClass==="WAIT");
 const technicalDirectional=evaluated.filter(x=>x.decisionClass==="TECHNICAL_DIRECTIONAL");
 const summary={
  symbols:input.rows.length,evaluated:evaluated.length,apiErrors:results.filter(x=>x.status==="API_ERROR").length,
  immature:results.filter(x=>x.status==="HORIZON_NOT_MATURE").length,
  waitDecisions:waitRows.length,
  waitTargetFirst:count(waitRows,"TARGET_FIRST"),waitStopFirst:count(waitRows,"STOP_FIRST"),
  waitAmbiguous:count(waitRows,"AMBIGUOUS_SAME_CANDLE"),waitOpenAtHorizon:count(waitRows,"OPEN"),
  technicalDirectionalDecisions:technicalDirectional.length,
  technicalTargetFirst:count(technicalDirectional,"TARGET_FIRST"),technicalStopFirst:count(technicalDirectional,"STOP_FIRST"),
  allDirectionalTargetFirst:count(evaluated,"TARGET_FIRST"),allDirectionalStopFirst:count(evaluated,"STOP_FIRST"),
  ambiguous:count(evaluated,"AMBIGUOUS_SAME_CANDLE"),openAtHorizon:count(evaluated,"OPEN"),
  note:"Single-snapshot diagnostic, not a statistically valid backtest. WAIT decisions are evaluated separately using the larger hybrid evidence score as diagnostic bias; technical LONG/SHORT decisions use their technical side. Entry is next 15m candle open. Equal +/-1.5 ATR barriers; same-candle dual hits are ambiguous. No fees/slippage are applied; this is a path/missed-move audit, not strategy P&L."
 };
 fs.mkdirSync(path.dirname(OUT),{recursive:true});
 fs.writeFileSync(OUT,JSON.stringify({generatedAt:new Date().toISOString(),snapshotAt:input.snapshotAt,method:{entry:"next 15m candle open",horizonHours:input.horizonHours,barrierATR:barrier},summary,results},null,2));
 console.log(JSON.stringify({summary,output:OUT},null,2));
 if(evaluated.length===0)process.exitCode=1;
})();
