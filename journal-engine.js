/* DELTA AI IQ — Paper Signal Journal
 * One OPEN record per contract. Manual close is journal-only; no exchange orders.
 */
(function(root){
"use strict";
const KEY="daiq_paper_journal_v2";
const finite=Number.isFinite;
const num=v=>{const n=Number(v);return finite(n)?n:null;};
const id=()=>Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,9);
function read(){
 try{const x=JSON.parse(root.localStorage?.getItem(KEY)||"{}");return {open:Array.isArray(x.open)?x.open:[],closed:Array.isArray(x.closed)?x.closed:[]};}
 catch(_){return {open:[],closed:[]};}
}
function write(s){try{root.localStorage?.setItem(KEY,JSON.stringify(s));}catch(e){throw Error("Journal storage unavailable: "+e.message);}}
function cleanSymbol(s){return String(s||"").trim().toUpperCase();}
function findOpen(s,symbol){const key=cleanSymbol(symbol);return s.open.find(x=>x.symbol===key)||null;}
function snapshot(){return read();}
function openSignal(signal){
 const s=read(),symbol=cleanSymbol(signal?.symbol),side=String(signal?.side||"").toUpperCase();
 if(!symbol||!["LONG","SHORT"].includes(side))return {created:false,reason:"Only approved LONG/SHORT signals can be journaled."};
 if(findOpen(s,symbol))return {created:false,reason:"Contract already has an OPEN signal.",existing:findOpen(s,symbol)};
 const entry=num(signal.entry),stop=num(signal.stopLoss);
 if(!(entry>0)||!(stop>0)||(side==="LONG"&&stop>=entry)||(side==="SHORT"&&stop<=entry))return {created:false,reason:"Valid entry and protective stop are required."};
 const risk=Math.abs(entry-stop);
 const targets=Array.isArray(signal.targets)&&signal.targets.length>=3?signal.targets.slice(0,3).map(num):[
  side==="LONG"?entry+risk:entry-risk,
  side==="LONG"?entry+risk*1.5:entry-risk*1.5,
  side==="LONG"?entry+risk*2:entry-risk*2
 ];
 if(!targets.every(x=>x>0))return {created:false,reason:"Three valid targets are required."};
 const row={id:id(),symbol,side,entry,stopLoss:stop,targets,currentPrice:entry,score:num(signal.score),openedAt:new Date().toISOString(),status:"OPEN",targetHits:[],unrealizedPnlPct:0};
 s.open.unshift(row);write(s);return {created:true,signal:row};
}
function closeRecord(s,row,price,reason){
 const exit=num(price);if(!(exit>0))return false;
 const raw=row.side==="LONG"?(exit-row.entry)/row.entry*100:(row.entry-exit)/row.entry*100;
 row.exit=exit;row.closedAt=new Date().toISOString();row.closeReason=reason;row.realizedPnlPct=raw;row.status="CLOSED";
 s.closed.unshift(row);s.open=s.open.filter(x=>x.id!==row.id);return true;
}
function updatePrice(symbol,price){
 const s=read(),row=findOpen(s,symbol),p=num(price);if(!row||!(p>0))return {updated:false};
 row.currentPrice=p;
 row.unrealizedPnlPct=row.side==="LONG"?(p-row.entry)/row.entry*100:(row.entry-p)/row.entry*100;
 // Conservative ordering: if stop and a target are both crossed at the observed price, stop wins.
 const stopHit=row.side==="LONG"?p<=row.stopLoss:p>=row.stopLoss;
 if(stopHit){closeRecord(s,row,row.stopLoss,"STOP_LOSS");write(s);return {updated:true,closed:true,reason:"STOP_LOSS",signal:row};}
 row.targets.forEach((target,i)=>{
  const hit=row.side==="LONG"?p>=target:p<=target;
  if(hit&&!row.targetHits.includes(i+1))row.targetHits.push(i+1);
 });
 if(row.targetHits.includes(3)){closeRecord(s,row,row.targets[2],"TARGET_3");write(s);return {updated:true,closed:true,reason:"TARGET_3",signal:row};}
 write(s);return {updated:true,closed:false,signal:row};
}
function closeManual(symbol,price){
 const s=read(),row=findOpen(s,symbol);if(!row)return {closed:false,reason:"No OPEN signal for this contract."};
 if(!closeRecord(s,row,price,"MANUAL_CLOSE"))return {closed:false,reason:"A valid live exit price is required."};
 write(s);return {closed:true,signal:row};
}
function stats(){
 const s=read(),closed=s.closed;
 const wins=closed.filter(x=>num(x.realizedPnlPct)>0).length;
 const losses=closed.filter(x=>num(x.realizedPnlPct)<=0).length;
 return {open:s.open.length,closed:closed.length,targetHits:closed.filter(x=>String(x.closeReason).startsWith("TARGET")).length,stopLossHits:closed.filter(x=>x.closeReason==="STOP_LOSS").length,winRate:closed.length?wins/closed.length*100:0,realizedPnlPct:closed.reduce((a,x)=>a+(num(x.realizedPnlPct)||0),0),wins,losses};
}
root.DeltaPaperJournal={snapshot,openSignal,updatePrice,closeManual,stats,findOpen};
})(typeof window!=="undefined"?window:globalThis);
