"use strict";

/**
 * Delta India public WebSocket adapter.
 * Uses only public market-data channels; no credentials and no order methods.
 * Requires a ws-compatible WebSocket constructor to be injected by the caller.
 *
 * Canonical output matches adaptive-event-features.js:
 * trades: {timestampMs, price, size, side}
 * books: {timestampMs, bidPrice, askPrice, bidSize, askSize}
 * ticker: {timestampMs, price, openInterest}
 * funding: {timestampMs, rateBps}
 */
class DeltaPublicMarketFeed {
  constructor({ WebSocket, symbols, onUpdate = () => {}, onStatus = () => {}, onError = () => {}, maxEvents = 256, reconnectMs = 3000 } = {}) {
    if (typeof WebSocket !== "function") throw new TypeError("A WebSocket constructor is required");
    if (!Array.isArray(symbols) || symbols.length === 0 || symbols.length > 100) throw new TypeError("Provide 1–100 explicit product symbols");
    this.WebSocket = WebSocket;
    this.symbols = [...new Set(symbols.map(s => String(s).trim().toUpperCase()).filter(Boolean))];
    if (!this.symbols.length || this.symbols.length > 100) throw new TypeError("Invalid product symbol list");
    this.onUpdate = onUpdate;
    this.onStatus = onStatus;
    this.onError = onError;
    this.maxEvents = maxEvents;
    this.reconnectMs = reconnectMs;
    this.states = new Map(this.symbols.map(symbol => [symbol, { trades: [], books: [], ticker: [], funding: null }]));
    this.socket = null;
    this.heartbeatTimer = null;
    this.pongTimer = null;
    this.reconnectTimer = null;
    this.closedByUser = false;
  }

  start() {
    this.closedByUser = false;
    this._connect();
    return this;
  }

