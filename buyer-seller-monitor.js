/* DELTA AI IQ — Buyer/Seller Flow Monitor
   Uses real public aggressor trades + L2 orderbook. Not a trend/profit probability. */
(()=>{"use strict";
const API="https://api.india.delta.exchange/v2";
const $=id=>document.getElementById(id);
const num=v=>{const n=Number(v);return Number.isFinite(n)?n:0};
const fmt=v=>num(v).toLocaleString("en-US",{maximumFractionDigits:2});
const short=v=>num(v).toLocaleString("en-US",{notation:"compact",maximumFractionDigits:2});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
async function json(url){const r=await fetch(url);if(!r.ok)throw Error("HTTP "+r.status);const j=await r.json();if(!j.success)throw Error("API response unsuccessful");return j.result}
function tradeRows(result){if(Array.isArray(result))return result;if(Array.isArray(result?.trades))return result.trades;if(Array.isArray(result?.result?.trades))return result.result.trades;return []}
function levels(result,key){const a=result?.[key];if(Array.isArray(a))return a;if(Array.isArray(result?.[key==="buy"?"bids":"asks"]))return result[key==="buy"?"bids":"asks"];return []}
async function analyse(symbol){
 const [tr,ob]=await Promise.all([json(API+"/trades/"+encodeURIComponent(symbol)),json(API+"/l2orderbook/"+encodeURIComponent(symbol)+"?depth=20")]);
 const trades=tradeRows(tr),sideOf=x=>{const side=String(x.side||"").toLowerCase();if(side==="buy"||side==="sell")return side;const buyer=String(x.buyer_role||"").toLowerCase(),seller=String(x.seller_role||"").toLowerCase();if(buyer==="taker")return "buy";if(seller==="taker")return "sell";return null;},buy=trades.filter(x=>sideOf(x)==="buy").reduce((s,x)=>s+num(x.size),0),sell=trades.filter(x=>sideOf(x)==="sell").reduce((s,x)=>s+num(x.size),0),total=buy+sell;
 const bids=levels(ob,"buy"),asks=levels(ob,"sell");
 const bidValue=bids.reduce((s,x)=>s+num(x.price)*num(x.size),0),askValue=asks.reduce((s,x)=>s+num(x.price)*num(x.size),0),bookTotal=bidValue+askValue;
 if(!total||!bookTotal||!trades.length)throw Error("Trade-flow/orderbook data incomplete or aggressor side unavailable");
 const tradeBuy=buy/total,bookBuy=bidValue/bookTotal;
 const buyer=Math.round((tradeBuy*.75+bookBuy*.25)*100),seller=100-buyer;
 const latest=trades.reduce((m,x)=>Math.max(m,num(x.timestamp)),0);
 return {symbol,buyer,seller,buy,sell,bidValue,askValue,count:trades.length,latest};
}
function row(x,side){
 const score=side==="BUY"?x.buyer:x.seller,vol=side==="BUY"?x.buy:x.sell;
 return '<article class="panel"><div class="toolbar"><b>'+esc(x.symbol)+'</b><span class="big '+(side==="BUY"?"green":"red")+'">'+score+'/100</span></div><div class="sentiment-track"><i class="'+(side==="BUY"?"bullish-fill":"bearish-fill")+'" style="width:'+score+'%"></i></div><div class="grid"><div><small>Aggressor '+(side==="BUY"?"buy":"sell")+' volume</small><b>'+fmt(vol)+'</b></div><div><small>Opposite volume</small><b>'+fmt(side==="BUY"?x.sell:x.buy)+'</b></div><div><small>Orderbook '+(side==="BUY"?"bid":"ask")+'</small><b>$'+short(side==="BUY"?x.bidValue:x.askValue)+'</b></div><div><small>Trade sample</small><b>'+x.count+' fills</b></div></div></article>';
}
async function load(){
 const status=$("flowStatus");if(!status)return;
 status.textContent="Fetching live trades + L2 orderbook…";
 $("strongBuyers").innerHTML="";$("strongSellers").innerHTML="";
 try{
  const [products,tickers]=await Promise.all([json(API+"/products?contract_types=perpetual_futures&states=live"),json(API+"/tickers?contract_types=perpetual_futures")]);
  const allowed=new Set((products||[]).map(p=>p.symbol));
  const universe=(tickers||[]).filter(t=>allowed.has(t.symbol)).map(t=>({symbol:t.symbol,volume:num(t.turnover_usd??t.turnover??t.volume)})).filter(t=>t.volume>0).sort((a,b)=>b.volume-a.volume).slice(0,25);
  if(!universe.length)throw Error("No live perpetual futures returned");
  const results=[],failed=[];
  for(let i=0;i<universe.length;i+=3){
   const batch=await Promise.all(universe.slice(i,i+3).map(async c=>{try{return await analyse(c.symbol)}catch(e){failed.push(c.symbol);return null}}));
   results.push(...batch.filter(Boolean));status.textContent="Measuring buyer/seller pressure "+Math.min(i+3,universe.length)+"/"+universe.length;
  }
  const buyers=results.filter(x=>x.buyer>=75&&x.buyer-x.seller>=15).sort((a,b)=>b.buyer-a.buyer);
  const sellers=results.filter(x=>x.seller>=75&&x.seller-x.buyer>=15).sort((a,b)=>b.seller-a.seller);
  $("strongBuyers").innerHTML=buyers.length?buyers.map(x=>row(x,"BUY")).join(""):'<p class="note">No contract currently meets the strong-buyer rule (≥75/100 and ≥15-point lead).</p>';
  $("strongSellers").innerHTML=sellers.length?sellers.map(x=>row(x,"SELL")).join(""):'<p class="note">No contract currently meets the strong-seller rule (≥75/100 and ≥15-point lead).</p>';
  status.textContent="Updated "+new Date().toLocaleTimeString()+" · "+results.length+" measured · "+failed.length+" unavailable · top 25 by turnover";
 }catch(e){status.textContent="Buyer/seller data unavailable: "+e.message}
}
window.DeltaFlowMonitor={refresh:load};load();setInterval(load,5*60*1000);
})();