/* DELTA AI IQ dashboard: same Hybrid Intelligence engine as scanner.
   Lists are based on absolute directional score out of 100, never buyer/seller pressure. */
(()=>{"use strict";
const API="https://api.india.delta.exchange/v2";
const $=id=>document.getElementById(id);
const n=v=>Number.isFinite(Number(v))?Number(v):0;
const fmt=v=>Number(v).toLocaleString("en-US",{maximumFractionDigits:6});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function getJSON(url){const r=await fetch(url);if(!r.ok)throw Error("HTTP "+r.status);const j=await r.json();if(!j.success)throw Error("Delta API unsuccessful");return j.result}
function card(x,side){
 const s=x.s,score=side==="LONG"?n(s.longScore):n(s.shortScore),pct=Math.max(0,Math.min(100,score));
 const color=side==="LONG"?"green":"red",name=side==="LONG"?"BULLISH":"BEARISH";
 return '<article class="panel"><div class="toolbar"><b>'+esc(s.symbol)+'</b><span class="big '+color+'">'+pct+'%</span></div><div class="sentiment-track"><i class="'+(side==="LONG"?"bullish-fill":"bearish-fill")+'" style="width:'+pct+'%"></i></div><div class="sentiment-row"><span>'+name+' STRENGTH</span><b class="'+color+'">'+pct+'/100</b></div><div class="sentiment-row"><span>Opposite score</span><b>'+Math.round(side==="LONG"?n(s.shortScore):n(s.longScore))+'/100</b></div><div class="sentiment-row"><span>Signal decision</span><b class="'+(s.side==="LONG"?"green":s.side==="SHORT"?"red":"yellow")+'">'+esc(s.side||"WAIT")+'</b></div><div class="sentiment-row"><span>Entry price</span><b>'+fmt(s.entry)+'</b></div><div class="sentiment-row"><span>15m confluence</span><b>'+esc(x.mtf?.oneHour?.trend||"UNAVAILABLE")+' / '+esc(x.mtf?.fourHour?.trend||"UNAVAILABLE")+'</b></div></article>';
}
function renderLiquidity(rows){
 const box=$("dashLiquidity");if(!box)return;
 const valid=rows.filter(x=>x.bid&&x.ask);
 if(!valid.length){box.innerHTML='<p class="note">Live bid/ask depth unavailable for the sampled contracts.</p>';return}
 box.innerHTML='<div class="tablebox"><table><thead><tr><th>CONTRACT</th><th>LARGEST BID WALL</th><th>BID SIZE</th><th>LARGEST ASK WALL</th><th>ASK SIZE</th></tr></thead><tbody>'+valid.map(x=>'<tr><td><b>'+esc(x.symbol)+'</b></td><td class="green">'+fmt(x.bid.price)+'</td><td>'+fmt(x.bid.size)+' contracts</td><td class="red">'+fmt(x.ask.price)+'</td><td>'+fmt(x.ask.size)+' contracts</td></tr>').join("")+'</tbody></table></div>';
}
async function readLiquidity(symbol){
 const result=await getJSON(API+"/l2orderbook/"+encodeURIComponent(symbol)+"?depth=20");
 const bids=Array.isArray(result.buy)?result.buy:[],asks=Array.isArray(result.sell)?result.sell:[];
 const largest=a=>a.map(x=>({price:n(x.price),size:n(x.size)})).filter(x=>x.price>0&&x.size>0).sort((a,b)=>b.size-a.size)[0]||null;
 return {symbol,bid:largest(bids),ask:largest(asks)};
}
function render(items,errors){
 const bulls=items.filter(x=>n(x.s.longScore)>=75&&n(x.s.longScore)-n(x.s.shortScore)>=20).sort((a,b)=>n(b.s.longScore)-n(a.s.longScore)).slice(0,15);
 const bears=items.filter(x=>n(x.s.shortScore)>=75&&n(x.s.shortScore)-n(x.s.longScore)>=20).sort((a,b)=>n(b.s.shortScore)-n(a.s.shortScore)).slice(0,15);
 $("dashBullList").innerHTML=bulls.length?bulls.map(x=>card(x,"LONG")).join(""):'<p class="note">Abhi koi contract 75% bullish strength aur 20-point lead ki condition pass nahi karta.</p>';
 $("dashBearList").innerHTML=bears.length?bears.map(x=>card(x,"SHORT")).join(""):'<p class="note">Abhi koi contract 75% bearish strength aur 20-point lead ki condition pass nahi karta.</p>';
 $("dashSignalStatus").textContent="Updated "+new Date().toLocaleTimeString()+" · "+items.length+" analysed · "+errors+" unavailable · Top 15 each";
}
let running=false;
async function scanLists(){
 if(running)return;running=true;
 const status=$("dashSignalStatus");if(!status)return;
 status.textContent="Analysing top-volume futures with Hybrid Intelligence…";
 try{
  const [products,tickers]=await Promise.all([getJSON(API+"/products?contract_types=perpetual_futures&states=live"),getJSON(API+"/tickers?contract_types=perpetual_futures")]);
  const allowed=new Set((products||[]).map(x=>x.symbol));
  const universe=(tickers||[]).filter(x=>allowed.has(x.symbol)).map(x=>({symbol:x.symbol,volume:n(x.turnover_usd??x.turnover??x.volume)})).filter(x=>x.volume>0).sort((a,b)=>b.volume-a.volume).slice(0,25);
  if(!universe.length)throw Error("No live perpetual futures found");
  const results=[];let errors=0;
  for(let i=0;i<universe.length;i+=2){
   const batch=await Promise.all(universe.slice(i,i+2).map(async c=>{
    try{
     const candles=await window.DeltaSignalEngine.getCandles(c.symbol);
     const base=window.DeltaSignalEngine.calculate(candles,c.symbol);
     const [oi,mtf]=await Promise.all([window.DeltaOIFunding.getAnalysis(c.symbol).catch(()=>null),window.DeltaMultiTimeframe.analyze(c.symbol).catch(()=>null)]);
     const s=window.DeltaHybridIntelligence.evaluate(candles,base,oi,mtf);
     return {s,oi,mtf};
    }catch(e){errors++;return null}
   }));
   results.push(...batch.filter(Boolean));
   status.textContent="Hybrid scan "+Math.min(i+2,universe.length)+"/"+universe.length+" · "+results.length+" complete";
  }
  render(results,errors);
  const liq=[];for(let i=0;i<universe.length;i+=5){const batch=await Promise.all(universe.slice(i,i+5).map(c=>readLiquidity(c.symbol).catch(()=>null)));liq.push(...batch.filter(Boolean));}
  renderLiquidity(liq);
 }catch(e){status.textContent="Signal lists unavailable: "+e.message}
 finally{running=false}
}
window.DeltaDashboardSignals={refresh:scanLists};
scanLists();setInterval(scanLists,15*60*1000);
})();