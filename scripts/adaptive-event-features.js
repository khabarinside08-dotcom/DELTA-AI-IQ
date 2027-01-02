/**
 * Build normalized signal features from timestamped market events.
 * No candle aggregation, bar interval, or fixed chart timeframe is used.
 * Inputs are normalized from Delta public WebSocket messages upstream.
 */
"use strict";
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const finite=x=>typeof x==="number"&&Number.isFinite(x);
const tanh=x=>Math.tanh(x);
const mean=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:NaN;
const logReturns=p=>p.slice(1).map((x,i)=>Math.log(x/p[i]));

function buildEventFeatures(input,options={}) {
 const now=finite(options.nowMs)?options.nowMs:Date.now();
 const maxAgeMs=finite(options.maxAgeMs)?options.maxAgeMs:120000;
 const fundingMaxAgeMs=finite(options.fundingMaxAgeMs)?options.fundingMaxAgeMs:86400000;
 const trades=(input?.trades||[]).filter(x=>finite(x.timestampMs)&&finite(x.price)&&x.price>0&&finite(x.size)&&x.size>0&&(x.side==="buy"||x.side==="sell")).sort((a,b)=>a.timestampMs-b.timestampMs);
 const books=(input?.books||[]).filter(x=>finite(x.timestampMs)&&finite(x.bidPrice)&&finite(x.askPrice)&&finite(x.bidSize)&&finite(x.askSize)&&x.bidPrice>0&&x.askPrice>=x.bidPrice&&x.bidSize>=0&&x.askSize>=0).sort((a,b)=>a.timestampMs-b.timestampMs);
 const ticker=(input?.ticker||[]).filter(x=>finite(x.timestampMs)&&finite(x.price)&&x.price>0&&finite(x.openInterest)&&x.openInterest>0).sort((a,b)=>a.timestampMs-b.timestampMs);
 const funding=input?.funding;
 if(trades.length<32||books.length<4||ticker.length<8||!funding||!finite(funding.rateBps)||!finite(funding.timestampMs)) return {status:"WAIT",reason:"INSUFFICIENT_EVENT_COVERAGE"};
 const liveSourceTimes=[trades.at(-1).timestampMs,books.at(-1).timestampMs,ticker.at(-1).timestampMs];
 if(liveSourceTimes.some(t=>t>now+5000||now-t>maxAgeMs)) return {status:"WAIT",reason:"STALE_OR_FUTURE_EVENT_DATA"};
 if(funding.timestampMs>now+5000||now-funding.timestampMs>fundingMaxAgeMs) return {status:"WAIT",reason:"STALE_OR_FUTURE_FUNDING_DATA"};
 const latest=Math.max(...liveSourceTimes);
 const prices=trades.map(x=>x.price),lastPrice=prices.at(-1);
 const prior=prices.slice(-32,-8),rangeHigh=Math.max(...prior),rangeLow=Math.min(...prior);
 const returns=logReturns(prices.slice(-24)),returnVol=Math.sqrt(mean(returns.map(x=>x*x)));
 if(!finite(returnVol)||returnVol<=0) return {status:"WAIT",reason:"EVENT_VOLATILITY_UNAVAILABLE"};
 const structureEdge=lastPrice>rangeHigh?(lastPrice-rangeHigh)/lastPrice:lastPrice<rangeLow?-(rangeLow-lastPrice)/lastPrice:0;
 const marketStructure=clamp(tanh(structureEdge/(returnVol*2)),-1,1);
 const recentImpulse=Math.log(prices.at(-1)/prices.at(-9));
 const momentum=clamp(tanh(recentImpulse/(returnVol*Math.sqrt(8)*1.5)),-1,1);
 const recentTrades=trades.slice(-32);
 const buyVolume=recentTrades.filter(t=>t.side==="buy").reduce((s,t)=>s+t.size,0);
 const sellVolume=recentTrades.filter(t=>t.side==="sell").reduce((s,t)=>s+t.size,0);
 const volumeImbalance=clamp((buyVolume-sellVolume)/Math.max(buyVolume+sellVolume,1e-12),-1,1);
 const oiStart=ticker.at(-8),oiEnd=ticker.at(-1);
 const priceChange=(oiEnd.price-oiStart.price)/oiStart.price,oiChange=(oiEnd.openInterest-oiStart.openInterest)/oiStart.openInterest;
 let openInterest=0;
 if(Math.abs(oiChange)>0.0001) openInterest=oiChange>0?clamp(tanh(oiChange*100)*Math.sign(priceChange),-1,1):clamp(tanh(priceChange*100)*0.35,-1,1);
 // rateBps is required to be unit-normalized by the upstream Delta adapter.
 // Do not let an undocumented funding-rate unit influence direction.
 const fundingPositionBias=funding.unitVerified===true?clamp(-tanh(funding.rateBps/8),-1,1):0;
 const book=books.at(-1),mid=(book.bidPrice+book.askPrice)/2,spreadBps=(book.askPrice-book.bidPrice)/mid*10000;
 if(!finite(spreadBps)||spreadBps<0||spreadBps>25) return {status:"WAIT",reason:"SPREAD_UNSAFE_OR_UNAVAILABLE"};
 const volatilityLiquidity=clamp(momentum*(1-spreadBps/50),-1,1);
 const atrFraction=(Math.max(...prices.slice(-24))-Math.min(...prices.slice(-24)))/lastPrice;
 return {status:"READY",snapshot:{
  observedAtMs:latest,dataQuality:"valid",price:lastPrice,microstructure:{spreadBps},
  volatility:{atrFraction},risk:{minRewardRisk:finite(options.minRewardRisk)?options.minRewardRisk:2},
  features:{marketStructure,momentum,volumeImbalance,openInterest,fundingPositionBias,volatilityLiquidity},
  diagnostics:{tradeEvents:trades.length,bookEvents:books.length,tickerEvents:ticker.length,buyVolume,sellVolume,returnVol,priceChangePercent:priceChange*100,openInterestChangePercent:oiChange*100}
 }};
}
module.exports={buildEventFeatures};
