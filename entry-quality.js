/* DELTA AI IQ — Entry Quality Shadow Evaluator
 * Diagnostic only. Never changes the final LONG/SHORT/WAIT decision.
 * Uses only closed 15m candles already supplied by the signal engine.
 */
(function(){
"use strict";
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
function analyze(signal,candles,mtf,structure){
 if(!signal||!Array.isArray(candles)||candles.length<3)throw new Error("Insufficient data for entry-quality check");
 const i=signal.indicators||{};
 const last=candles[candles.length-1],prev=candles[candles.length-2];
 const atr=Number(i.atr14),ema=Number(i.ema20),rsi=Number(i.rsi14);
 const close=Number(last.close),open=Number(last.open),high=Number(last.high),low=Number(last.low);
 if(![atr,ema,rsi,close,open,high,low].every(Number.isFinite)||atr<=0)
  throw new Error("Entry-quality indicators unavailable");
 const side=signal.side;
 if(side!=="LONG"&&side!=="SHORT")return {status:"NO SETUP",grade:"WAIT",distanceATR:null,reason:"15m technical direction is WAIT."};
 const signedDistance=side==="LONG"?(close-ema)/atr:(ema-close)/atr;
 const extended=signedDistance>1.25;
 const tooClose=signedDistance< -0.15;
 const rsiExtreme=side==="LONG"?rsi>=70:rsi<=30;
 const candleBull=close>open, candleBear=close<open;
 const candleAligned=side==="LONG"?candleBull:candleBear;
 const prevHigh=Number(prev.high),prevLow=Number(prev.low);
 const breakout=side==="LONG"?close>prevHigh:close<prevLow;
 const mtfAligned=side==="LONG"
  ?[mtf?.daily?.trend,mtf?.fourHour?.trend,mtf?.oneHour?.trend].every(x=>x==="BULLISH")
  :[mtf?.daily?.trend,mtf?.fourHour?.trend,mtf?.oneHour?.trend].every(x=>x==="BEARISH");
 const structureAligned=side==="LONG"
  ?structure?.trend==="BULLISH"||structure?.event==="BULLISH BOS"||structure?.event==="BULLISH CHoCH"
  :structure?.trend==="BEARISH"||structure?.event==="BEARISH BOS"||structure?.event==="BEARISH CHoCH";
 let status="NEEDS CONFIRMATION",grade="LOW";
 const reasons=[];
 if(extended)reasons.push("Price is extended more than 1.25 ATR from EMA20");
 if(rsiExtreme)reasons.push("RSI is extreme; late-entry/reversal risk");
 if(tooClose)reasons.push("Price has not reclaimed the EMA20 in the trade direction");
 if(!candleAligned)reasons.push("Latest closed candle is not directionally aligned");
 if(!mtfAligned)reasons.push("1D/4H/1H are not fully aligned");
 if(!structureAligned)reasons.push("Market structure has not confirmed the direction");
 if(breakout)reasons.push("Latest closed candle broke the previous candle range in the trade direction");
 if(!extended&&!rsiExtreme&&!tooClose&&candleAligned&&mtfAligned&&structureAligned){
  status=breakout?"MOMENTUM CONFIRMED":"PULLBACK / TREND SETUP";
  grade=breakout?"BETTER":"WATCH";
 }
 if(extended||rsiExtreme||tooClose)status="WAIT FOR BETTER ENTRY";
 return {
  status,grade,side,distanceATR:Number(signedDistance.toFixed(2)),
  rsiExtreme,mtfAligned,structureAligned,candleAligned,breakout,
  reason:reasons.length?reasons.join("; "):"Trend, structure and closed-candle direction are aligned. Still requires backtest validation."
 };
}
window.DeltaEntryQuality={analyze};
})();