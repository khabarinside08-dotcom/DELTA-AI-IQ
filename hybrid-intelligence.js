/* DELTA AI IQ — Single-Timeframe Confluence Engine v3
   One execution timeframe (15m). No 1H/4H voting or trend veto.
   Score is directional evidence, NOT probability of profit. */
(()=>{"use strict";
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null;
function evaluate(candles,base,oi){
 if(!Array.isArray(candles)||candles.length<220)throw Error("Need 220 closed 15m candles");
 const ind=base.indicators||{},last=candles[candles.length-1],prev=candles[candles.length-2],price=Number(last.close),atr=Number(ind.atr14),rsi=Number(ind.rsi14),adx=Number(ind.adx14),macd=ind.macd;
 if(!(price>0)||!(atr>0))throw Error("15m price/ATR unavailable");
 let L=0,S=0;const groups=[],reasons=[];
 const add=(name,weight,side,detail,available=true)=>{const lp=available&&side==="LONG"?weight:0,sp=available&&side==="SHORT"?weight:0;L+=lp;S+=sp;groups.push({name,weight,long:lp,short:sp,available,detail});if(detail)reasons.push(detail)};
 // 1) 15m trend regime: EMA stack + price location + Supertrend.
 const trendVotes=(price>Number(ind.ema200)?1:price<Number(ind.ema200)?-1:0)+(Number(ind.ema20)>Number(ind.ema50)?1:Number(ind.ema20)<Number(ind.ema50)?-1:0)+(ind.supertrend?.trend==="BULLISH"?1:ind.supertrend?.trend==="BEARISH"?-1:0);
 add("15m trend regime",20,trendVotes>=2?"LONG":trendVotes<=-2?"SHORT":null,"EMA20/50/200 + Supertrend single-timeframe regime",Number.isFinite(Number(ind.ema200))&&Number.isFinite(Number(ind.ema20))&&Number.isFinite(Number(ind.ema50))&&!!ind.supertrend);
 // 2) Confirmed close beyond previous 20-candle range; avoid using current candle in range.
 const window=candles.slice(-21,-1),rangeHigh=Math.max(...window.map(x=>Number(x.high))),rangeLow=Math.min(...window.map(x=>Number(x.low)));
 const bos=price>rangeHigh?"LONG":price<rangeLow?"SHORT":null;
 add("Market structure / BOS",25,bos,bos==="LONG"?"15m candle closed above previous 20-bar high":bos==="SHORT"?"15m candle closed below previous 20-bar low":"No confirmed 20-bar close breakout");
 // 3) Sweep-and-reclaim/reject (reversal context; only if not also breakout).
 const sweptLow=Number(last.low)<rangeLow&&price>rangeLow,sweptHigh=Number(last.high)>rangeHigh&&price<rangeHigh;
 const sweep=sweptLow&&!sweptHigh?"LONG":sweptHigh&&!sweptLow?"SHORT":null;
 add("Liquidity sweep",10,sweep,sweptLow?"Sell-side sweep reclaimed on close":sweptHigh?"Buy-side sweep rejected on close":"No confirmed sweep");
 // 4) Relative volume and VWAP location.
 const vAvg=avg(candles.slice(-21,-1).map(x=>Number(x.volume)).filter(Number.isFinite)),relVol=vAvg>0?Number(last.volume)/vAvg:null;
 const vwap=Number(ind.vwap24h),vSide=Number.isFinite(vwap)&&vwap>0?(price>vwap?"LONG":price<vwap?"SHORT":null):null;
 add("Relative volume + VWAP",15,relVol!==null&&relVol>=1.2?vSide:null,relVol===null||!vSide?"Relative volume/VWAP unavailable":relVol>=1.2?"Relative volume "+relVol.toFixed(2)+"x confirms "+vSide:"Relative volume below 1.20x",relVol!==null&&!!vSide);
 // 5) Momentum agreement.
 const momentum=Number.isFinite(rsi)&&macd&&Number.isFinite(Number(macd.histogram))&&Number.isFinite(adx)&&adx>=18?(rsi>=52&&Number(macd.histogram)>0?"LONG":rsi<=48&&Number(macd.histogram)<0?"SHORT":null):null;
 add("Momentum",15,momentum,"RSI + MACD histogram + ADX≥18",Number.isFinite(rsi)&&!!macd&&Number.isFinite(Number(macd.histogram))&&Number.isFinite(adx));
 // 6) Derivatives confirmation: price/OI expansion; funding is a crowding veto only.
 const oiChange=Number(oi?.oiChangePercent),priceChange=Number(oi?.priceChangePercent),funding=Number(oi?.fundingRate);
 let oiSide=Number.isFinite(oiChange)&&Number.isFinite(priceChange)&&oiChange>=0.5&&priceChange>=0.15?"LONG":Number.isFinite(oiChange)&&Number.isFinite(priceChange)&&oiChange>=0.5&&priceChange<=-0.15?"SHORT":null;
 let oiDetail=oiSide?"Price and OI expansion support "+oiSide:"No clear price/OI expansion";
 if(oiSide&&Number.isFinite(funding)&&((oiSide==="LONG"&&funding>=0.001)||(oiSide==="SHORT"&&funding<=-0.001))){oiSide=null;oiDetail="Crowded funding: derivatives confirmation withheld";}
 add("Price + Open Interest",15,oiSide,oiDetail,Number.isFinite(oiChange)&&Number.isFinite(priceChange));
 const score=Math.max(L,S),edge=Math.abs(L-S),coverage=groups.filter(x=>x.available).reduce((a,x)=>a+x.weight,0);
 const atrPct=atr/price*100,riskRegime=atrPct>=0.10&&atrPct<=4.5&&Number.isFinite(adx)&&adx>=18;
 let side=score>=75&&edge>=20&&coverage>=70&&riskRegime?(L>S?"LONG":S>L?"SHORT":"WAIT"):"WAIT";
 const plan=side!=="WAIT"?window.DeltaSignalEngine.calculateRiskPlan(candles,side,price,atr):null;
 const rr2=plan&&Array.isArray(plan.riskReward)?Number(plan.riskReward[1]):null;
 if(side!=="WAIT"&&(!plan||!Number.isFinite(rr2)||rr2<2))side="WAIT";
 if(score<75)reasons.push("Directional score below 75/100");
 if(edge<20)reasons.push("Long/short score gap below 20");
 if(coverage<70)reasons.push("Insufficient valid evidence coverage");
 if(!riskRegime)reasons.push("15m ATR/ADX volatility-quality gate failed");
 if(!plan&&score>=75&&riskRegime)reasons.push("No valid structure-based stop within risk cap");
 if(side==="WAIT"&&plan&&(!Number.isFinite(rr2)||rr2<2))reasons.push("Minimum 1:2 risk/reward not met");
 const total=L+S;
 return {...base,model:"SINGLE_TF_CONFLUENCE_V3",side,score,longScore:L,shortScore:S,bullishPercent:total?Math.round(L/total*100):50,bearishPercent:total?100-Math.round(L/total*100):50,entry:price,stopLoss:plan?.stopLoss??null,riskAmount:plan?.risk??null,targets:plan?.targets??[],riskReward:plan?.riskReward??[],scoreBreakdown:groups,hybridMetrics:{coveragePercent:coverage,relativeVolume:relVol,atrPercent:atrPct,bos:bos||"NONE",liquiditySweep:sweep||"NONE",timeframe:"15m only"},reasons:[...new Set(reasons)],generatedAt:Date.now()};
}
window.DeltaHybridIntelligence={evaluate};
})();