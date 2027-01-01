/* DELTA AI IQ — Confirmed 15m Market Structure (SHADOW)
 * Uses only closed candles and pivots confirmed by two candles on the right.
 * Diagnostic only: does not change LONG/SHORT/WAIT decisions.
 */
(function(){
"use strict";
function analyze(candles){
 if(!Array.isArray(candles)||candles.length<20)throw new Error("Insufficient candles for structure analysis");
 const highs=[],lows=[];
 // A pivot at i is not recorded until two later closed candles exist.
 for(let i=2;i<candles.length-2;i++){
  const c=candles[i];
  if(c.high>candles[i-1].high&&c.high>candles[i-2].high&&c.high>=candles[i+1].high&&c.high>=candles[i+2].high)highs.push({index:i,price:c.high,time:c.time});
  if(c.low<candles[i-1].low&&c.low<candles[i-2].low&&c.low<=candles[i+1].low&&c.low<=candles[i+2].low)lows.push({index:i,price:c.low,time:c.time});
 }
 const last=candles[candles.length-1],prev=candles[candles.length-2];
 const h1=highs.at(-1),h2=highs.at(-2),l1=lows.at(-1),l2=lows.at(-2);
 let trend="UNCONFIRMED";
 if(h1&&h2&&l1&&l2){
  if(h1.price>h2.price&&l1.price>l2.price)trend="BULLISH";
  else if(h1.price<h2.price&&l1.price<l2.price)trend="BEARISH";
  else trend="RANGE / MIXED";
 }
 const bosUp=!!h1&&last.close>h1.price;
 const bosDown=!!l1&&last.close<l1.price;
 let event=bosUp?"BULLISH BOS":bosDown?"BEARISH BOS":"NO CONFIRMED BOS";
 if(bosUp&&trend==="BEARISH")event="BULLISH CHoCH";
 if(bosDown&&trend==="BULLISH")event="BEARISH CHoCH";
 const sweepHigh=!!h1&&last.high>h1.price&&last.close<h1.price;
 const sweepLow=!!l1&&last.low<l1.price&&last.close>l1.price;
 const liquidity=sweepHigh?"BUY-SIDE SWEEP / REJECTION":sweepLow?"SELL-SIDE SWEEP / RECLAIM":"NO CONFIRMED SWEEP";
 return {
  timeframe:"15m",trend,event,liquidity,
  lastConfirmedSwingHigh:h1?h1.price:null,
  lastConfirmedSwingLow:l1?l1.price:null,
  candleTime:last.time,
  note:"Confirmed pivots only; latest closed candle evaluated. Shadow diagnostic, not a trade trigger."
 };
}
window.DeltaMarketStructure={analyze};
})();
