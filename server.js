// TRIO game server: serves the game page and keeps live game data in memory.
// Anyone with the link can play, on phones or computers. Games are cleared after 24 hours.
// Live updates use WebSockets, with an automatic plain-web fallback for networks
// (like many school networks) that block WebSockets.
const express = require("express");
const http = require("http");
const path = require("path");
const { WebSocketServer } = require("ws");
const compression = require("compression");

const PORT = process.env.PORT || 3000;
const MAX_DOC_BYTES = 2 * 1024 * 1024;
const MAX_DOCS = 50000;
const GAME_TTL_MS = 24 * 60 * 60 * 1000;
const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

const app = express();
app.disable("x-powered-by");
app.use(compression());
const PAGE = path.join(__dirname, "index.html");
app.get(["/", "/index.html"], (_req, res) => { res.set("Cache-Control", "no-cache"); res.sendFile(PAGE); });
const APP_FILES = {
  "/manifest.webmanifest": "application/manifest+json",
  "/sw.js": "text/javascript",
  "/icon-192.png": "image/png",
  "/icon-512.png": "image/png",
  "/icon-maskable-512.png": "image/png",
  "/apple-touch-icon.png": "image/png",
  "/music1.m4a": "audio/mp4",
  "/music2.m4a": "audio/mp4",
  "/music3.m4a": "audio/mp4",
};
for (const [route, type] of Object.entries(APP_FILES)) {
  app.get(route, (_req, res) => {
    res.type(type);
    if (route === "/sw.js") res.set("Cache-Control", "no-cache");
    res.sendFile(path.join(__dirname, route.slice(1)), { maxAge: route === "/sw.js" ? 0 : "1d" });
  });
}
app.get("/healthz", (_req, res) => res.send("ok"));
app.get("/robots.txt", (_req, res) => res.type("text/plain").send("User-agent: *\nAllow: /\n"));
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 3 * 1024 * 1024, perMessageDeflate: { threshold: 2048 } });

const docs = new Map();      // doc path -> { data, version, at }
const subs = new Map();      // "d:path" | "c:path" -> Map(client -> Set(sid))

function segs(p) { return typeof p === "string" ? p.split("/") : []; }
function validPath(p, kind) {
  const s = segs(p);
  if (s.length < 1 || s.length > 16 || !s.every(x => SEG.test(x))) return false;
  return kind === "doc" ? s.length % 2 === 0 : s.length % 2 === 1;
}
function parentOf(p) { return segs(p).slice(0, -1).join("/"); }
function idOf(p) { const s = segs(p); return s[s.length - 1]; }
function isPlainObject(v) { return v && typeof v === "object" && !Array.isArray(v); }
function merge(target, patch) {
  for (const k of Object.keys(patch)) {
    if (isPlainObject(patch[k]) && isPlainObject(target[k])) merge(target[k], patch[k]);
    else target[k] = patch[k];
  }
  return target;
}
function docSnap(p) {
  const d = docs.get(p);
  return { id: idOf(p), path: p, exists: !!d, data: d ? d.data : null, version: d ? d.version : 0 };
}
function collSnap(c) {
  const depth = segs(c).length + 1, out = [];
  for (const [p, d] of docs) {
    if (p.startsWith(c + "/") && segs(p).length === depth) out.push({ id: idOf(p), path: p, exists: true, data: d.data, version: d.version });
  }
  return out;
}
function send(client, msg) { if (client.readyState === 1) client.send(JSON.stringify(msg)); }
function notify(p) {
  const d = subs.get("d:" + p);
  if (d) { const snap = docSnap(p); for (const [cl, sids] of d) for (const sid of sids) send(cl, { t: "snap", sid, doc: snap }); }
  // Collection listeners only get the one document that changed, not the whole list.
  const c = subs.get("c:" + parentOf(p));
  if (c) { const snap = docSnap(p); for (const [cl, sids] of c) for (const sid of sids) send(cl, { t: "snap", sid, delta: snap }); }
}
function addSub(key, cl, sid) {
  if (!subs.has(key)) subs.set(key, new Map());
  const m = subs.get(key); if (!m.has(cl)) m.set(cl, new Set()); m.get(cl).add(sid);
}
function dropSub(cl, sid) {
  for (const [key, m] of subs) {
    const set = m.get(cl); if (!set) continue;
    if (sid == null) m.delete(cl); else { set.delete(sid); if (!set.size) m.delete(cl); }
    if (!m.size) subs.delete(key);
  }
}
function write(p, data, mode) {
  const size = Buffer.byteLength(JSON.stringify(data || {}));
  if (size > MAX_DOC_BYTES) throw { code: "too_large", message: "That is too big to save." };
  const cur = docs.get(p);
  if (!cur && docs.size >= MAX_DOCS) throw { code: "quota_exceeded", message: "The server is full." };
  if (mode === "update") {
    if (!cur) throw { code: "not_found", message: "Nothing to update." };
    const next = merge(JSON.parse(JSON.stringify(cur.data)), data);
    if (Buffer.byteLength(JSON.stringify(next)) > MAX_DOC_BYTES) throw { code: "too_large", message: "That is too big to save." };
    docs.set(p, { data: next, version: cur.version + 1, at: Date.now() });
  } else {
    docs.set(p, { data, version: cur ? cur.version + 1 : 1, at: Date.now() });
  }
  notify(p);
  return docs.get(p).version;
}
function handle(cl, m) {
  if (!m || typeof m !== "object") return;
  const reply = (ok, extra) => send(cl, Object.assign({ t: "res", rid: m.rid, ok }, extra));
  try {
    switch (m.op) {
      case "get":
        if (!validPath(m.path, "doc")) throw { code: "invalid_argument", message: "Bad path." };
        return reply(true, { doc: docSnap(m.path) });
      case "set": case "update":
        if (!validPath(m.path, "doc") || !isPlainObject(m.data)) throw { code: "invalid_argument", message: "Bad write." };
        return reply(true, { version: write(m.path, m.data, m.op) });
      case "delete":
        if (!validPath(m.path, "doc")) throw { code: "invalid_argument", message: "Bad path." };
        docs.delete(m.path); notify(m.path); return reply(true, {});
      case "add": {
        if (!validPath(m.path, "collection") || !isPlainObject(m.data)) throw { code: "invalid_argument", message: "Bad write." };
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        write(m.path + "/" + id, m.data, "set"); return reply(true, { id });
      }
      case "sub": {
        const kind = m.kind === "collection" ? "collection" : "doc";
        if (!validPath(m.path, kind)) throw { code: "invalid_argument", message: "Bad path." };
        addSub((kind === "doc" ? "d:" : "c:") + m.path, cl, m.sid);
        return send(cl, kind === "doc" ? { t: "snap", sid: m.sid, doc: docSnap(m.path) } : { t: "snap", sid: m.sid, docs: collSnap(m.path) });
      }
      case "unsub": return dropSub(cl, m.sid);
      case "ping": return reply(true, {});
      default: throw { code: "invalid_argument", message: "Unknown request." };
    }
  } catch (e) {
    reply(false, { error: { code: e.code || "internal", message: e.message || "Something went wrong." } });
  }
}

