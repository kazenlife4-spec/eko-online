// Eko Streets online server: serves the game page and relays player positions and chat.
// One process does both, so friends only need one web address.
const http = require('http'), fs = require('fs'), path = require('path');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const MAX = Math.max(2, +process.env.MAX_PLAYERS || 12);
const PUB = path.join(__dirname, 'public');
const startedAt = Date.now();

const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('ok ' + players.size + ' online'); return; }
  if (url === '/' || url === '/index.html') {
    fs.readFile(path.join(PUB, 'index.html'), (err, data) => {
      if (err) { res.writeHead(500); res.end('index.html missing from the public folder'); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });
const players = new Map();
let nextId = 1;

const num = (v, lo, hi, d) => { v = +v; return Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; };
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} _.\-]/gu, '').trim().slice(0, 16) || 'Player';
const cleanCity = s => String(s || 'lagos').replace(/[^a-z]/gi, '').toLowerCase().slice(0, 12) || 'lagos';
const send = (p, o) => { if (p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); };
const broadcast = o => { const s = JSON.stringify(o); for (const p of players.values()) if (p.ws.readyState === 1) p.ws.send(s); };

wss.on('connection', ws => {
  if (players.size >= MAX) { ws.send(JSON.stringify({ t: 'full', max: MAX })); ws.close(); return; }
  const p = { id: nextId++, ws, name: 'Player', city: 'lagos', x: 0, z: 0, h: 0, sp: 0, car: '', col: 0, inb: 0, alive: true, last: 0, chatAt: 0, joined: false };
  p.col = p.id % 8;
  players.set(p.id, p);
  ws.on('pong', () => { p.alive = true; });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m.t !== 'string') return;
    if (m.t === 'hello') {
      p.name = cleanName(m.name); p.city = cleanCity(m.city); p.joined = true;
      send(p, { t: 'welcome', id: p.id, max: MAX, n: players.size, col: p.col });
      broadcast({ t: 'join', id: p.id, name: p.name, n: players.size });
    } else if (m.t === 's' && p.joined) {
      const now = Date.now(); if (now - p.last < 40) return; p.last = now;
      p.x = num(m.x, -3000, 3000, p.x); p.z = num(m.z, -3000, 3000, p.z); p.h = num(m.h, -7, 7, p.h); p.sp = num(m.sp, -80, 80, 0);
      p.car = ['sedan', 'danfo', 'keke', 'okada'].includes(m.car) ? m.car : ''; p.inb = m.in ? 1 : 0; p.city = cleanCity(m.city);
    } else if (m.t === 'chat' && p.joined) {
      const now = Date.now(); if (now - p.chatAt < 700) return; p.chatAt = now;
      const text = String(m.text || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 140); if (!text) return;
      broadcast({ t: 'chat', id: p.id, name: p.name, text, city: p.city });
    } else if (m.t === 'name' && p.joined) {
      p.name = cleanName(m.name);
    } else if (m.t === 'ping') send(p, { t: 'pong' });
  });
  ws.on('close', () => { if (players.delete(p.id) && p.joined) broadcast({ t: 'leave', id: p.id, name: p.name, n: players.size }); });
  ws.on('error', () => {});
});

// 10 snapshots a second. Each player gets everyone else in the same city.
setInterval(() => {
  if (players.size < 2) return;
  const byCity = {};
  for (const p of players.values()) if (p.joined) (byCity[p.city] = byCity[p.city] || []).push(p);
  for (const list of Object.values(byCity)) {
    if (list.length < 2) { for (const p of list) send(p, { t: 'snap', p: [] }); continue; }
    const rows = list.map(p => [p.id, p.name, Math.round(p.x * 10) / 10, Math.round(p.z * 10) / 10, Math.round(p.h * 100) / 100, Math.round(p.sp * 10) / 10, p.car, p.col, p.inb]);
    for (const p of list) send(p, { t: 'snap', p: rows.filter(r => r[0] !== p.id) });
  }
}, 100);

// Drop dead connections.
setInterval(() => {
  for (const p of players.values()) { if (!p.alive) { p.ws.terminate(); continue; } p.alive = false; try { p.ws.ping(); } catch (e) {} }
}, 30000);

server.listen(PORT, () => console.log('Eko Streets online on port ' + PORT + ' (max ' + MAX + ' players)'));
