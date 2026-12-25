// Upwell room server: a Cloudflare Worker with one Durable Object per room code.
// Rooms relay small JSON messages between 2 to 4 phones. No accounts, no storage
// beyond the room's own lifetime, nothing secret.
import { DurableObject } from 'cloudflare:workers';

const ORIGINS = [
  /^https:\/\/upwell\.sidplay\.dev$/,
  /^https:\/\/([a-z0-9-]+\.)?upwell-game\.pages\.dev$/,
  /^http:\/\/localhost(:\d+)?$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/
];
const okOrigin = o => !!o && ORIGINS.some(r => r.test(o));
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ'; // no I, L or O, so codes are easy to read out
const KINDS = { race: 4, tether: 2 }; // most players per room
const STALE_MS = 10 * 60 * 1000; // an empty room can be reused after this long
const RACE_LIMIT_MS = 15 * 60 * 1000; // a race that never finishes is closed after this long

function makeCode() {
  let s = '';
  const b = crypto.getRandomValues(new Uint8Array(4));
  for (const v of b) s += LETTERS[v % LETTERS.length];
  return s;
}
function json(body, status, headers) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, 'content-type': 'application/json' } });
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin');
    const cors = okOrigin(origin) ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    if (req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '86400' } });
    }
    if (url.pathname === '/') return new Response('Upwell rooms', { headers: { ...cors, 'content-type': 'text/plain' } });
    if (url.pathname === '/new') {
      if (req.method !== 'POST') return new Response('Use POST', { status: 405, headers: cors });
      if (!okOrigin(origin)) return new Response('Forbidden', { status: 403 });
      const kind = url.searchParams.get('kind');
      if (!KINDS[kind]) return json({ error: 'kind' }, 400, cors);
      for (let i = 0; i < 8; i++) {
        const code = makeCode();
        const room = env.ROOMS.get(env.ROOMS.idFromName(code));
        if (await room.claim(kind)) return json({ code, kind }, 200, cors);
      }
      return json({ error: 'busy' }, 503, cors);
    }
    const m = url.pathname.match(/^\/room\/([A-Z]{4})$/);
    if (m) {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426, headers: cors });
      if (!okOrigin(origin)) return new Response('Forbidden', { status: 403 });
      return env.ROOMS.get(env.ROOMS.idFromName(m[1])).fetch(req);
    }
    return new Response('Not found', { status: 404, headers: cors });
  }
};