/* Live (WebSocket) players */
wss.on("connection", ws => {
  ws.isAlive = true;
  ws.on("pong", () => { ws.isAlive = true; });
  ws.on("message", raw => { let m; try { m = JSON.parse(raw); } catch { return; } handle(ws, m); });
  ws.on("close", () => dropSub(ws, null));
});

/* Plain-web players (backup when WebSockets are blocked) */
class HttpClient {
  constructor(cid) { this.cid = cid; this.queue = []; this.waiter = null; this.readyState = 1; this.seen = Date.now(); }
  send(str) { this.queue.push(str); if (this.queue.length > 2000) this.queue.splice(0, this.queue.length - 2000); this.flush(); }
  flush() { if (this.waiter && this.queue.length) { const res = this.waiter; this.waiter = null; clearTimeout(this.timer); res.type("application/json").send("[" + this.queue.splice(0).join(",") + "]"); } }
}
const httpClients = new Map();
function httpClient(cid) {
  if (typeof cid !== "string" || !/^[A-Za-z0-9_-]{6,64}$/.test(cid)) return null;
  let c = httpClients.get(cid); if (!c) { c = new HttpClient(cid); c.fresh = true; httpClients.set(cid, c); }
  c.seen = Date.now(); return c;
}
app.post("/api", express.json({ limit: "3mb" }), (req, res) => {
  const c = httpClient(req.body && req.body.cid); if (!c) return res.status(400).json({ ok: false });
  const msgs = Array.isArray(req.body.msgs) ? req.body.msgs : [];
  msgs.forEach(m => handle(c, m));
  res.json({ ok: true });
});
app.get("/poll", (req, res) => {
  const c = httpClient(req.query.cid); if (!c) return res.status(400).json([]);
  res.set("Cache-Control", "no-store");
  if (c.waiter) { try { c.waiter.type("application/json").send("[]"); } catch {} clearTimeout(c.timer); }
  // A player we had forgotten (asleep, or the server restarted): tell them to sign up for updates again.
  if (c.fresh) { c.fresh = false; c.queue.unshift('{"t":"reset"}'); }
  c.waiter = res;
  c.timer = setTimeout(() => { if (c.waiter === res) { c.waiter = null; res.type("application/json").send("[]"); } }, 25000);
  c.flush();
});

// Keep connections healthy and clear out old games and idle plain-web players.
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.isAlive) { ws.terminate(); continue; } ws.isAlive = false; ws.ping(); }
  const idle = Date.now() - 10 * 60000;
  for (const [cid, c] of httpClients) if (c.seen < idle && !c.waiter) { c.readyState = 3; dropSub(c, null); httpClients.delete(cid); }
}, 30000);
setInterval(() => {
  const cutoff = Date.now() - GAME_TTL_MS, stale = new Set();
  for (const [p, d] of docs) { const s = segs(p); if (s.length === 2 && s[0] === "games" && d.at < cutoff) stale.add(p); }
  for (const g of stale) for (const p of [...docs.keys()]) if (p === g || p.startsWith(g + "/")) docs.delete(p);
}, 10 * 60 * 1000);

server.listen(PORT, () => console.log(`TRIO is running on port ${PORT}`));
