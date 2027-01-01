/* DELTA AI IQ — Backtest Lab v2
 * Historical sequential simulation using real closed Delta Exchange 15m candles.
 * Signal uses candle i close; entry is next candle open. One position at a time.
 * Account return uses fixed 1% equity risk per trade; costs are charged on notional.
 * Gap-aware stop/target fills; if both levels are touched in one candle, stop first.
 * This is NOT yet the full historical 1D/4H/1H + OI hybrid walk-forward test.
 */
(function(){
"use strict";
const API="https://api.india.delta.exchange/v2";
const INTERVAL=900,MAX_BARS=2000,WARMUP=100,MAX_HOLD=16,RISK_PER_TRADE_PCT=1;
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:0;
function ema(v,p){if(v.length<p)return[];const o=[];let x=avg(v.slice(0,p));o[p-1]=x;const k=2/(p+1);for(let i=p;i<v.length;i++){x=(v[i]-x)*k+x;o[i]=x;}return o;}
function rsi(v,p=14){if(v.length<=p)return NaN;let g=0,l=0;for(let i=1;i<=p;i++){const d=v[i]-v[i-1];g+=Math.max(d,0);l+=Math.max(-d,0);}g/=p;l/=p;for(let i=p+1;i<v.length;i++){const d=v[i]-v[i-1];g=(g*(p-1)+Math.max(d,0))/p;l=(l*(p-1)+Math.max(-d,0))/p;}return l===0?100:100-100/(1+g/l);}
function atr(c,p=14){const tr=[];for(let i=1;i<c.length;i++){const x=c[i],q=c[i-1];tr.push(Math.max(x.high-x.low,Math.abs(x.high-q.close),Math.abs(x.low-q.close)));}return avg(tr.slice(-p));}
function adx(c,p=14){const plus=[],minus=[],tr=[];for(let i=1;i<c.length;i++){const x=c[i],q=c[i-1],u=x.high-q.high,d=q.low-x.low;plus.push(u>d&&u>0?u:0);minus.push(d>u&&d>0?d:0);tr.push(Math.max(x.high-x.low,Math.abs(x.high-q.close),Math.abs(x.low-q.close)));}const dx=[];for(let i=p-1;i<tr.length;i++){const t=avg(tr.slice(i-p+1,i+1))*p;if(!t)continue;const a=plus.slice(i-p+1,i+1).reduce((x,y)=>x+y,0),b=minus.slice(i-p+1,i+1).reduce((x,y)=>x+y,0),x=100*a/t,y=100*b/t;dx.push(100*Math.abs(x-y)/Math.max(x+y,1e-9));}return avg(dx.slice(-p));}
function score(c){
 const close=c.map(x=>x.close),vol=c.map(x=>x.volume||0),n=close.length-1,e20=ema(close,20),e50=ema(close,50),e100=ema(close,100),rv=rsi(close),av=atr(c),ax=adx(c);
 if(!Number.isFinite(e20[n])||!Number.isFinite(e50[n])||!Number.isFinite(e100[n])||!Number.isFinite(rv)||!Number.isFinite(av)||av<=0||!Number.isFinite(ax))return null;
 const f=ema(close,12),s=ema(close,26),line=[];for(let i=0;i<close.length;i++)if(f[i]!==undefined&&s[i]!==undefined)line.push(f[i]-s[i]);const sig=ema(line,9),hist=line.length&&sig.length?line[line.length-1]-sig[sig.length-1]:0;
 const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));let bull=0,bear=0;
 if(close[n]>e20[n])bull+=10;else if(close[n]<e20[n])bear+=10;
 if(e20[n]>e50[n])bull+=10;else if(e20[n]<e50[n])bear+=10;
 if(e50[n]>e100[n])bull+=10;else if(e50[n]<e100[n])bear+=10;
 bull+=clamp((rv-45)/20,0,1)*15;bear+=clamp((55-rv)/20,0,1)*15;
 if(hist>0)bull+=15;else if(hist<0)bear+=15;
 const strength=clamp((ax-15)/25,0,1)*15;if(e20[n]>e50[n])bull+=strength;else if(e20[n]<e50[n])bear+=strength;
 const avol=avg(vol.slice(-21,-1));if(avol>0&&vol[n]>avol){if(close[n]>close[n-1])bull+=10;else if(close[n]<close[n-1])bear+=10;}
 const impulse=clamp(Math.abs(close[n]-close[n-1])/av,0,1)*15;if(close[n]>close[n-1])bull+=impulse;else if(close[n]<close[n-1])bear+=impulse;
 bull=Math.round(clamp(bull,0,100));bear=Math.round(clamp(bear,0,100));
 const side=Math.max(bull,bear)>=55&&Math.abs(bull-bear)>=12?(bull>bear?"LONG":"SHORT"):"WAIT";
 return {side,bull,bear,price:close[n],atr:av,rsi:rv,adx:ax,ema20:e20[n],dist:(close[n]-e20[n])/av,candleUp:c[n].close>c[n].open};
}
function simulate(c,i,s,feePct){
 const entry=c[i+1].open,risk=s.atr*1.5,long=s.side==="LONG",stop=long?entry-risk:entry+risk,target=long?entry+risk:entry-risk;
 const end=Math.min(c.length-1,i+MAX_HOLD),stopPct=risk/entry*100;let exit=c[end].close,reason="TIME",exitIndex=end;
 for(let j=i+1;j<=end;j++){
  const x=c[j];
  // A gap through the stop is filled at the worse opening price.
  if(long?x.open<=stop:x.open>=stop){exit=x.open;reason="SL_GAP";exitIndex=j;break;}
  // A favorable gap through target is filled at the opening price.
  if(long?x.open>=target:x.open<=target){exit=x.open;reason="T1_GAP";exitIndex=j;break;}
  const hitSL=long?x.low<=stop:x.high>=stop,hitTP=long?x.high>=target:x.low<=target;
  if(hitSL){exit=stop;reason="SL";exitIndex=j;break;}
  if(hitTP){exit=target;reason="T1";exitIndex=j;break;}
 }
 const grossPricePct=(long?(exit-entry):(entry-exit))/entry*100;
 const netPricePct=grossPricePct-feePct;
 // Position is sized so the initial stop risks 1% of current account equity.
 const equityReturnPct=(netPricePct/stopPct)*RISK_PER_TRADE_PCT;
 return {grossPricePct,netPricePct,equityReturnPct,reason,bars:exitIndex-(i+1)+1,stopPct};
}
function stats(rows){
 if(!rows.length)return {trades:0};
 const wins=rows.filter(x=>x.equityReturnPct>0),grossProfit=rows.filter(x=>x.equityReturnPct>0).reduce((a,x)=>a+x.equityReturnPct,0),grossLoss=Math.abs(rows.filter(x=>x.equityReturnPct<0).reduce((a,x)=>a+x.equityReturnPct,0));
 let equity=1,peak=1,dd=0,sumTrade=0;for(const x of rows){sumTrade+=x.equityReturnPct;equity*=Math.max(0.000001,1+x.equityReturnPct/100);peak=Math.max(peak,equity);dd=Math.max(dd,(peak-equity)/peak*100);}
 const reasons=rows.map(x=>x.reason);
 return {trades:rows.length,wins:wins.length,losses:rows.length-wins.length,winRate:+(wins.length/rows.length*100).toFixed(1),netReturnPct:+((equity-1)*100).toFixed(3),sumTradeReturnsPct:+sumTrade.toFixed(3),avgReturnPerTradePct:+(sumTrade/rows.length).toFixed(3),profitFactor:grossLoss?+(grossProfit/grossLoss).toFixed(2):grossProfit?"∞":"0",maxDrawdownPct:+dd.toFixed(3),sl:reasons.filter(x=>x.startsWith("SL")).length,t1:reasons.filter(x=>x.startsWith("T1")).length,time:reasons.filter(x=>x==="TIME").length};
}
async function fetchProduct(symbol){
 const res=await fetch(API+"/products/"+encodeURIComponent(symbol),{cache:"no-store"});
 if(!res.ok)throw Error("Delta product API HTTP "+res.status);
 const j=await res.json();if(!j.success||!j.result||j.result.symbol!==symbol)throw Error("Product specification unavailable for "+symbol);
 const p=j.result;
 return {symbol:p.symbol,description:p.description||p.short_description||"",contractType:p.contract_type||"UNKNOWN",state:p.state||"UNKNOWN",tradingStatus:p.trading_status||"UNKNOWN",notionalType:p.notional_type||"UNKNOWN",contractValue:p.contract_value??null,contractUnitCurrency:p.contract_unit_currency||"",tickSize:p.tick_size??null,settlingAsset:p.settling_asset?.symbol||"",quotingAsset:p.quoting_asset?.symbol||"",underlyingAsset:p.underlying_asset?.symbol||"",isQuanto:!!p.is_quanto,makerCommissionRate:p.maker_commission_rate??null,takerCommissionRate:p.taker_commission_rate??null,positionSizeLimit:p.position_size_limit??null,positionNotionalLimit:p.position_notional_limit??null};
}
async function fetchCandles(symbol){
 const end=Math.floor(Date.now()/1000),start=end-INTERVAL*MAX_BARS,url=new URL(API+"/history/candles");
 Object.entries({resolution:"15m",symbol,start,end}).forEach(([k,v])=>url.searchParams.set(k,v));
 const res=await fetch(url,{cache:"no-store"});if(!res.ok)throw Error("Delta API HTTP "+res.status);
 const j=await res.json();if(!j.success||!Array.isArray(j.result))throw Error("Invalid Delta candle response");
 const boundary=Math.floor(end/INTERVAL)*INTERVAL;
 const sorted=j.result.map(x=>({time:+x.time,open:+x.open,high:+x.high,low:+x.low,close:+x.close,volume:+x.volume||0})).filter(x=>Number.isFinite(x.time)&&[x.open,x.high,x.low,x.close].every(Number.isFinite)&&x.close>0&&x.high>=Math.max(x.open,x.close,x.low)&&x.low<=Math.min(x.open,x.close,x.high)).sort((a,b)=>a.time-b.time).filter((x,i,a)=>x.time+INTERVAL<=boundary&&(!i||x.time!==a[i-1].time));
 if(sorted.length<WARMUP+20)throw Error("Insufficient closed 15m candles: "+sorted.length);return sorted;
}
function run(c,feePct){
 function sequential(quality){const trades=[];let skipped=0,nextAllowed=WARMUP-1;for(let i=WARMUP-1;i<c.length-MAX_HOLD-1;i++){if(i<nextAllowed)continue;const s=score(c.slice(0,i+1));if(!s||s.side==="WAIT")continue;const aligned=s.side==="LONG"?s.candleUp:!s.candleUp,acceptable=Math.abs(s.dist)<=1.25&&!(s.side==="LONG"?s.rsi>=70:s.rsi<=30)&&aligned;if(quality&&!acceptable){skipped++;continue;}const result=simulate(c,i,s,feePct);trades.push({...result,side:s.side,time:c[i].time});nextAllowed=i+1+result.bars;}return {trades,skipped};}
 const b=sequential(false),q=sequential(true);
 return {baseline:stats(b.trades),qualityFiltered:stats(q.trades),signalsTested:b.trades.length,filteredOut:q.skipped,method:{warmupCandles:WARMUP,maxHoldCandles:MAX_HOLD,roundTripCostPct:feePct,entry:"next candle open",stopDistance:"1.5 x ATR(14)",target:"1R (same distance as initial stop)",riskPerTrade:"1% of current equity, position sized to initial stop",costTreatment:"Round-trip cost charged on notional exposure",gapHandling:"Stop gaps fill at opening price; favorable target gaps fill at opening price",sameCandle:"If both stop and target are touched, stop first",positionRule:"One position at a time; next signal only after prior exit",equity:"Compounded account equity; drawdown from equity peak",filter:"EMA20 distance <=1.25 ATR; exclude RSI extreme; candle direction agrees"}};
}
window.DeltaBacktest={fetchProduct,fetchCandles,run};
})();