/* Delta Exchange official REST history: OI:SYMBOL and FUNDING:SYMBOL.
   Missing series remain null; never substitute synthetic data. */
(()=>{"use strict";const API="https://api.india.delta.exchange/v2";
async function request(path,params={}){const u=new URL(API+path);Object.entries(params).forEach(([k,v])=>u.searchParams.set(k,String(v)));const r=await fetch(u);if(!r.ok)throw Error("HTTP "+r.status);const j=await r.json();if(!j.success)throw Error("Unsuccessful Delta response");return j.result}
const n=v=>v===null||v===undefined||v===""||!Number.isFinite(Number(v))?null:Number(v);
function lastTwo(a){if(!Array.isArray(a))return[];return a.map(x=>({time:n(x.time),close:n(x.close)})).filter(x=>x.close!==null).sort((x,y)=>x.time-y.time).slice(-2)}
async function getAnalysis(symbol){if(!symbol)throw Error("Symbol required");const end=Math.floor(Date.now()/1000),start=end-48*3600;
const tasks=await Promise.allSettled([
request("/tickers/"+encodeURIComponent(symbol)),
request("/history/candles",{resolution:"1h",symbol:"OI:"+symbol,start,end}),
request("/history/candles",{resolution:"1h",symbol:"FUNDING:"+symbol,start,end}),request("/history/candles",{resolution:"1h",symbol,start,end})
]);
const ticker=tasks[0].status==="fulfilled"?tasks[0].value:null;
const oi=tasks[1].status==="fulfilled"?lastTwo(tasks[1].value):[];
const funding=tasks[2].status==="fulfilled"?lastTwo(tasks[2].value):[];const priceBars=tasks[3].status==="fulfilled"?lastTwo(tasks[3].value):[];
const currentOI=n(ticker?.open_interest??ticker?.oi)??(oi.at(-1)?.close??null);
const previousOI=oi.length>=2?oi.at(-2).close:null;
const oiChange=currentOI!==null&&previousOI!==null&&previousOI!==0?(currentOI-previousOI)/Math.abs(previousOI)*100:null;
const fundingRate=n(ticker?.funding_rate)??(funding.at(-1)?.close??null);
const priceChange=priceBars.length>=2&&priceBars[0].close!==0?(priceBars[1].close-priceBars[0].close)/Math.abs(priceBars[0].close)*100:null;
const observations=[];if(oiChange!==null)observations.push("OI change between latest available hourly observations: "+oiChange.toFixed(3)+"%");if(fundingRate!==null)observations.push(fundingRate>0?"Positive funding: longs pay shorts":fundingRate<0?"Negative funding: shorts pay longs":"Funding approximately neutral");
return{symbol,currentOI,previousOI,oiChangePercent:oiChange,priceChangePercent:priceChange,fundingRate,fundingPercent:fundingRate===null?null:fundingRate*100,interpretation:{bias:oiChange===null?"PARTIAL DATA":priceChange===null?"OI SNAPSHOT":priceChange>0&&oiChange>0?"PRICE & OI RISING":priceChange<0&&oiChange>0?"PRICE DOWN · OI RISING":"MIXED POSITIONING",explanation:observations.join(". ")||"OI or funding history is not available for this contract.",observations},dataStatus:{ticker:tasks[0].status==="fulfilled",oiHistory:tasks[1].status==="fulfilled"&&oi.length>0,fundingHistory:tasks[2].status==="fulfilled"&&funding.length>0,priceHistory:tasks[3].status==="fulfilled"&&priceBars.length>=2},errors:tasks.map((x,i)=>x.status==="rejected"?["ticker","oiHistory","fundingHistory","priceHistory"][i]+": "+x.reason.message:null).filter(Boolean),updatedAt:Date.now()}}
window.DeltaOIFunding={getAnalysis}})();