// Each socket carries an attachment: { pid, id, name, ready, joined }.
// pid is the phone's private rejoin token; id (0-3) is its public seat and colour.
export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.meta = null;
    ctx.blockConcurrencyWhile(async () => { this.meta = (await ctx.storage.get('meta')) || null; });
  }
  async save() { await this.ctx.storage.put('meta', this.meta); }

  socks() { return this.ctx.getWebSockets().filter(ws => { const a = ws.deserializeAttachment(); return a && a.pid; }); }
  seats() { return this.socks().map(ws => ws.deserializeAttachment()); }

  async claim(kind) {
    const busy = this.meta && (this.socks().length > 0 || Date.now() - this.meta.created < STALE_MS);
    if (busy) return false;
    this.meta = { kind, created: Date.now(), mode: 'sprint', phase: 'lobby', race: null, members: {} };
    await this.save();
    return true;
  }

  async fetch(req) {
    const url = new URL(req.url);
    const pair = new WebSocketPair(), [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const fail = e => { server.send(JSON.stringify({ t: 'error', e })); server.close(4000, e); return new Response(null, { status: 101, webSocket: client }); };
    if (!this.meta) return fail('noroom');
    const pid = (url.searchParams.get('pid') || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 32);
    if (pid.length < 8) return fail('badpid');
    const name = cleanName(url.searchParams.get('name'));
    // the same phone reconnecting replaces its old socket
    for (const ws of this.socks()) if (ws.deserializeAttachment().pid === pid) { ws.serializeAttachment({}); try { ws.close(4001, 'replaced'); } catch (e) {} }
    const others = this.seats();
    const known = this.meta.members[pid];
    if (!known && others.length >= KINDS[this.meta.kind]) return fail('full');
    if (!known && this.meta.phase === 'race') return fail('started');
    let id = known ? known.id : -1;
    if (id < 0 || others.some(a => a.id === id)) { id = 0; while (others.some(a => a.id === id)) id++; }
    const joined = known ? known.joined : Date.now();
    this.meta.members[pid] = { id, joined };
    // forget members who left long ago so their seats free up
    for (const k in this.meta.members) if (k !== pid && !others.some(a => a.pid === k) && this.meta.phase !== 'race') delete this.meta.members[k];
    await this.save();
    server.serializeAttachment({ pid, id, name, ready: false, joined });
    const msg = { t: 'welcome', you: id, kind: this.meta.kind, now: Date.now() };
    if (this.meta.phase === 'race' && this.meta.race) msg.start = this.startMsg();
    server.send(JSON.stringify(msg));
    this.sendRoom();
    return new Response(null, { status: 101, webSocket: client });
  }

  host() { const s = this.seats().sort((a, b) => a.joined - b.joined); return s.length ? s[0].id : -1; }
  roomMsg() {
    return { t: 'room', kind: this.meta.kind, mode: this.meta.mode, phase: this.meta.phase, host: this.host(),
      players: this.seats().sort((a, b) => a.id - b.id).map(a => ({ id: a.id, name: a.name, ready: a.ready })) };
  }
  sendRoom() { this.broadcast(this.roomMsg()); }
  broadcast(m, except) { const s = JSON.stringify(m); for (const ws of this.socks()) if (ws !== except) { try { ws.send(s); } catch (e) {} } }
  startMsg() { const r = this.meta.race; return { t: 'start', seed: r.seed, mode: r.mode, at: r.at, kind: this.meta.kind, players: r.players, host: r.host }; }

  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string' || raw.length > 4096) return;
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    const me = ws.deserializeAttachment();
    if (!me || !me.pid || !this.meta) return;
    switch (m.t) {
      case 'ping': ws.send(JSON.stringify({ t: 'pong', c: m.c, s: Date.now() })); return;
      case 'name': me.name = cleanName(m.name); ws.serializeAttachment(me); this.sendRoom(); return;
      case 'mode':
        if (this.meta.kind === 'race' && this.meta.phase === 'lobby' && me.id === this.host() && (m.mode === 'sprint' || m.mode === 'survival')) {
          this.meta.mode = m.mode; await this.save(); this.sendRoom();
        }
        return;
      case 'ready':
        if (this.meta.phase !== 'lobby') return;
        me.ready = !!m.on; ws.serializeAttachment(me);
        await this.maybeStart(); this.sendRoom(); return;
      case 'snap': // race: where I am, relayed to the others
        if (this.meta.phase !== 'race') return;
        { const st = this.meta.race.stat[me.id]; if (st && typeof m.h === 'number') st.h = Math.max(st.h, m.h | 0); }
        this.broadcast({ t: 'snap', id: me.id, rt: +m.rt, x: +m.x, y: +m.y, vx: +m.vx, vy: +m.vy, s: m.s | 0, h: m.h | 0 }, ws);
        return;
      case 'fin': case 'dead': { // race: I finished or the Murk caught me
        if (this.meta.phase !== 'race') return;
        const st = this.meta.race.stat[me.id];
        if (!st || st.s !== 'alive') return;
        st.s = m.t; st.t = +m.rt || 0; st.h = Math.max(st.h, m.h | 0);
        await this.save();
        this.broadcast({ t: m.t, id: me.id, rt: st.t, h: st.h }, ws);
        await this.checkEnd(); return;
      }
      case 'in': // tether: guest input, to the host who runs the shared game
        if (this.meta.phase !== 'race') return;
        { const h = this.host(); for (const s of this.socks()) if (s.deserializeAttachment().id === h && s !== ws) s.send(JSON.stringify({ t: 'in', k: String(m.k).slice(0, 8), on: !!m.on, dx: +m.dx || 0, dy: +m.dy || 0, pw: +m.pw || 0 })); }
        return;
      case 'st': // tether: host's game state, to the guest
        if (this.meta.phase !== 'race' || me.id !== this.host()) return;
        this.broadcast(m, ws); return;
      case 'end': // tether: host says the climb is over
        if (this.meta.phase !== 'race' || me.id !== this.host()) return;
        await this.finish({ t: 'result', kind: 'tether', h: m.h | 0, score: m.score | 0, chain: m.chain | 0, why: String(m.why || '').slice(0, 20) });
        return;
    }
  }

  async maybeStart() {
    const s = this.seats();
    const need = this.meta.kind === 'tether' ? 2 : 1;
    if (s.length < need || !s.every(a => a.ready)) return;
    const stat = {}, players = [];
    for (const a of s) { stat[a.id] = { s: 'alive', t: 0, h: 0 }; players.push({ id: a.id, name: a.name }); }
    this.meta.phase = 'race';
    this.meta.race = { seed: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1, mode: this.meta.kind === 'race' ? this.meta.mode : 'tether', at: Date.now() + 3500, stat, players, host: this.host() };
    for (const ws of this.socks()) { const a = ws.deserializeAttachment(); a.ready = false; ws.serializeAttachment(a); }
    await this.save();
    await this.ctx.storage.setAlarm(Date.now() + RACE_LIMIT_MS);
    this.broadcast(this.startMsg());
  }

  async checkEnd() {
    if (this.meta.phase !== 'race') return;
    const r = this.meta.race, here = new Set(this.seats().map(a => a.id));
    if (this.meta.kind === 'tether') { if (here.size === 0) await this.finish(null); return; }
    const live = Object.keys(r.stat).filter(id => here.has(+id));
    if (!live.length) return this.finish(null);
    const alive = live.filter(id => r.stat[id].s === 'alive');
    const done = alive.length === 0 || (r.mode === 'survival' && live.length > 1 && alive.length <= 1);
    if (done) await this.finish(this.results());
  }

  results() {
    const r = this.meta.race, names = {};
    for (const p of r.players) names[p.id] = p.name;
    const rows = Object.entries(r.stat).map(([id, st]) => ({ id: +id, name: names[id] || 'Player', s: st.s, t: st.t, h: st.h }));
    const rank = x => x.s === 'fin' ? 0 : x.s === 'alive' ? 1 : 2;
    rows.sort((a, b) => rank(a) - rank(b) || (a.s === 'fin' ? a.t - b.t : 0) || (a.s === 'dead' && r.mode === 'survival' ? b.t - a.t : 0) || b.h - a.h);
    return { t: 'result', kind: 'race', mode: r.mode, order: rows };
  }

  async finish(result) {
    this.meta.phase = 'lobby';
    this.meta.race = null;
    await this.save();
    await this.ctx.storage.deleteAlarm();
    if (result) this.broadcast(result);
    this.sendRoom();
  }

  async alarm() { if (this.meta && this.meta.phase === 'race') await this.finish(this.meta.kind === 'race' ? this.results() : { t: 'result', kind: 'tether', h: 0, score: 0, chain: 0, why: 'time' }); }

  async webSocketClose(ws) {
    const a = ws.deserializeAttachment();
    ws.serializeAttachment({});
    if (!a || !a.pid || !this.meta) return;
    // Tether needs both climbers, so the climb ends if either phone drops out
    if (this.meta.kind === 'tether' && this.meta.phase === 'race') await this.finish({ t: 'result', kind: 'tether', h: 0, score: 0, chain: 0, why: 'left' });
    else { this.sendRoom(); await this.checkEnd(); }
  }
  async webSocketError(ws) { await this.webSocketClose(ws); }
}

function cleanName(n) {
  const s = String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
  return s || 'Player';
}
