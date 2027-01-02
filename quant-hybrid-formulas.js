/* DELTA AI IQ — Hybrid Quant Features (shadow-only)
 * These features are diagnostics until walk-forward validation approves weights.
 * No candle-volume proxy is mislabeled as trade-level CVD.
 */
(function(root){
"use strict";
const finite=x=>Number.isFinite(x);
function ker(closes,period=10){
 if(!Array.isArray(closes)||closes.length<period+1)return null;
 const w=closes.slice(-(period+1));
 if(!w.every(finite))return null;
 let path=0;for(let i=1;i<w.length;i++)path+=Math.abs(w[i]-w[i-1]);
 const net=Math.abs(w[w.length-1]-w[0]);
 return path===0?0:net/path;
}
function natr(candles,period=14){
 if(!Array.isArray(candles)||candles.length<period+1)return null;
 const w=candles.slice(-(period+1));if(!w.every(c=>c&&[c.high,c.low,c.close].every(finite)))return null;
 const tr=[];for(let i=1;i<w.length;i++){const c=w[i],p=w[i-1];tr.push(Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close)));}
 const atr=tr.slice(-period).reduce((a,b)=>a+b,0)/period,close=w[w.length-1].close;
 return close>0?atr/close*100:null;
}
function priceOiDivergence(rows,window=4){
 if(!Array.isArray(rows)||rows.length<window+1)return {status:"UNAVAILABLE",bias:null};
 const w=rows.slice(-(window+1));if(!w.every(x=>x&&finite(x.price)&&finite(x.oi)&&x.price>0&&x.oi>0))return {status:"UNAVAILABLE",bias:null};
 const p=(w.at(-1).price/w[0].price-1)*100,o=(w.at(-1).oi/w[0].oi-1)*100;
 let bias="NEUTRAL";
 if(p>0&&o<0)bias="PRICE_UP_OI_DOWN";
 else if(p<0&&o>0)bias="PRICE_DOWN_OI_UP";
 else if(p>0&&o>0)bias="PRICE_UP_OI_UP";
 else if(p<0&&o<0)bias="PRICE_DOWN_OI_DOWN";
 return {status:"READY",priceChangePct:p,oiChangePct:o,bias};
}
function expectedValue(trades){
 if(!Array.isArray(trades)||!trades.length)return {status:"INSUFFICIENT_SAMPLE",count:0,ev:null};
 const xs=trades.map(x=>typeof x==="number"?x:x&&x.netR).filter(finite);
 if(xs.length!==trades.length||!xs.length)return {status:"INVALID_SAMPLE",count:xs.length,ev:null};
 const wins=xs.filter(x=>x>0),losses=xs.filter(x=>x<0);
 const winRate=wins.length/xs.length,avgWin=wins.length?wins.reduce((a,b)=>a+b,0)/wins.length:0;
 const avgLoss=losses.length?Math.abs(losses.reduce((a,b)=>a+b,0)/losses.length):0;
 return {status:xs.length>=30?"READY":"PROVISIONAL",count:xs.length,winRate,avgWinR:avgWin,avgLossR:avgLoss,ev:winRate*avgWin-(1-winRate)*avgLoss};
}
function cvdFromTrades(trades){
 if(!Array.isArray(trades)||!trades.length)return {status:"UNAVAILABLE",cvd:null};
 let delta=0;
 for(const t of trades){
  if(!t||!finite(t.size)||t.size<0||!["buy","sell"].includes(String(t.side||"").toLowerCase()))return {status:"INVALID_TRADE_DATA",cvd:null};
  delta+=String(t.side).toLowerCase()==="buy"?t.size:-t.size;
 }
 return {status:"READY",cvd:delta,tradeCount:trades.length,source:"exchange trade events"};
}
function analyze(input){
 const closes=input?.closes||[],candles=input?.candles||[];
 return {
  ker:ker(closes),natrPct:natr(candles),
  priceOi:priceOiDivergence(input?.alignedPriceOi||[]),
  cvd:cvdFromTrades(input?.trades||[]),
  expectedValue:expectedValue(input?.closedTradeResults||[])
 };
}
root.DeltaQuantFeatures={ker,natr,priceOiDivergence,cvdFromTrades,expectedValue,analyze};
})(typeof window!=="undefined"?window:globalThis);
