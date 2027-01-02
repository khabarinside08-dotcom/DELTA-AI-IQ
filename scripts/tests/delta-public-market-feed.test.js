"use strict";
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { DeltaPublicMarketFeed } = require("../delta-public-market-feed");

class FakeWebSocket extends EventEmitter {
  static instances = [];
  constructor(url) { super(); this.url=url; this.sent=[]; FakeWebSocket.instances.push(this); }
  send(data) { this.sent.push(JSON.parse(data)); }
  close() { this.emit("close"); }
  open() { this.emit("open"); }
  message(value) { this.emit("message", Buffer.from(JSON.stringify(value))); }
}

const updates=[];
const statuses=[];
const feed=new DeltaPublicMarketFeed({WebSocket:FakeWebSocket,symbols:["BTCUSD","ETHUSD"],onUpdate:x=>updates.push(x),onStatus:x=>statuses.push(x),reconnectMs:1});
feed.start();
const ws=FakeWebSocket.instances[0];
assert.equal(ws.url,"wss://public-socket.india.delta.exchange");
ws.open();
const sub=ws.sent.find(x=>x.type==="subscribe");
assert.deepEqual(sub.payload.channels.map(x=>x.name),["trades","ob_l2","ticker","funding_rate"]);
assert.ok(sub.payload.channels.every(x=>x.symbols.join(",")==="BTCUSD,ETHUSD"));

ws.message({type:"subscriptions",channels:[{name:"trades",symbols:["BTCUSD","ETHUSD"]},{name:"ticker",symbols:["BTCUSD","ETHUSD"]}]});
assert.ok(statuses.some(x=>x.status==="subscriptions_acknowledged"&&x.failedCount===0));

const ts=2000000000000000;
ws.message({type:"trades",sy:"BTCUSD",p:"100.5",s:4,r:"t",t:ts,ts:ts});
ws.message({type:"trades",sy:"BTCUSD",p:"100.4",s:2,r:"m",t:ts+1000,ts:ts+1000});
ws.message({type:"ob_l2",sy:"BTCUSD",a:[["101","8"],["102","10"]],b:[["100","12"],["99","5"]],lts:ts+2000,ts:ts+2000});
ws.message({type:"ticker",sy:"BTCUSD",ts:ts+3000,d:[{s:"BTCUSD",m:"100.7",oi:["5000","12345"]}]});
ws.message({type:"funding_rate",sy:"BTCUSD",ts:ts+4000,fr:0.01});

const snap=feed.getSnapshot("BTCUSD");
assert.equal(snap.trades.length,2);
assert.equal(snap.trades[0].side,"buy");
assert.equal(snap.trades[1].side,"sell");
assert.equal(snap.books[0].bidPrice,100);
assert.equal(snap.books[0].askPrice,101);
assert.equal(snap.ticker[0].openInterest,5000);
assert.equal(snap.funding.rawRate,0.01);
assert.equal(snap.funding.rateBps,1);
assert.equal(snap.funding.unitVerified,false);
assert.equal(feed.getSnapshot("ETHUSD").trades.length,0);
assert.ok(updates.length>=5);
feed.stop();
console.log("PASS: Delta public WebSocket adapter normalization tests");
