/**
 * TinyTaps presence counter.
 * One global Durable Object counts open WebSockets = devices playing now.
 * It also keeps one all-time number: total keys smashed, sent by clients in batches.
 * Privacy: no IDs, no IPs. The only stored value is that single total.
 * WebSocket Hibernation keeps idle connections free-tier friendly.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
};

export class Presence {
  constructor(state) {
    this.state = state;
  }

  liveCount() {
    return this.state.getWebSockets().filter(ws => ws.readyState === 1).length;
  }

  async total() {
    return (await this.state.storage.get('total')) || 0;
  }

  async stats() {
    return JSON.stringify({ count: this.liveCount(), total: await this.total() });
  }

  async broadcast() {
    const msg = await this.stats();
    for (const ws of this.state.getWebSockets()) {
      try { ws.send(msg); } catch (e) { /* socket already gone */ }
    }
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (request.headers.get('Upgrade') === 'websocket') {
      const pair = new WebSocketPair();
      this.state.acceptWebSocket(pair[1]); // hibernation API
      await this.broadcast();
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    if (url.pathname === '/count') {
      return new Response(await this.stats(), {
        headers: { 'content-type': 'application/json', ...CORS },
      });
    }

    return new Response('TinyTaps presence: use /ws or /count', { headers: CORS });
  }

  async webSocketMessage(ws, message) {
    // {"taps":n} adds to the all-time total; anything else is a keepalive ping
    let taps = 0;
    try { taps = Math.floor(JSON.parse(message).taps) || 0; } catch (e) {}
    if (taps > 0) {
      // cap per message (clients send every ~10s) so one tab can't inflate the total
      await this.state.storage.put('total', (await this.total()) + Math.min(taps, 300));
      await this.broadcast();
      return;
    }
    try { ws.send(await this.stats()); } catch (e) {}
  }

  async webSocketClose() { await this.broadcast(); }
  async webSocketError() { await this.broadcast(); }
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const id = env.PRESENCE.idFromName('global');
    return env.PRESENCE.get(id).fetch(request);
  },
};
