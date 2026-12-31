/* DELTA AI IQ — Final Hybrid Intelligence: 24H / 96 closed 15m candles.
   Directional strength is a technical score, not a probability of profit. */
(()=>{"use strict";
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
function evaluate(candles,base,oi){
 if(!Array.isArray(candles)||candles.length!==96)throw Error("Exactly 96 closed 15m candles are required");
 const i=base.indicators||{},last=candles[95],price=Number(last.close),atr=Number(i.atr14),rsi=Number(i.rsi14),adx=Number(i.adx14),macd=i.macd;
 if(!(price>0&&atr>0))throw Error("24H price/ATR unavailable");
 let L=0,S=0,availableWeight=0;const groups=[],reasons=[];
 const add=(name,w,side,detail,available=true)=>{if(available){availableWeight+=w;if(side==="LONG")L+=w;if(side==="SHORT")S+=w;}groups.push({name,weight:w,long:side==="LONG"?w:0,short:side==="SHORT"?w:0,available,detail});if(detail)reasons.push(detail)};
 const sma=Number(i.sma24h),e20=Number(i.ema20),e50=Number(i.ema50),st=i.supertrend?.trend;
 const trendVotes=(price>sma?1:price<sma?-1:0)+(e20>e50?1:e20<e50?-1:0)+(st==="BULLISH"?1:st==="BEARISH"?-1:0);
 add("24H trend",25,trendVotes>=2?"LONG":trendVotes<=-2?"SHORT":null,"24H average + EMA20/50 + Supertrend",[sma,e20,e50].every(Number.isFinite)&&!!st);
 const prior=candles.slice(76,95),hi=Math.max(...prior.map(x=>Number(x.high))),lo=Math.min(...prior.map(x=>Number(x.low)));
 const bos=price>hi?"LONG":price<lo?"SHORT":null;
 add("Market structure",15,bos,bos==="LONG"?"Confirmed 20-candle upside break":bos==="SHORT"?"Confirmed 20-candle downside break":"No confirmed 20-candle break");
 const momentum=Number.isFinite(rsi)&&!!macd&&Number.isFinite(Number(macd.histogram))&&Number.isFinite(adx)?(rsi>=50&&macd.histogram>0?"LONG":rsi<50&&macd.histogram<0?"SHORT":null):null;
 add("Momentum",20,momentum,"RSI + MACD histogram + ADX",Number.isFinite(rsi)&&!!macd&&Number.isFinite(adx));
 const vwap=Number(i.vwap24h),vwapSide=Number.isFinite(vwap)&&vwap>0?(price>vwap?"LONG":"SHORT"):null;
 add("24H VWAP",10,vwapSide,"Price location against 24H VWAP",!!vwapSide);
 const avgVol=avg(candles.slice(75,95).map(x=>Number(x.volume))),rv=avgVol>0?Number(last.volume)/avgVol:null;
 add("Relative volume",10,rv!==null&&rv>=1.05?bos||vwapSide:null,rv===null?"Volume unavailable":rv>=1.05?"Relative volume "+rv.toFixed(2)+"x":"Volume below 1.05x",rv!==null);
 const oiReady=oi?.oiChangePercent!=null&&oi?.priceChangePercent!=null,oc=oiReady?Number(oi.oiChangePercent):NaN,pc=oiReady?Number(oi.priceChangePercent):NaN;
 const oiSide=Number.isFinite(oc)&&Number.isFinite(pc)&&oc>=.25&&pc>0?"LONG":Number.isFinite(oc)&&Number.isFinite(pc)&&oc>=.25&&pc<0?"SHORT":null;
 add("Open interest context",10,oiSide,oiSide?"OI expansion supports "+oiSide:oiReady?"No directional OI expansion":"OI history unavailable",oiReady&&Number.isFinite(oc)&&Number.isFinite(pc));
 const atrPct=atr/price*100,quality=atrPct>=.05&&atrPct<=6&&Number.isFinite(adx)&&adx>=15;
 const longScore=availableWeight?Math.round(L/availableWeight*100):0,shortScore=availableWeight?Math.round(S/availableWeight*100):0;
 const score=Math.max(longScore,shortScore),edge=Math.abs(longScore-shortScore),coverage=availableWeight;
 let side=score>=62&&edge>=15&&coverage>=60&&quality?(longScore>shortScore?"LONG":shortScore>longScore?"SHORT":"WAIT"):"WAIT";
 let plan=side!=="WAIT"?window.DeltaSignalEngine.calculateRiskPlan(candles,side,price,atr):null;
 if(side!=="WAIT"&&(!plan||plan.riskReward?.[1]<1.5))side="WAIT";
 if(score<62)reasons.push("Directional strength below 62/100");
 if(edge<15)reasons.push("Directional separation below 15 points");
 if(coverage<60)reasons.push("Insufficient live indicator coverage");
 if(!quality)reasons.push("ADX/volatility quality gate not met");
 if(!plan&&score>=62&&quality)reasons.push("No acceptable stop-loss structure");
 const f=oi?.fundingRate==null?null:Number(oi.fundingRate);
 const crowded=f!==null&&Number.isFinite(f)&&((side==="LONG"&&f>=.001)||(side==="SHORT"&&f<=-.001));
 if(crowded)reasons.push("Funding crowding warning — review before entry");
 return {...base,model:"HYBRID_FINAL_24H_96",side,score,longScore,bearishPercent:shortScore,bullishPercent:longScore,shortScore,entry:price,stopLoss:side==="WAIT"?null:plan?.stopLoss??null,riskAmount:side==="WAIT"?null:plan?.risk??null,targets:side==="WAIT"?[]:plan?.targets??[],riskReward:side==="WAIT"?[]:plan?.riskReward??[],scoreBreakdown:groups,hybridMetrics:{coveragePercent:coverage,relativeVolume:rv,atrPercent:atrPct,bos:bos||"NONE",timeframe:"15m",window:"24H",candles:96},fundingContext:{rate:Number.isFinite(f)?f:null,intervalHours:oi?.fundingIntervalHours??null,nextFundingTime:oi?.nextFundingTime??null,warning:crowded},reasons:[...new Set(reasons)],generatedAt:Date.now()};
}
window.DeltaHybridIntelligence={evaluate};
})();