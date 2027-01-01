/* DELTA AI IQ — Multi-Timeframe Trend Engine (SHADOW)
 * 1D major regime + 4H primary trend + 1H confirmation.
 * Closed Delta Exchange candles only. Does not control live signals yet.
 */
(function(){
"use strict";
const API="https://api.india.delta.exchange/v2";
const CFG={"1d":86400,"4h":14400,"1h":3600};
async function load(symbol,tf){
 const sec=CFG[tf],now=Math.floor(Date.now()/1000),end=now,start=end-sec*200;
 const u=new URL(API+"/history/candles");
 Object.entries({resolution:tf,symbol,start,end}).forEach(([k,v])=>u.searchParams.set(k,String(v)));
 const r=await fetch(u.toString(),{cache:"no-store"});if(!r.ok)throw Error("HTTP "+r.status);
 const j=await r.json();if(!j||j.success!==true||!Array.isArray(j.result))throw Error("Invalid candle response");
 const boundary=Math.floor(now/sec)*sec,map=new Map();
 let invalid=0,duplicates=0;
 for(const x of j.result){
  const c={time:Number(x.time),open:Number(x.open),high:Number(x.high),low:Number(x.low),close:Number(x.close),volume:Number(x.volume)};
  if(!Object.values(c).every(Number.isFinite)||c.close<=0||c.high<Math.max(c.open,c.close,c.low)||c.low>Math.min(c.open,c.close,c.high)){invalid++;continue;}
  if(c.time+sec>boundary)continue;
  if(map.has(c.time))duplicates++;
  map.set(c.time,c);
 }
 const a=[...map.values()].sort((x,y)=>x.time-y.time);
 if(a.length<100)throw Error("Insufficient closed history: "+a.length+" of 100 required (received "+j.result.length+")");
 const age=now-(a[a.length-1].time+sec);
 if(age<0||age>sec*2)throw Error("Stale candles: latest closed candle age "+age+" seconds");
 let gaps=0;
 for(let i=1;i<a.length;i++)if(a[i].time-a[i-1].time>sec)gaps++;
 if(invalid>0)throw Error("Invalid OHLC rows: "+invalid);
 if(duplicates>0)throw Error("Duplicate candle timestamps: "+duplicates);
 if(gaps>0)throw Error("Candle history has "+gaps+" timestamp gaps");
 a.quality={received:j.result.length,closed:a.length,invalid,duplicates,gaps,latestClosedAgeSeconds:age};
 return a;
}
const avg=a=>a.reduce((x,y)=>x+y,0)/a.length;
function ema(a,p){let e=avg(a.slice(0,p)),k=2/(p+1);for(let i=p;i<a.length;i++)e=a[i]*k+e*(1-k);return e;}
function rsi(a,p=14){
 let g=0,l=0;for(let i=1;i<=p;i++){let d=a[i]-a[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}
 g/=p;l/=p;for(let i=p+1;i<a.length;i++){let d=a[i]-a[i-1];g=(g*(p-1)+Math.max(d,0))/p;l=(l*(p-1)+Math.max(-d,0))/p;}
 return l===0?(g===0?50:100):100-100/(1+g/l);
}
function dmi(c,p=14){
 let tr=[],pd=[],md=[];
 for(let i=1;i<c.length;i++){let x=c[i],y=c[i-1],up=x.high-y.high,dn=y.low-x.low;
 tr.push(Math.max(x.high-x.low,Math.abs(x.high-y.close),Math.abs(x.low-y.close)));
 pd.push(up>dn&&up>0?up:0);md.push(dn>up&&dn>0?dn:0);}
 let dx=[],plus=0,minus=0;
 for(let i=p-1;i<tr.length;i++){let t=tr.slice(i-p+1,i+1).reduce((a,b)=>a+b,0);if(!t)continue;
 plus=100*pd.slice(i-p+1,i+1).reduce((a,b)=>a+b,0)/t;minus=100*md.slice(i-p+1,i+1).reduce((a,b)=>a+b,0)/t;
 dx.push(100*Math.abs(plus-minus)/Math.max(plus+minus,1e-9));}
 return {adx:dx.length?avg(dx.slice(-p)):null,plusDI:plus,minusDI:minus};
}
function structure(c){
 let hs=[],ls=[];
 for(let i=2;i<c.length-2;i++){
  if(c[i].high>c[i-1].high&&c[i].high>c[i-2].high&&c[i].high>=c[i+1].high&&c[i].high>=c[i+2].high)hs.push(c[i].high);
  if(c[i].low<c[i-1].low&&c[i].low<c[i-2].low&&c[i].low<=c[i+1].low&&c[i].low<=c[i+2].low)ls.push(c[i].low);
 }
 if(hs.length<2||ls.length<2)return "UNCONFIRMED";
 if(hs.at(-1)>hs.at(-2)&&ls.at(-1)>ls.at(-2))return "BULLISH";
 if(hs.at(-1)<hs.at(-2)&&ls.at(-1)<ls.at(-2))return "BEARISH";
 return "MIXED";
}
function calc(c,tf){
 const a=c.map(x=>x.close),price=a.at(-1),e20=ema(a,20),e50=ema(a,50),e100=ema(a,100),rv=rsi(a),dm=dmi(c),st=structure(c);
 let bull=0,bear=0;
 if(price>e20)bull+=15;else if(price<e20)bear+=15;
 if(e20>e50)bull+=20;else if(e20<e50)bear+=20;
 if(e50>e100)bull+=15;else if(e50<e100)bear+=15;
 if(rv>52)bull+=15;else if(rv<48)bear+=15;
 if(dm.plusDI>dm.minusDI)bull+=15;else if(dm.minusDI>dm.plusDI)bear+=15;
 if(st==="BULLISH")bull+=20;else if(st==="BEARISH")bear+=20;
 const gap=Math.abs(bull-bear),trend=bull>=55&&gap>=20?"BULLISH":bear>=55&&gap>=20?"BEARISH":"NEUTRAL";
 return {timeframe:tf,trend,bullishScore:bull,bearishScore:bear,price,ema20:e20,ema50:e50,ema100:e100,rsi14:rv,adx14:dm.adx,plusDI:dm.plusDI,minusDI:dm.minusDI,structure:st,candleTime:c.at(-1).time,candlesUsed:c.length,dataQuality:c.quality||null,status:"READY"};
}
async function one(symbol,tf){try{return calc(await load(symbol,tf),tf);}catch(e){return {timeframe:tf,trend:"UNAVAILABLE",status:"UNAVAILABLE",error:e.message};}}
async function analyze(symbol){
 const [daily,fourHour,oneHour]=await Promise.all([one(symbol,"1d"),one(symbol,"4h"),one(symbol,"1h")]);
 let proposedSide="WAIT",reason="Higher-timeframe data unavailable, neutral, or conflicting.";
 if([daily,fourHour,oneHour].every(x=>x.status==="READY")){
  if([daily,fourHour,oneHour].every(x=>x.trend==="BULLISH")){proposedSide="LONG";reason="1D, 4H and 1H trends aligned bullish.";}
  else if([daily,fourHour,oneHour].every(x=>x.trend==="BEARISH")){proposedSide="SHORT";reason="1D, 4H and 1H trends aligned bearish.";}
  else reason="1D, 4H and 1H are not fully aligned; conservative WAIT.";
 }
 return {symbol,daily,fourHour,oneHour,proposedSide,reason,mode:"SHADOW — not controlling live signal",updatedAt:Date.now()};
}
window.DeltaMultiTimeframe={analyze};
})();