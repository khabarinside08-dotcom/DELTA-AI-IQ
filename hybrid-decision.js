/* DELTA AI IQ — Hybrid Decision Engine v1
 * Combines closed-candle technical, 1D/4H/1H trend, 15m structure,
 * aligned price/OI confirmation and entry quality.
 * Funding is deliberately excluded until its units are verified.
 * Scores are evidence points, NOT probabilities or guaranteed returns.
 * Fail-closed: missing critical data can never produce LONG/SHORT.
 */
(function(){
"use strict";
const WEIGHTS={technical:25,mtf:25,structure:20,oi:20,entry:10};
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const round=n=>Math.round(n*10)/10;
function analyze(signal,oi,mtf,structure,entry){
 const reasons=[];
 const bull={technical:0,mtf:0,structure:0,oi:0,entry:0};
 const bear={technical:0,mtf:0,structure:0,oi:0,entry:0};
 const missing=[];
 const add=(side,key,value)=>{if(side==="LONG")bull[key]=value;else if(side==="SHORT")bear[key]=value;};
 const sideTrend=x=>x==="BULLISH"?"LONG":x==="BEARISH"?"SHORT":null;

 if(signal&&Number.isFinite(signal.bullishScore)&&Number.isFinite(signal.bearishScore)){
  bull.technical=WEIGHTS.technical*clamp(signal.bullishScore,0,100)/100;
  bear.technical=WEIGHTS.technical*clamp(signal.bearishScore,0,100)/100;
 }else missing.push("15m technical score unavailable");

 const frames=[["1D",mtf?.daily,9],["4H",mtf?.fourHour,9],["1H",mtf?.oneHour,7]];
 let mtfReady=true,mtfBull=0,mtfBear=0;
 for(const [name,frame,weight] of frames){
  if(!frame||frame.status!=="READY"){mtfReady=false;missing.push(name+" trend data unavailable");continue;}
  const direction=sideTrend(frame.trend);
  if(direction==="LONG")mtfBull+=weight;
  if(direction==="SHORT")mtfBear+=weight;
  if(!direction)reasons.push(name+" trend is neutral");
 }
 bull.mtf=mtfBull;bear.mtf=mtfBear;

 let structureReady=!!structure&&!!structure.trend&&!!structure.event;
 if(!structureReady)missing.push("15m market structure unavailable");
 else{
  const direction=sideTrend(structure.trend);
  if(direction)add(direction,"structure",10);
  if(structure.event==="BULLISH BOS"||structure.event==="BULLISH CHoCH")bull.structure+=10;
  if(structure.event==="BEARISH BOS"||structure.event==="BEARISH CHoCH")bear.structure+=10;
  if(structure.liquidity==="BUY-SIDE SWEEP / REJECTION")reasons.push("Buy-side liquidity sweep/rejection: bullish entries need extra caution");
  if(structure.liquidity==="SELL-SIDE SWEEP / RECLAIM")reasons.push("Sell-side liquidity sweep/reclaim: bearish entries need extra caution");
 }
 const bias=oi?.interpretation?.bias;
 const oiReady=!!oi?.alignment?.exactFourHourWindow&&Number.isFinite(oi?.priceChangePercent)&&Number.isFinite(oi?.oiChangePercent);
 if(!oiReady)missing.push("Aligned closed price/OI confirmation unavailable");
 else if(bias==="BULLISH CONFIRMATION")bull.oi=WEIGHTS.oi;
 else if(bias==="BEARISH CONFIRMATION")bear.oi=WEIGHTS.oi;
 else reasons.push("Price/OI pattern does not confirm fresh directional positioning");

 const entryApplicable=signal?.side==="LONG"||signal?.side==="SHORT";
 const entryReady=!entryApplicable||(!!entry&&entry.status!=="NO SETUP"&&entry.status!=="UNAVAILABLE");
 if(entryApplicable&&!entryReady)missing.push("Entry quality unavailable");
 else if(entryApplicable&&entry.grade==="BETTER")add(entry.side,"entry",WEIGHTS.entry);
 else if(entryApplicable&&entry.grade==="WATCH")add(entry.side,"entry",7);
 else if(entryApplicable)reasons.push("Entry quality grade is LOW; no entry points awarded");

 const bullTotal=round(Object.values(bull).reduce((a,b)=>a+b,0));
 const bearTotal=round(Object.values(bear).reduce((a,b)=>a+b,0));
 const gap=round(Math.abs(bullTotal-bearTotal));
 const leader=bullTotal>bearTotal?"LONG":bearTotal>bullTotal?"SHORT":"WAIT";
 const technicalSide=signal?.side||"WAIT";
 const allCriticalReady=mtfReady&&structureReady&&oiReady&&entryReady;
 const leaderScore=Math.max(bullTotal,bearTotal);
 const matchingOI=leader==="LONG"?bias==="BULLISH CONFIRMATION":leader==="SHORT"?bias==="BEARISH CONFIRMATION":false;
 const matchingTechnical=technicalSide===leader;
 const matchingMTF=allCriticalReady&&frames.every(([name,frame])=>frame.trend===(leader==="LONG"?"BULLISH":"BEARISH"));
 const matchingStructureTrend=leader==="LONG"?structure?.trend==="BULLISH":leader==="SHORT"?structure?.trend==="BEARISH":false;
 const matchingStructureEvent=leader==="LONG"
  ?structure?.event==="BULLISH BOS"||structure?.event==="BULLISH CHoCH"
  :leader==="SHORT"
   ?structure?.event==="BEARISH BOS"||structure?.event==="BEARISH CHoCH"
   :false;
 const matchingStructure=matchingStructureTrend&&matchingStructureEvent;
 const approved=allCriticalReady&&leader!=="WAIT"&&leaderScore>=65&&gap>=15&&matchingOI&&matchingTechnical&&matchingMTF&&matchingStructure&&(entry.grade==="BETTER"||entry.grade==="WATCH");
 const finalSide=approved?leader:"WAIT";
 if(!matchingTechnical)reasons.push("15m technical direction does not agree with the composite leader");
 if(!matchingMTF)reasons.push("All three higher timeframes (1D, 4H and 1H) do not confirm the composite direction");
 if(!matchingStructure)reasons.push("Confirmed swing structure and BOS/CHoCH do not agree");
 if(!matchingOI)reasons.push("Aligned price/OI confirmation does not agree");
 if(leaderScore<65)reasons.push("Composite score is below the 65/100 activation threshold");
 if(gap<15)reasons.push("Bullish/bearish score gap is below 15 points");
 if(missing.length)reasons.push("Critical data missing: "+missing.join(", "));
 if(!approved)reasons.push("No approved trade — WAIT");
 else reasons.push("All required modules agree; signal approved by Hybrid Intelligence");

 return {
  finalSide,bullishScore:bullTotal,bearishScore:bearTotal,scoreGap:gap,
  components:{bullish:bull,bearish:bear,weights:WEIGHTS},
  checks:{allCriticalReady,matchingTechnical,matchingMTF,matchingStructureTrend,matchingStructureEvent,matchingStructure,matchingOI,entryGrade:entry?.grade||"UNAVAILABLE"},
  missing,reasons,threshold:65,mode:"HYBRID LIVE DECISION — closed-candle evidence; not a win probability",
  levels:approved?{
   entry:signal.entry,
   stopLoss:signal.stopLoss,
   targets:signal.targets
  }:null,
  updatedAt:Date.now()
 };
}
window.DeltaHybridDecision={analyze};
})();