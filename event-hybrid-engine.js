/* DELTA AI IQ — Independent Event-Based Hybrid Engine
 * New formula family only. No candle timeframe, EMA, RSI, MACD, ADX,
 * Supertrend, BOS/CHoCH, or legacy decision weights.
 * Read-only public Delta Exchange data. No order execution.
 */
(function(root){
"use strict";
const API="https://api.india.delta.exchange/v2";
const STORE="delta-ai-iq-event-engine-v1";
const finite=Number.isFinite;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const num=x=>{const n=Number(x);return Number.isFinite(n)?n:null;};
function readStore(){
 try{return JSON.parse(root.localStorage?.getItem(STORE)||"{}");}catch(_){return {};}
}
function writeStore(s){
 try{root.localStorage?.setItem(STORE,JSON.stringify(s));}catch(_){}
}
async function get(path){
 const r=await fetch(API+path,{cache:"no-store",headers:{Accept:"application/json"}});
 if(!r.ok)throw Error("Delta API HTTP "+r.status+" "+path);
 const j=await r.json();if(!j||j.success!==true)throw Error("Invalid Delta API response: "+path);
 return j.result;
}
function extractTicker(x){
 const t=Array.isArray(x)?x[0]:x;
 if(!t)throw Error("Ticker unavailable");
 const price=num(t.mark_price)||num(t.close)||num(t.last_price)||num(t.price);
 const oi=num(t.open_interest)||num(t.oi);
 if(!(price>0)||!(oi>0))throw Error("Ticker price/OI missing");
 return {price,oi,volume:num(t.turnover_usd)||num(t.turnover)||num(t.volume)||0,fundingRate:num(t.funding_rate)};
}
function ker(values){
 if(values.length<12)return null;
 const w=values.slice(-13);let path=0;
 for(let i=1;i<w.length;i++)path+=Math.abs(w[i]-w[i-1]);
 return path>0?Math.abs(w.at(-1)-w[0])/path:0;
}
function tradeStats(trades){
 if(!Array.isArray(trades)||!trades.length)return {ready:false,cvd:null,deltaRatio:null,count:0};
 let buy=0,sell=0,high=-Infinity,low=Infinity,first=null,last=null;
 for(const t of trades){
  const p=num(t.price),s=num(t.size);
  // Delta's public trades schema defines side as aggressor direction.
  // Maker/taker role alone does not identify buy vs sell; never infer direction from it.
  const rawSide=String(t.side||"").toLowerCase();
  const side=(rawSide==="buy"||rawSide==="sell")?rawSide:"";
  if(!(p>0)||!(s>=0)||!["buy","sell"].includes(side))return {ready:false,cvd:null,deltaRatio:null,count:trades.length};
  if(first===null)first=p;last=p;high=Math.max(high,p);low=Math.min(low,p);
  if(side==="buy")buy+=s;else sell+=s;
 }
 const total=buy+sell;
 return {ready:trades.length>=20,cvd:buy-sell,deltaRatio:total>0?(buy-sell)/total:null,count:trades.length,buyVolume:buy,sellVolume:sell,high,low,first,last};
}
function natrFromTrades(trades,period=10){
 if(!Array.isArray(trades)||trades.length<(period+1)*5)return null;
 const bars=[];
 for(let i=0;i+4<trades.length;i+=5){
  const g=trades.slice(i,i+5),prices=g.map(x=>num(x.price));
  if(!prices.every(x=>x>0))continue;
  bars.push({high:Math.max(...prices),low:Math.min(...prices),close:prices.at(-1)});
 }
 if(bars.length<period+1)return null;
 const w=bars.slice(-(period+1));let sum=0;
 for(let i=1;i<w.length;i++){
  const c=w[i],p=w[i-1];
  sum+=Math.max(c.high-c.low,Math.abs(c.high-p.close),Math.abs(c.low-p.close));
 }
 const atr=sum/period,close=w.at(-1).close;
 return close>0?atr/close*100:null;
}
function bookImbalance(book){
 const buys=book?.buy||[],sells=book?.sell||[];
 const sum=a=>a.slice(0,10).reduce((n,x)=>n+(num(x.size)||num(x.depth)||0),0);
 const b=sum(buys),s=sum(sells),total=b+s;
 return total>0?{buy:b,sell:s,ratio:(b-s)/total}:null;
}
function priceOi(history){
 if(history.length<2)return {ready:false,bias:null};
 const a=history[0],b=history.at(-1);
 if(!(a.price>0&&b.price>0&&a.oi>0&&b.oi>0))return {ready:false,bias:null};
 const p=(b.price/a.price-1)*100,o=(b.oi/a.oi-1)*100;
 let bias="NEUTRAL";
 if(p>0&&o>0)bias="LONG_BUILDUP";
 else if(p<0&&o>0)bias="SHORT_BUILDUP";
 else if(p>0&&o<0)bias="SHORT_COVERING";
 else if(p<0&&o<0)bias="LONG_UNWINDING";
 return {ready:true,priceChangePct:p,oiChangePct:o,bias};
}
function expectedValue(outcomes){
 if(outcomes.length<30)return {ready:false,count:outcomes.length,evR:null,reason:"Need 30 matured paper outcomes"};
 const xs=outcomes.slice(-100).map(x=>x.r);
 if(!xs.every(finite))return {ready:false,count:xs.length,evR:null,reason:"Invalid paper outcome sample"};
 return {ready:true,count:xs.length,evR:xs.reduce((a,b)=>a+b,0)/xs.length,reason:"Rolling realized paper expectancy"};
}
function updatePaper(symbol,price,state){
 const active=state.active||{};
 const old=active[symbol];
 if(old&&old.side&&finite(price)){
  const hitSL=old.side==="LONG"?price<=old.stop:price>=old.stop;
  const hitTP=old.side==="LONG"?price>=old.target:price<=old.target;
  if(hitSL||hitTP){
   state.outcomes=state.outcomes||[];
   state.outcomes.push({symbol,r:hitTP?1.5:-1,at:Date.now()});
   delete active[symbol];
  }
 }
 state.active=active;
}
function decide(input){
 const {ticker,history,trades,book}=input;
 const k=ker(history.map(x=>x.price));
 const flow=tradeStats(trades),vol=natrFromTrades(trades);
 const oi=priceOi(history),depth=bookImbalance(book);
 const ev=expectedValue(input.outcomes||[]);
 const direction=history.length>=13&&history.at(-1).price>history.at(-13).price?"LONG":
                 history.length>=13&&history.at(-1).price<history.at(-13).price?"SHORT":"WAIT";
 const reasons=[];
 if(k===null)reasons.push("KER sample insufficient");
 else if(k<0.30)reasons.push("KER efficiency below 0.30");
 if(!flow.ready)reasons.push("Insufficient validated real trade events for CVD");
 if(vol===null)reasons.push("Event-based NATR sample insufficient");
 if(!oi.ready)reasons.push("Price/OI observation history insufficient");
 if(!depth)reasons.push("Order-book depth unavailable");
 if(!ev.ready)reasons.push(ev.reason);
 const cvdSide=flow.deltaRatio>0.08?"LONG":flow.deltaRatio< -0.08?"SHORT":"WAIT";
 const bookSide=depth&&depth.ratio>0.10?"LONG":depth&&depth.ratio< -0.10?"SHORT":"WAIT";
 const oiSide=oi.bias==="LONG_BUILDUP"?"LONG":oi.bias==="SHORT_BUILDUP"?"SHORT":"WAIT";
 const natrValid=vol!==null&&vol>0.01&&vol<8;
 const aligned=direction!=="WAIT"&&direction===cvdSide&&direction===bookSide&&direction===oiSide;
 const candidate=!!(k>=0.30&&natrValid&&flow.ready&&oi.ready&&depth&&aligned);
 const approved=!!(candidate&&(!ev.ready||ev.evR>0));
 const side=approved?direction:"WAIT";
 const risk=ticker.price*(vol||0)/100*1.5;
 return {
  symbol:input.symbol,side,entry:ticker.price,
  stopLoss:approved?(side==="LONG"?ticker.price-risk:ticker.price+risk):null,
  target:approved?(side==="LONG"?ticker.price+risk*1.5:ticker.price-risk*1.5):null,
  metrics:{ker:k,natrPct:vol,cvd:flow.cvd,cvdRatio:flow.deltaRatio,tradeCount:flow.count,fundingRate:ticker.fundingRate,fundingUnit:"unverified — informational only",
   orderBookImbalance:depth?.ratio??null,priceOiBias:oi.bias,priceChangePct:oi.priceChangePct??null,
   oiChangePct:oi.oiChangePct??null,expectedValueR:ev.evR,evSample:ev.count},
  candidateSide:candidate?direction:"WAIT",
  reasons:approved?(ev.ready?["New event-based conditions aligned; positive paper expectancy confirmed."]:["Initial paper-validation signal: structural event conditions aligned; expectancy sample is still building."]):reasons.concat([
   !aligned?"KER direction, CVD, order book and OI are not fully aligned":""
  ]).filter(Boolean),
  dataReady:{ker:k!==null,natr:vol!==null,cvd:flow.ready,priceOi:oi.ready,orderBook:!!depth,ev:ev.ready},
  mode:"NEW EVENT-BASED FORMULAS ONLY — no timeframe",
  updatedAt:Date.now()
 };
}
async function scan(symbol){
 const [rawTicker,book,trades]=await Promise.all([
  get("/tickers/"+encodeURIComponent(symbol)),
  get("/l2orderbook/"+encodeURIComponent(symbol)+"?depth=15"),
  get("/trades/"+encodeURIComponent(symbol))
 ]);
 const ticker=extractTicker(rawTicker),tradeRows=Array.isArray(trades)?trades:(trades?.trades||[]);
 const state=readStore(),by=state.symbols||{};
 const rows=by[symbol]||[];
 rows.push({at:Date.now(),price:ticker.price,oi:ticker.oi});
 const history=rows.slice(-80);by[symbol]=history;state.symbols=by;
 state.outcomes=state.outcomes||[];updatePaper(symbol,ticker.price,state);
 const result=decide({symbol,ticker,history,trades:tradeRows,book,outcomes:state.outcomes});
 if(result.candidateSide!=="WAIT"&&!state.active?.[symbol]){
  state.active=state.active||{};
  const risk=ticker.price*(result.metrics.natrPct||0)/100*1.5;
  state.active[symbol]={side:result.candidateSide,stop:result.candidateSide==="LONG"?ticker.price-risk:ticker.price+risk,target:result.candidateSide==="LONG"?ticker.price+risk*1.5:ticker.price-risk*1.5};
 }
 writeStore(state);
 return result;
}
root.DeltaEventHybrid={scan,decide,ker,tradeStats,natrFromTrades,priceOi,expectedValue};
})(typeof window!=="undefined"?window:globalThis);
