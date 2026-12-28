// Play together with a 5-letter code. Browsers talk directly (WebRTC); the free public PeerJS server only introduces them.
// One player hosts: runs the villains, passes messages on, and mixes everyone's voice for everyone else.
// shortcut: no relay server, so some strict mobile networks cannot connect; add a TURN server if that happens often.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789', PREFIX = 'knp-rakshak-', MAX = 3;
const random = n => Array.from(crypto.getRandomValues(new Uint32Array(n)), v => LETTERS[v % LETTERS.length]).join('');
export const cleanCode = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
export const cleanText = (s, n = 14) => typeof s === 'string' ? [...s.slice(0, 200).replace(/[\p{Cc}\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]+/gu, ' ').trim()].slice(0, n).join('') : '';
const POSES = ['idle', 'walk', 'fly', 'hover', 'jump', 'cast', 'raise', 'slam', 'guard', 'sit', 'fall', 'eat', 'pray', 'drive', 'ride'], KINDS = ['tyre', 'jaam', 'seth', 'bijli', 'mahakaal', 'goon', 'smoky', 'machine'];
// Messages come from someone else's computer: keep only known fields with sane values, else drop them. role: who may send it.
export function cleanMessage(m, heroes, fromHost) {
  if (!m || typeof m !== 'object') return null; const num = (v, a) => Number.isFinite(v) && Math.abs(v) <= a, spot = (a, b, c) => num(a, 9000) && num(b, 1500) && num(c, 9000), i = String(m.i ?? '').slice(0, 12);
  if (m.t === 's') return spot(m.x, m.y, m.z) && num(m.w, 1e4) && num(m.v, 200) && Number.isInteger(m.h) && m.h >= 0 && m.h < heroes && POSES.includes(m.p) ? { t: 's', i, n: cleanText(m.n) || 'Player', h: m.h, x: m.x, y: m.y, z: m.z, w: m.w, v: m.v, p: m.p, g: m.g ? 1 : 0, c: Number.isInteger(m.c) && m.c >= 0 && m.c < 6 ? m.c : -1 } : null; // c: the vehicle this player drives
  if (m.t === 'pow') return Number.isInteger(m.n) && m.n >= 0 && m.n < 4 && Number.isInteger(m.h) && m.h >= 0 && m.h < heroes && spot(m.x, m.y, m.z) && spot(m.a, m.b, m.c) && num(m.w, 1e4) ? { t: 'pow', i, n: m.n, h: m.h, x: m.x, y: m.y, z: m.z, a: m.a, b: m.b, c: m.c, w: m.w } : null;
  if (m.t === 'dmg') return !fromHost && Number.isInteger(m.f) && num(m.d, 200) && m.d > 0 && num(m.a, 60) && num(m.c, 60) ? { t: 'dmg', i, f: m.f, d: m.d, a: m.a, c: m.c, s: num(m.s, 8) ? Math.max(0, m.s) : 0 } : null;
  if (m.t === 'heal') return num(m.d, 100) && m.d > 0 && spot(m.x, 0, m.z) ? { t: 'heal', i, d: m.d, x: m.x, z: m.z } : null;
  if (m.t === 'did') return { t: 'did', i, k: String(m.k).slice(0, 8) };
  if (fromHost && m.t === 'f') return Array.isArray(m.l) && m.l.length <= 14 && Number.isInteger(m.k) && m.k >= 0 && m.k < 30 && m.l.every(f => Array.isArray(f) && Number.isInteger(f[0]) && KINDS.includes(f[1]) && spot(f[2], f[3], f[4]) && num(f[5], 1e4) && num(f[6], 5000) && POSES.includes(f[7])) ? { t: 'f', i, k: m.k, l: m.l } : null;
  if (fromHost && m.t === 'ev') return ['car', 'smoke', 'blink', 'ember', 'bolt', 'quake'].includes(m.k) && spot(m.x, m.y, m.z) && spot(m.a, m.b, m.c) ? { t: 'ev', i, k: m.k, x: m.x, y: m.y, z: m.z, a: m.a, b: m.b, c: m.c } : null;
  if (fromHost && ['bye', 'full', 'hi'].includes(m.t)) return { t: m.t, i };
  return null;
}
export function connect({ code, heroes, audio, onMessage, onStatus, onVoice }) {
  const host = !code, links = new Map(); let ws, beat, closed = false, me = 'host', mic = null; code ||= random(5);
  const token = random(10), myId = host ? null : PREFIX + 'g-' + random(10), status = (k, text) => { if (!closed) onStatus(k, text, code); }, signal = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };
  const post = (l, m) => { if (l.ch?.readyState === 'open' && l.ch.bufferedAmount < 65536) l.ch.send(JSON.stringify(m)); };
  const drop = l => { if (links.get(l.peer) !== l) return; links.delete(l.peer); clearTimeout(l.timer); l.heard?.disconnect(); l.tag?.remove(); l.pc.close(); if (!l.ready || closed) return; if (host) { const bye = { t: 'bye', i: l.id }; onMessage(bye); links.forEach(o => post(o, bye)); } else { onMessage({ t: 'end' }); close(); onStatus('off', 'The host left the game.', code); } };
  function link(peer, cid) {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }), l = { peer, cid, pc, id: random(6), ice: [], mix: audio.createMediaStreamDestination() }; links.set(peer, l);
    pc.addTrack(l.mix.stream.getAudioTracks()[0], l.mix.stream); mic?.connect(l.mix); // silent until someone turns the microphone on
    if (host) links.forEach(o => { if (o !== l) o.heard?.connect(l.mix); });
    pc.ontrack = e => { const s = new MediaStream([e.track]); l.tag = Object.assign(new Audio(), { srcObject: s, muted: true }); l.tag.play().catch(() => {}); l.heard = audio.createMediaStreamSource(s); onVoice(l.heard, l.id); if (host) links.forEach(o => { if (o !== l) l.heard.connect(o.mix); }); };
    pc.onicecandidate = e => { if (e.candidate) signal({ type: 'CANDIDATE', dst: peer, payload: { candidate: e.candidate, type: 'data', connectionId: cid } }); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) { if (!host && !l.ready) fail(); else drop(l); } }; pc.ondatachannel = e => use(l, e.channel); l.timer = setTimeout(() => { if (!l.ready) host ? drop(l) : fail(); }, 20000); return l;
  }
  const fail = () => { status('off', 'Could not connect. Check the code, or try another network.'); close(); };
  function use(l, ch) {
    l.ch = ch; ch.onclose = () => drop(l);
    ch.onopen = () => { clearTimeout(l.timer); l.ready = true; if (host && [...links.values()].filter(o => o.ready).length > MAX) { post(l, { t: 'full' }); l.ready = false; setTimeout(() => drop(l), 500); return; } if (host) { post(l, { t: 'hi', i: l.id }); status('on', 'A friend joined.'); } else { status('on', 'Connected.'); ws?.close(); } };
    ch.onmessage = e => { if (!l.ready || typeof e.data !== 'string' || e.data.length > 2000) return; let m; try { m = cleanMessage(JSON.parse(e.data), heroes, !host); } catch { return; } if (!m) return; if (host) { m.i = l.id; if (m.t !== 'dmg') links.forEach(o => { if (o !== l && o.ready) post(o, m); }); } else if (m.t === 'hi') { me = m.i; return; } else if (m.t === 'full') { status('off', 'This game is full (4 players).'); return close(); } onMessage(m); };
  }
  async function signalled({ type, src, payload: p }) {
    if (type === 'ID-TAKEN') { if (!host) return fail(); code = random(5); ws.onclose = null; ws.close(); return open(); }
    if (type === 'OPEN') { if (host) return status('host', 'Waiting for friends.'); const l = link(PREFIX + code, 'dc_' + random(8)); use(l, l.pc.createDataChannel('game')); await l.pc.setLocalDescription(await l.pc.createOffer()); return signal({ type: 'OFFER', dst: l.peer, payload: { sdp: l.pc.localDescription, type: 'data', connectionId: l.cid, label: l.cid, reliable: true, serialization: 'json' } }); }
    if (type === 'EXPIRE' && !host) { status('off', 'No game found with this code.'); return close(); }
    if (type === 'OFFER' && host && p?.sdp && !links.has(src) && links.size < 8) { const l = link(src, p.connectionId); await l.pc.setRemoteDescription(p.sdp); await l.pc.setLocalDescription(await l.pc.createAnswer()); signal({ type: 'ANSWER', dst: src, payload: { sdp: l.pc.localDescription, type: 'data', connectionId: l.cid } }); return flush(l); }
    const l = links.get(src); if (!l) return; if (type === 'ANSWER' && !host) { await l.pc.setRemoteDescription(p.sdp); flush(l); } if (type === 'CANDIDATE' && p?.candidate) { l.ice.push(p.candidate); if (l.pc.remoteDescription) flush(l); }
  }
  const flush = l => { for (const c of l.ice.splice(0)) l.pc.addIceCandidate(c).catch(() => {}); };
  function open() { status('wait', host ? 'Making a code…' : 'Joining…'); clearInterval(beat); ws = new WebSocket(`wss://0.peerjs.com/peerjs?key=peerjs&id=${host ? PREFIX + code : myId}&token=${token}&version=1.5.4`); ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch { return; } signalled(m).catch(() => { if (!host) fail(); }); }; ws.onclose = () => { clearInterval(beat); if (closed) return; if (host) setTimeout(() => { if (!closed) open(); }, 3000); else if (![...links.values()].some(l => l.ready)) fail(); }; beat = setInterval(() => signal({ type: 'HEARTBEAT' }), 5000); }
  function close() { closed = true; clearInterval(beat); ws?.close(); for (const l of [...links.values()]) { clearTimeout(l.timer); l.heard?.disconnect(); l.tag?.remove(); l.pc.close(); } links.clear(); }
  open();
  return { host, send: m => links.forEach(l => { if (l.ready) post(l, host ? { ...m, i: 'host' } : m); }), close, setMic(node) { links.forEach(l => { if (mic) try { mic.disconnect(l.mix); } catch { /* it was not connected */ } node?.connect(l.mix); }); mic = node; }, get id() { return me; }, get live() { return !closed && [...links.values()].some(l => l.ready); } };
}
