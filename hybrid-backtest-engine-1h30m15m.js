/* DELTA AI IQ — Historical Hybrid Backtest v2.0 — validation audit
 * Causal multi-timeframe alignment: only higher-timeframe bars closed by the 15m decision close.
 * OI is exact-timestamp aligned to closed hourly price candles; funding excluded until units verified.
 * BTCUSD-only contract sizing; no live signal/order path is touched.
 */
(function(){
"use strict";
const API="https://api.india.delta.exchange/v2";
const SEC={ "15m":900,"30m":1800,"1h":3600 };
const LOOKBACK_DAYS=365, CHUNK_BARS=1800, WARMUP=120, MAX_HOLD=32, RISK_PCT=1;
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function roundToTick(price,tick,mode){
 if(!(tick>0)||!Number.isFinite(price))return price;
 const units=price/tick,eps=1e-10;
 const n=mode==="ceil"?Math.ceil(units-eps):mode==="floor"?Math.floor(units+eps):Math.round(units);
 return +(n*tick).toFixed(Math.min(12,Math.max(0,Math.ceil(-Math.log10(tick))+2)));
}
function ema(values,p){if(values.length<p)return NaN;let x=avg(values.slice(0,p)),k=2/(p+1);for(let i=p;i<values.length;i++)x=values[i]*k+ x*(1-k);return x;}
function rsi(values,p=14){if(values.length<=p)return NaN;let g=0,l=0;for(let i=1;i<=p;i++){let d=values[i]-values[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=p;l/=p;for(let i=p+1;i<values.length;i++){let d=values[i]-values[i-1];g=(g*(p-1)+Math.max(d,0))/p;l=(l*(p-1)+Math.max(-d,0))/p;}return l===0?(g===0?50:100):100-100/(1+g/l);}
function atr(c,p=14){if(c.length<=p)return NaN;let tr=[];for(let i=1;i<c.length;i++){let x=c[i],q=c[i-1];tr.push(Math.max(x.high-x.low,Math.abs(x.high-q.close),Math.abs(x.low-q.close)));}return avg(tr.slice(-p));}
function normalize(rows,tf,now){
 const sec=SEC[tf],boundary=Math.floor(now/sec)*sec,map=new Map();let invalid=0,duplicates=0;
 for(const x of rows||[]){const c={time:Number(x.time),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close),volume:Number(x.volume)||0};
  if(!Number.isFinite(c.time)||![c.open,c.high,c.low,c.close].every(Number.isFinite)||c.close<=0||c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high)){invalid++;continue;}
  if(c.time+sec>boundary)continue;if(map.has(c.time))duplicates++;map.set(c.time,c);
 }
 return {candles:[...map.values()].sort((a,b)=>a.time-b.time),invalid,duplicates};
}
async function fetchRows(symbol,tf,start,end){
 const step=SEC[tf],chunkSeconds=step*CHUNK_BARS,parts=[];
 for(let from=start;from<end;from+=chunkSeconds){
  const to=Math.min(end,from+chunkSeconds),u=new URL(API+"/history/candles");
  Object.entries({resolution:tf,symbol,start:from,end:to}).forEach(([k,v])=>u.searchParams.set(k,String(v)));
  const r=await fetch(u.toString(),{cache:"no-store"});if(!r.ok)throw Error(tf+" "+symbol+" API HTTP "+r.status);
  const j=await r.json();if(!j||j.success!==true||!Array.isArray(j.result))throw Error("Invalid "+tf+" response for "+symbol);
  parts.push(...j.result);
 }
 return parts;
}
async function fetchProduct(symbol){
 const r=await fetch(API+"/products/"+encodeURIComponent(symbol),{cache:"no-store"});if(!r.ok)throw Error("Product API HTTP "+r.status);
 const j=await r.json();if(!j.success||!j.result||j.result.symbol!==symbol)throw Error("Contract specification unavailable");
 const p=j.result;return {symbol:p.symbol,description:p.description||"",contractType:p.contract_type,notionalType:p.notional_type,contractValue:Number(p.contract_value),contractUnitCurrency:p.contract_unit_currency,quotingAsset:p.quoting_asset?.symbol,settlingAsset:p.settling_asset?.symbol,isQuanto:!!p.is_quanto,tickSize:Number(p.tick_size),takerCommissionRate:Number(p.taker_commission_rate),positionSizeLimit:Number(p.position_size_limit),positionNotionalLimit:Number(p.position_notional_limit),state:p.state,tradingStatus:p.trading_status};
}
async function load(symbol){
 const now=Math.floor(Date.now()/1000),end=now,start=end-LOOKBACK_DAYS*86400;
 const [p15,p30,p1h,oi]=await Promise.all([fetchRows(symbol,"15m",start,end),fetchRows(symbol,"30m",start,end),fetchRows(symbol,"1h",start,end),fetchRows("OI:"+symbol,"1h",start,end)]); const a15=normalize(p15,"15m",now),a30=normalize(p30,"30m",now),a1h=normalize(p1h,"1h",now),ao=normalize(oi,"1h",now);
 if(a15.candles.length<300)throw Error("15m closed history insufficient: "+a15.candles.length);
 for(const [tf,x] of [["30m",a30],["1h",a1h]])if(x.candles.length<100)throw Error(tf+" closed history insufficient: "+x.candles.length+" / 100");
 if(ao.candles.length<20)throw Error("Aligned OI history insufficient: "+ao.candles.length);
 const oiMap=new Map(ao.candles.map(x=>[x.time,x.close]));
 const hourlyAligned=a1h.candles.filter(x=>oiMap.has(x.time)).map(x=>({time:x.time,price:x.close,oi:oiMap.get(x.time)})).filter(x=>x.oi>0);
 const gaps={};for(const [tf,x] of [["15m",a15.candles],["30m",a30.candles],["1h",a1h.candles]]){let n=0;for(let i=1;i<x.length;i++)if(x[i].time-x[i-1].time>SEC[tf])n++;gaps[tf]=n;}
 return {symbol,now,c15:a15.candles,c30:a30.candles,c1h:a1h.candles,oi:hourlyAligned,quality:{lookbackDays:LOOKBACK_DAYS,closed15m:a15.candles.length,closed30m:a30.candles.length,closed1h:a1h.candles.length,oiAlignedHourly:hourlyAligned.length,invalidRows:a15.invalid+a30.invalid+a1h.invalid+ao.invalid,duplicates:a15.duplicates+a30.duplicates+a1h.duplicates+ao.duplicates,gaps,first15m:new Date(a15.candles[0].time*1000).toISOString(),last15m:new Date(a15.candles.at(-1).time*1000).toISOString()}};
}
function upperBound(candles,cutoff){
 let lo=0,hi=candles.length;
 while(lo<hi){const mid=(lo+hi)>>1;if(candles[mid].time<=cutoff)lo=mid+1;else hi=mid;}
 return lo;
}
function trendAt(candles,decisionClose,tf){
 const sec=SEC[tf],count=upperBound(candles,decisionClose-sec);if(count<100)return {trend:"UNAVAILABLE",count};
 const x=candles.slice(Math.max(0,count-220),count),v=x.map(z=>z.close),e20=ema(v,20),e50=ema(v,50),e100=ema(v,100),rv=rsi(v),price=v.at(-1);
 let trend="NEUTRAL";if(price>e20&&e20>e50&&e50>e100&&rv>=50)trend="BULLISH";else if(price<e20&&e20<e50&&e50<e100&&rv<=50)trend="BEARISH";
 return {trend,price,ema20:e20,ema50:e50,ema100:e100,rsi:rv,count,time:x.at(-1).time};
}
function oiAt(rows,decisionClose){
 const count=upperBound(rows,decisionClose-SEC["1h"]);if(!count)return {bias:"UNAVAILABLE"};
 const last=rows[count-1],prevTime=last.time-4*SEC["1h"];
 let lo=0,hi=count;
 while(lo<hi){const mid=(lo+hi)>>1;if(rows[mid].time<prevTime)lo=mid+1;else hi=mid;}
 const prev=rows[lo];if(!prev||prev.time!==prevTime)return {bias:"UNAVAILABLE"};
 const pc=(last.price-prev.price)/Math.abs(prev.price)*100,oc=(last.oi-prev.oi)/Math.abs(prev.oi)*100;
 let bias="NEUTRAL";if(pc>0&&oc>0)bias="BULLISH";else if(pc<0&&oc>0)bias="BEARISH";
 return {bias,priceChangePct:pc,oiChangePct:oc,time:last.time,alignedHours:5};
}
function pivots(c,i){
 const hs=[],ls=[],start=Math.max(2,i-300);for(let k=start;k<=i-2;k++){const x=c[k];
  if(x.high>c[k-1].high&&x.high>c[k-2].high&&x.high>=c[k+1].high&&x.high>=c[k+2].high)hs.push({index:k,price:x.high});
  if(x.low<c[k-1].low&&x.low<c[k-2].low&&x.low<=c[k+1].low&&x.low<=c[k+2].low)ls.push({index:k,price:x.low});
 }
 return {high:hs.at(-1)||null,low:ls.at(-1)||null};
}
function buildSignal(data,i){
 const c=data.c15,cur=c[i],decisionClose=cur.time+SEC["15m"];
 const thirty=trendAt(data.c30,decisionClose,"30m"),hour=trendAt(data.c1h,decisionClose,"1h");
 const oi=oiAt(data.oi,decisionClose),slice=c.slice(0,i+1),v=slice.map(x=>x.close),e20=ema(v.slice(-120),20),e50=ema(v.slice(-120),50),rv=rsi(v.slice(-120)),av=atr(slice.slice(-30));
 if(![e20,e50,rv,av].every(Number.isFinite)||av<=0)return null;
 const sw=pivots(c,i),prev=c[i-1];
 // Require a fresh close-through of the latest confirmed swing; do not reuse an old breakout.
 const longBreak=!!sw.high&&prev.close<=sw.high.price&&cur.close>sw.high.price;
 const shortBreak=!!sw.low&&prev.close>=sw.low.price&&cur.close<sw.low.price;
 const bullishHTF=[hour,thirty].every(x=>x.trend==="BULLISH"),bearishHTF=[hour,thirty].every(x=>x.trend==="BEARISH");
 const longTrigger=longBreak&&cur.close>cur.open&&cur.close>e20&&e20>e50&&rv>50&&rv<72;
 const shortTrigger=shortBreak&&cur.close<cur.open&&cur.close<e20&&e20<e50&&rv<50&&rv>28;
 let side="WAIT",reason="No confirmed 15m structure breakout with aligned filters.";
 if(bullishHTF&&oi.bias==="BULLISH"&&longTrigger){side="LONG";reason="1H/30M bullish, aligned 4h price/OI expansion and confirmed 15m bullish BOS.";}
 else if(bearishHTF&&oi.bias==="BEARISH"&&shortTrigger){side="SHORT";reason="1H/30M bearish, aligned 4h price/OI expansion and confirmed 15m bearish BOS.";}
 return {side,reason,atr:av,rsi:rv,ema20:e20,ema50:e50,sw,oi,thirty,hour,bullishHTF,bearishHTF,longTrigger,shortTrigger,time:cur.time};
}
function makeTrade(c,i,s,product,equity,feePct,slipBps,rangeEnd){
 const entryRaw=c[i+1].open,long=s.side==="LONG",atr=s.atr;
 const buffer=atr*0.15;
 let stop=long?s.sw.low?.price-buffer:s.sw.high?.price+buffer;
 if(!Number.isFinite(stop))return null;
 const slip=slipBps/10000,entry=long?entryRaw*(1+slip):entryRaw*(1-slip);
 // Round protective levels away from the market before sizing risk.
 stop=roundToTick(stop,product.tickSize,long?"floor":"ceil");
 const rawRisk=long?entry-stop:stop-entry;
 if(!(rawRisk>0)||rawRisk>atr*3)return null;
 const riskBudget=equity*RISK_PCT/100,unitRisk=product.contractValue*rawRisk;
 let qty=Math.floor(riskBudget/unitRisk);
 if(product.positionSizeLimit>0)qty=Math.min(qty,Math.floor(product.positionSizeLimit));
 if(product.positionNotionalLimit>0)qty=Math.min(qty,Math.floor(product.positionNotionalLimit/(product.contractValue*entryRaw)));
 if(qty<1)return null;
 const risk=long?entry-stop:stop-entry;if(!(risk>0))return null;
 // Round target outward to the next valid exchange tick.
 const target=roundToTick(long?entry+risk*1.5:entry-risk*1.5,product.tickSize,long?"ceil":"floor");
 const end=Math.min(c.length-1,rangeEnd-1,i+MAX_HOLD);let exit=c[end].close,reason="TIME",exitIndex=end;
 for(let j=i+1;j<=end;j++){const x=c[j];
  if(long?x.open<=stop:x.open>=stop){exit=x.open;reason="SL_GAP";exitIndex=j;break;}
  if(long?x.open>=target:x.open<=target){exit=x.open;reason="TP_GAP";exitIndex=j;break;}
  if(long?x.low<=stop:x.high>=stop){exit=stop;reason="SL";exitIndex=j;break;}
  if(long?x.high>=target:x.low<=target){exit=target;reason="TP";exitIndex=j;break;}
 }
 const exitFill=long?exit*(1-slip):exit*(1+slip);
 const gross=qty*product.contractValue*(long?exitFill-entry:entry-exitFill);
 const entryNotional=qty*product.contractValue*entry,exitNotional=qty*product.contractValue*exitFill;
 const fees=(entryNotional+exitNotional)*feePct/200,net=gross-fees;
 return {side:s.side,entry,exit:exitFill,qty,grossPnl:gross,fees,netPnl:net,reason,bars:exitIndex-i,actualRiskPct:qty*unitRisk/equity*100,entryTime:c[i+1].time,exitTime:c[exitIndex].time,signalTime:c[i].time,reasonText:s.reason};
}
function stats(rows,start){
 if(!rows.length)return {trades:0,netPnlUsd:0,totalFeesUsd:0,netReturnPct:0,profitFactor:0,maxDrawdownPct:0};
 const gp=rows.filter(x=>x.netPnl>0).reduce((a,x)=>a+x.netPnl,0),gl=Math.abs(rows.filter(x=>x.netPnl<0).reduce((a,x)=>a+x.netPnl,0));
 const grossWin=rows.filter(x=>x.grossPnl>0).reduce((a,x)=>a+x.grossPnl,0),grossLoss=Math.abs(rows.filter(x=>x.grossPnl<0).reduce((a,x)=>a+x.grossPnl,0));
 let eq=start,peak=start,dd=0;for(const t of rows){eq+=t.netPnl;peak=Math.max(peak,eq);dd=Math.max(dd,(peak-eq)/peak*100);}
 return {trades:rows.length,wins:rows.filter(x=>x.netPnl>0).length,winRate:+(rows.filter(x=>x.netPnl>0).length/rows.length*100).toFixed(1),grossPnlUsd:+rows.reduce((a,x)=>a+x.grossPnl,0).toFixed(2),netPnlUsd:+rows.reduce((a,x)=>a+x.netPnl,0).toFixed(2),totalFeesUsd:+rows.reduce((a,x)=>a+x.fees,0).toFixed(2),netReturnPct:+((eq/start-1)*100).toFixed(2),profitFactor:gl?+(gp/gl).toFixed(2):"∞",grossProfitFactor:grossLoss?+(grossWin/grossLoss).toFixed(2):"∞",maxDrawdownPct:+dd.toFixed(2),finalEquityUsd:+eq.toFixed(2),longs:rows.filter(x=>x.side==="LONG").length,shorts:rows.filter(x=>x.side==="SHORT").length,stopExits:rows.filter(x=>x.reason.startsWith("SL")).length,targetExits:rows.filter(x=>x.reason.startsWith("TP")).length,timeExits:rows.filter(x=>x.reason==="TIME").length,avgRiskPct:+avg(rows.map(x=>x.actualRiskPct)).toFixed(3)};
}
async function run(data,product,opts,onProgress){
 const base=data.symbol.endsWith("USD")?data.symbol.slice(0,-3):"";
 if(product.contractType!=="perpetual_futures"||product.notionalType!=="vanilla"||product.isQuanto||!base||product.contractUnitCurrency!==base||product.quotingAsset!=="USD"||product.settlingAsset!=="USD"||!(product.contractValue>0)||!(product.tickSize>0))throw Error("Unsupported or unverified linear USD-settled perpetual contract specification for "+data.symbol+". This coin was skipped to avoid incorrect contract sizing.");
 const c=data.c15,split=Math.floor(c.length*0.7),fee=opts.feePct,slip=opts.slippageBps,start=opts.startCapital;
 async function simulateRange(from,to,feeRate=fee,slippage=slip,stage="simulation"){let rows=[],equity=start,rejected=0,next=Math.max(WARMUP,from),total=Math.max(1,to-next),priorNet=[];
  const diag={barsEvaluated:0,bullishHTF:0,bearishHTF:0,oiBullish:0,oiBearish:0,long15mTrigger:0,short15mTrigger:0,longCandidates:0,shortCandidates:0,wait:0};
  for(let i=next;i<to-MAX_HOLD-1;i++){if((i-next)%250===0){if(onProgress)onProgress({stage,percent:Math.min(99,Math.floor((i-next)/total*100))});await new Promise(resolve=>setTimeout(resolve,0));}const s=buildSignal(data,i);if(!s)continue;diag.barsEvaluated++;
   const variant=opts.variant||"BASELINE";
   if(variant.includes("KER")){const closes=c.slice(Math.max(0,i-10),i+1).map(x=>x.close);if(closes.length<11)continue;let path=0;for(let k=1;k<closes.length;k++)path+=Math.abs(closes[k]-closes[k-1]);const ker=path===0?0:Math.abs(closes[10]-closes[0])/path;if(ker<0.35){diag.kerRejected=(diag.kerRejected||0)+1;continue;}}
   if(variant.includes("OI_ENHANCED")&&s.side!=="WAIT"){if(!Number.isFinite(s.oi.priceChangePct)||!Number.isFinite(s.oi.oiChangePct)||Math.abs(s.oi.priceChangePct)<0.10||Math.abs(s.oi.oiChangePct)<0.10){diag.oiEnhancedRejected=(diag.oiEnhancedRejected||0)+1;continue;}}
   if(variant.includes("EV")&&s.side!=="WAIT"&&priorNet.length>=30){const wins=priorNet.filter(x=>x>0),losses=priorNet.filter(x=>x<0),p=wins.length/priorNet.length,aw=wins.length?wins.reduce((a,b)=>a+b,0)/wins.length:0,al=losses.length?Math.abs(losses.reduce((a,b)=>a+b,0)/losses.length):0,ev=p*aw-(1-p)*al;if(ev<=0){diag.evRejected=(diag.evRejected||0)+1;continue;}}

   if(s.bullishHTF)diag.bullishHTF++;if(s.bearishHTF)diag.bearishHTF++;
   if(s.oi.bias==="BULLISH")diag.oiBullish++;if(s.oi.bias==="BEARISH")diag.oiBearish++;
   if(s.longTrigger)diag.long15mTrigger++;if(s.shortTrigger)diag.short15mTrigger++;
   if(s.side==="LONG")diag.longCandidates++;else if(s.side==="SHORT")diag.shortCandidates++;else diag.wait++;
   if(i<next)continue;if(s.side==="WAIT")continue;
   const t=makeTrade(c,i,s,product,equity,feeRate,slippage,to);if(!t){rejected++;continue;}
   rows.push({...t,equityBefore:equity});equity=Math.max(1,equity+t.netPnl);priorNet.push(t.netPnl);next=i+t.bars;
  }
  return {rows,rejected,diagnostics:diag};
 }
 const all=await simulateRange(WARMUP,c.length,fee,slip,"Full sample"),train=await simulateRange(WARMUP,split,fee,slip,"In-sample"),test=await simulateRange(split,c.length,fee,slip,"Out-of-sample");
 const directional={long:stats(all.rows.filter(t=>t.side==="LONG"),start),short:stats(all.rows.filter(t=>t.side==="SHORT"),start)};
 const costScenarios=[];
 for(const f of [0.10,0.15,0.20])for(const b of [1,2,5]){
  const z=await simulateRange(WARMUP,c.length,f,b,"Cost sensitivity");
  costScenarios.push({roundTripFeePct:f,slippageBpsPerSide:b,...stats(z.rows,start)});
 }
 const chronological=[...all.rows].sort((a,b)=>a.entryTime-b.entryTime);
 let overlapCount=0,activeExit=-Infinity;
 for(const t of chronological){if(t.entryTime<activeExit)overlapCount++;activeExit=Math.max(activeExit,t.exitTime);}
 const tradeAudit={chronological:chronological.every((t,i)=>i===0||t.entryTime>=chronological[i-1].entryTime),overlappingPositions:overlapCount,onePositionAtATime:overlapCount===0,minimumContracts:(all.rows.length?Math.min(...all.rows.map(t=>t.qty)):0),maximumContracts:Math.max(...all.rows.map(t=>t.qty),0),averageActualRiskPct:+avg(all.rows.map(t=>t.actualRiskPct)).toFixed(3)};
 return {symbol:data.symbol,closedCandles:c.length,splitIndex:split,splitTime:new Date(c[split].time*1000).toISOString(),full:stats(all.rows,start),inSample:stats(train.rows,start),outOfSample:stats(test.rows,start),directional,costScenarios,tradeAudit,rejectedSetups:{full:all.rejected,inSample:train.rejected,outOfSample:test.rejected},diagnostics:{full:all.diagnostics,inSample:train.diagnostics,outOfSample:test.diagnostics},tradeLog:all.rows.map(t=>({side:t.side,signalTime:new Date(t.signalTime*1000).toISOString(),entryTime:new Date(t.entryTime*1000).toISOString(),exitTime:new Date(t.exitTime*1000).toISOString(),entry:+t.entry.toFixed(2),exit:+t.exit.toFixed(2),contracts:t.qty,grossPnl:+t.grossPnl.toFixed(2),fees:+t.fees.toFixed(2),netPnl:+t.netPnl.toFixed(2),exitReason:t.reason,barsHeld:t.bars,reason:t.reasonText})),dataQuality:data.quality,quality:data.quality,settings:{variant:opts.variant||"BASELINE",kerPeriod:10,kerMinimum:0.35,enhancedOiMinimumAbsoluteChangePct:0.10,evMinimumPriorClosedTrades:30,evRule:"Allow only when rolling prior-closed-trade net EV is positive",startCapitalUsd:start,riskPerTradePct:RISK_PCT,roundTripFeePct:fee,slippageBpsPerSide:slip,entry:"Next 15m candle open",stop:"Last confirmed 15m swing ± 0.15 ATR; reject if risk > 3 ATR",target:"1.5R",maxHoldCandles:MAX_HOLD,position:"One trade at a time",higherTimeframe:"Only fully closed 1H/30M candles as of each 15m signal close",oi:"Exact timestamp aligned closed 1H price/OI; compare 4 hours",funding:"Excluded: units/semantics not yet verified",structure:"Confirmed 2-left/2-right pivots; BOS required",history:"365 calendar days requested in chunks of at most 1800 candles per API request",split:"Chronological 70% in-sample / 30% out-of-sample; each segment starts with same starting equity"}};
}
async function runMulti(symbols,opts,onProgress){
 const results=[],skipped=[];
 for(let n=0;n<symbols.length;n++){
  const symbol=symbols[n];
  try{
   if(onProgress)onProgress({stage:"Checking "+symbol+" ("+(n+1)+"/"+symbols.length+")",percent:0});
   const product=await fetchProduct(symbol);
   const base=symbol.endsWith("USD")?symbol.slice(0,-3):"";
   if(product.contractType!=="perpetual_futures"||product.state!=="live"||product.tradingStatus!=="operational"||product.notionalType!=="vanilla"||product.isQuanto||!base||product.contractUnitCurrency!==base||product.quotingAsset!=="USD"||product.settlingAsset!=="USD"||!(product.contractValue>0)||!(product.tickSize>0)){skipped.push({symbol,reason:"Unsupported or unverified linear USD-settled perpetual contract specification."});continue;}
   if(onProgress)onProgress({stage:"Loading "+symbol+" 365-day candles and OI",percent:0});
   const data=await load(symbol);
   const r=await run(data,product,opts,p=>{if(onProgress)onProgress({stage:symbol+" — "+p.stage,percent:p.percent});});
   results.push({symbol,product,quality:data.quality,full:r.full,inSample:r.inSample,outOfSample:r.outOfSample,directional:r.directional,costScenarios:r.costScenarios,tradeAudit:r.tradeAudit,rejectedSetups:r.rejectedSetups,diagnostics:r.diagnostics,tradeLog:r.tradeLog,splitTime:r.splitTime,settings:r.settings});
  }catch(e){skipped.push({symbol,reason:e&&e.message?e.message:String(e)});}
 }
 return {testedAt:new Date().toISOString(),symbolsRequested:symbols,results,skipped,summary:{requested:symbols.length,tested:results.length,skipped:skipped.length,positiveOOS:results.filter(x=>x.outOfSample.trades>0&&x.outOfSample.netPnlUsd>0).length,negativeOOS:results.filter(x=>x.outOfSample.trades>0&&x.outOfSample.netPnlUsd<0).length}};
}
window.DeltaHybridBacktest={fetchProduct,load,run,runMulti};
})();