  stop() {
    this.closedByUser = true;
    this._clearTimers();
    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      try { ws.close(); } catch (_) {}
    }
    this.onStatus({ status: "stopped" });
  }

  getSnapshot(symbol) {
    const state = this.states.get(symbol);
    if (!state) return null;
    return {
      trades: state.trades.slice(),
      books: state.books.slice(),
      ticker: state.ticker.slice(),
      funding: state.funding ? { ...state.funding } : null
    };
  }

  _connect() {
    if (this.closedByUser) return;
    this.onStatus({ status: "connecting", endpoint: "wss://public-socket.india.delta.exchange" });
    let ws;
    try { ws = new this.WebSocket("wss://public-socket.india.delta.exchange"); }
    catch (error) { this._fail(error); return; }
    this.socket = ws;

    ws.on("open", () => {
      if (this.socket !== ws) return;
      const channels = ["trades", "ob_l2", "ticker", "funding_rate"].map(name => ({ name, symbols: this.symbols }));
      ws.send(JSON.stringify({ type: "subscribe", payload: { channels } }));
      this.onStatus({ status: "connected", symbols: this.symbols, channels: channels.map(c => c.name) });
      ws.send(JSON.stringify({ type: "enable_heartbeat" }));
      this._startHeartbeat(ws);
    });
    ws.on("message", raw => {
      if (this.socket !== ws) return;
      try { this._handleMessage(JSON.parse(raw.toString())); }
      catch (error) { this.onError({ type: "message_parse_or_normalize_error", message: error.message }); }
    });
    ws.on("error", error => this._fail(error));
    ws.on("close", () => {
      if (this.socket === ws) this.socket = null;
      this._clearTimers();
      if (!this.closedByUser) this._scheduleReconnect();
    });
  }

  _handleMessage(message) {
    if (!message || typeof message !== "object") return;
    if (message.type === "subscriptions") {
      const channels = Array.isArray(message.channels) ? message.channels : [];
      const failed = channels.filter(c => c.error);
      this.onStatus({ status: "subscriptions_acknowledged", channels, failedCount: failed.length });
      if (failed.length) this.onError({ type: "subscription_error", channels: failed });
      return;
    }
    if (message.type === "pong" || message.type === "heartbeat") {
      if (this.pongTimer) clearTimeout(this.pongTimer);
      this.pongTimer = null;
      return;
    }
    if (message.type === "ticker" && Array.isArray(message.d)) {
      for (const item of message.d) {
        const symbol = item.s || message.sy;
        const state = this.states.get(symbol);
        const timestampMs = this._microsToMs(message.ts);
        const price = Number(item.m);
        const openInterest = Number(Array.isArray(item.oi) ? item.oi[0] : item.oi);
        if (!state || !timestampMs || !Number.isFinite(price) || price <= 0 || !Number.isFinite(openInterest) || openInterest <= 0) continue;
        this._push(state.ticker, { timestampMs, price, openInterest });
        this._emit(symbol, "ticker");
      }
      return;
    }
    const symbol = message.sy || message.symbol;
    const state = this.states.get(symbol);
    if (!state) return;

    if (message.type === "trades") {
      const timestampMs = this._microsToMs(message.t);
      const price = Number(message.p), size = Number(message.s);
      // Delta's compact trade feed reports buyer_role: t=taker, m=maker.
      // A taker buyer is an aggressive buy; a maker buyer implies aggressive sell.
      const side = message.r === "t" ? "buy" : message.r === "m" ? "sell" : null;
      if (timestampMs && Number.isFinite(price) && price > 0 && Number.isFinite(size) && size > 0 && side) {
        this._push(state.trades, { timestampMs, price, size, side });
        this._emit(symbol, "trades");
      }
      return;
    }

    if (message.type === "ob_l2") {
      const timestampMs = this._microsToMs(message.lts || message.ts);
      const asks = Array.isArray(message.a) ? message.a : [];
      const bids = Array.isArray(message.b) ? message.b : [];
      const ask = asks.map(x => [Number(x[0]), Number(x[1])]).filter(x => x[0] > 0 && x[1] >= 0).sort((a,b) => a[0]-b[0])[0];
      const bid = bids.map(x => [Number(x[0]), Number(x[1])]).filter(x => x[0] > 0 && x[1] >= 0).sort((a,b) => b[0]-a[0])[0];
      if (timestampMs && ask && bid && ask[0] >= bid[0]) {
        this._push(state.books, { timestampMs, bidPrice: bid[0], askPrice: ask[0], bidSize: bid[1], askSize: ask[1] });
        this._emit(symbol, "ob_l2");
      }
      return;
    }

    if (message.type === "funding_rate") {
      const timestampMs = this._microsToMs(message.ts);
      const rate = Number(message.fr);
      // Delta's published sample does not explicitly state the unit. Preserve
      // the raw value; percent-to-bps is only a provisional interpretation.
      // The scorer must neutralize funding until an independent unit audit.
      if (timestampMs && Number.isFinite(rate)) {
        state.funding = { timestampMs, rawRate: rate, rateBps: rate * 100, unit: "percent_assumed", unitVerified: false };
        this._emit(symbol, "funding_rate");
      }
    }
  }

  _emit(symbol, source) {
    this.onUpdate({ symbol, source, snapshot: this.getSnapshot(symbol) });
  }

  _push(array, value) {
    array.push(value);
    if (array.length > this.maxEvents) array.splice(0, array.length - this.maxEvents);
  }

  _microsToMs(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.floor(n / 1000) : null;
  }

  _startHeartbeat(ws) {
    this._clearTimers();
    this.heartbeatTimer = setInterval(() => {
      if (this.socket !== ws) return;
      try { ws.send(JSON.stringify({ type: "ping" })); }
      catch (error) { this._fail(error); return; }
      if (this.pongTimer) clearTimeout(this.pongTimer);
      this.pongTimer = setTimeout(() => {
        if (this.socket === ws) {
          try { ws.close(); } catch (_) {}
        }
      }, 5000);
    }, 30000);
  }

  _fail(error) {
    this.onError({ type: "websocket_error", message: error && error.message ? error.message : String(error) });
    if (this.socket) {
      try { this.socket.close(); } catch (_) {}
    }
  }

  _scheduleReconnect() {
    if (this.closedByUser || this.reconnectTimer) return;
    this.onStatus({ status: "reconnecting", delayMs: this.reconnectMs });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._connect();
    }, this.reconnectMs);
  }

  _clearTimers() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.pongTimer) clearTimeout(this.pongTimer);
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.heartbeatTimer = this.pongTimer = this.reconnectTimer = null;
  }
}

module.exports = { DeltaPublicMarketFeed };
