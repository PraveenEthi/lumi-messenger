// Lumi Messenger — server
// Express serves the app and media files, Socket.IO carries real-time data.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const multer = require('multer');
const { Server } = require('socket.io');
const { rateLimit } = require('express-rate-limit');
const { Store, isDocPath, isColPath, parentOf } = require('./src/store');
const { Auth } = require('./src/auth');
const { makeRules } = require('./src/rules');

const PORT = process.env.PORT || 3000;
// On a host with a persistent disk, set DATA_DIR to the disk's mount path (e.g. /var/data).
const BASE_DIR = process.env.DATA_DIR || __dirname;
const DATA_DIR = path.join(BASE_DIR, 'data');
const UPLOAD_DIR = path.join(BASE_DIR, 'uploads');
const MAX_UPLOAD = 25 * 1024 * 1024;     // 25 MB per file
const MAX_DOC = 256 * 1024;              // 256 KB per database document
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const store = new Store(path.join(DATA_DIR, 'db.json'));
const auth = new Auth(path.join(DATA_DIR, 'users.json'));
const rules = makeRules(store, auth);

const app = express();
app.set('trust proxy', 1); // correct visitor IPs behind Render, Railway or a Cloudflare tunnel
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'X-Frame-Options': 'SAMEORIGIN' });
  next();
});
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, file) => { if (file.endsWith('sw.js') || file.endsWith('.html')) res.set('Cache-Control', 'no-cache'); }
}));
app.get('/healthz', (req, res) => res.json({ ok: true }));

// Slow down password guessing and upload spam
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many attempts. Wait 15 minutes and try again.' } });
const uploadLimiter = rateLimit({ windowMs: 10 * 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
  message: { error: 'Too many uploads. Wait a few minutes and try again.' } });

const tokenOf = req => (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
const requireUser = (req, res, next) => {
  const uid = auth.check(tokenOf(req));
  if (!uid) return res.status(401).json({ error: 'Please log in' });
  req.uid = uid; next();
};

/* ---------- accounts ---------- */
app.post('/api/register', authLimiter, (req, res) => {
  try { res.json(auth.register(req.body || {})); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/login', authLimiter, (req, res) => {
  try { res.json(auth.login(req.body || {})); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post('/api/logout', (req, res) => { auth.logout(tokenOf(req)); res.json({ ok: true }); });
app.get('/api/me', requireUser, (req, res) => res.json({ user: auth.publicUser(req.uid) }));

/* ---------- media uploads ---------- */
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'audio/webm': '.weba', 'audio/mp4': '.m4a', 'audio/mpeg': '.mp3', 'audio/ogg': '.ogg', 'audio/wav': '.wav', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + (EXT[file.mimetype] || '.bin'))
  }),
  limits: { fileSize: MAX_UPLOAD, files: 1 },
  fileFilter: (req, file, cb) => cb(null, !!EXT[file.mimetype])
});
app.post('/api/upload', uploadLimiter, requireUser, (req, res) => {
  upload.single('file')(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'File is over 25 MB' : err.message });
    if (!req.file) return res.status(400).json({ error: 'Unsupported file type' });
    res.json({ id: req.file.filename, url: '/_blob/' + req.file.filename, sizeBytes: req.file.size, contentType: req.file.mimetype });
  });
});
// Files are served by an unguessable random id.
app.get('/_blob/:id', (req, res) => {
  if (!/^[a-f0-9]{32}\.[a-z0-9]{2,5}$/.test(req.params.id)) return res.sendStatus(404);
  res.sendFile(path.join(UPLOAD_DIR, req.params.id), { maxAge: '30d', immutable: true }, e => e && !res.headersSent && res.sendStatus(404));
});

/* ---------- real-time database over Socket.IO ---------- */
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e6 });

io.use((socket, next) => {
  const uid = auth.check(socket.handshake.auth && socket.handshake.auth.token);
  if (!uid) return next(new Error('unauthorized'));
  socket.data.uid = uid; socket.data.subs = new Map(); next();
});

const E = (code, message) => ({ code, message });
const plainObject = d => d && typeof d === 'object' && !Array.isArray(d);

function snapshotFor(sub, uid) {
  if (sub.kind === 'doc') {
    const d = rules.canRead(sub.path, uid) ? store.get(sub.path) : undefined;
    return { id: sub.path.split('/').pop(), exists: d !== undefined, data: d };
  }
  // read access is checked per document, so private chats never leak through a query
  const rows = store.query(sub.path, sub.filters, sub.order, null).filter(r => rules.canRead(r.path, uid));
  return (sub.limit ? rows.slice(0, sub.limit) : rows).map(r => ({ id: r.id, data: r.data }));
}
function broadcast(changedPath) {
  const touched = new Set(rules.affected(changedPath));
  for (const [, s] of io.sockets.sockets) {
    for (const [subId, sub] of s.data.subs) {
      if (touched.has(sub.path)) s.emit('db:snap', { subId, snap: snapshotFor(sub, s.data.uid) });
    }
  }
}
function validQuery(q) {
  if (!isColPath(q.path)) return false;
  if (!Array.isArray(q.filters) || q.filters.length > 10) return false;
  return q.filters.every(f => Array.isArray(f) && f.length === 3 && typeof f[0] === 'string');
}

/* ---------- presence: who is online, last seen, typing ---------- */
const online = new Map(); // uid -> number of open tabs/devices
function setPresence(uid, isOnline) {
  const payload = { uid, online: isOnline };
  if (!isOnline) {
    payload.lastSeen = Date.now();
    if (store.get('profiles/' + uid)) { store.update('profiles/' + uid, { lastSeen: payload.lastSeen }); broadcast('profiles/' + uid); }
  }
  io.emit('presence', payload);
}

io.on('connection', socket => {
  const uid = socket.data.uid;
  online.set(uid, (online.get(uid) || 0) + 1);
  if (online.get(uid) === 1) setPresence(uid, true);
  socket.on('disconnect', () => {
    const n = (online.get(uid) || 1) - 1;
    if (n <= 0) { online.delete(uid); setPresence(uid, false); } else online.set(uid, n);
  });
  socket.on('typing', ({ chatId } = {}) => {
    if (typeof chatId !== 'string' || chatId.length > 100 || !rules.chatAccess(chatId, uid)) return;
    const t = Date.now();
    if (t - (socket.data.lastTyping || 0) < 1500) return; // throttle
    socket.data.lastTyping = t;
    for (const [, s] of io.sockets.sockets) {
      if (s.data.uid !== uid && rules.chatAccess(chatId, s.data.uid)) s.emit('typing', { chatId, uid });
    }
  });
  const guard = fn => async (payload, ack) => {
    if (typeof ack !== 'function') return;
    try { ack({ ok: true, result: await fn(payload || {}) }); }
    catch (e) { ack({ ok: false, error: e && e.code ? e : E('unavailable', String(e && e.message || e)) }); }
  };

  socket.on('db:get', guard(({ path: p }) => {
    if (!isDocPath(p)) throw E('invalid_argument', 'Bad document path');
    return snapshotFor({ kind: 'doc', path: p }, uid);
  }));
  socket.on('db:query', guard(q => {
    if (!validQuery(q)) throw E('invalid_argument', 'Bad query');
    return snapshotFor({ kind: 'query', ...q }, uid);
  }));
  socket.on('db:write', guard(({ op, path: p, data }) => {
    // at most 60 writes per 10 seconds per connection
    const t = Date.now(); const w = socket.data.writes = (socket.data.writes || []).filter(x => t - x < 10000);
    if (w.length >= 60) throw E('resource_exhausted', 'Too many changes at once');
    w.push(t);
    if (!isDocPath(p) || !['set', 'update', 'delete'].includes(op)) throw E('invalid_argument', 'Bad write');
    if (op !== 'delete') {
      if (!plainObject(data)) throw E('invalid_argument', 'Body must be an object');
      if (JSON.stringify(data).length > MAX_DOC) throw E('invalid_argument', 'Document over 256 KB');
    }
    const creatingGroup = op === 'set' && /^chats\/g-[A-Za-z0-9]+$/.test(p) && !store.get(p);
    if ((!creatingGroup && !rules.canRead(p, uid)) || !rules.canWrite(op, p, data || {}, uid)) throw E('invalid_argument', 'Not allowed');
    if (op === 'set') store.set(p, data);
    else if (op === 'update') store.update(p, data);
    else store.delete(p);
    broadcast(p);
    return true;
  }));
  socket.on('db:sub', guard(({ subId, kind, path: p, filters = [], order = null, limit = null }) => {
    if (typeof subId !== 'string' || socket.data.subs.size >= 64) throw E('resource_exhausted', 'Too many subscriptions');
    const sub = kind === 'doc' ? { kind, path: p } : { kind: 'query', path: p, filters, order, limit };
    if (kind === 'doc' ? !isDocPath(p) : !validQuery(sub)) throw E('invalid_argument', 'Bad subscription');
    socket.data.subs.set(subId, sub);
    return snapshotFor(sub, uid);
  }));
  socket.on('db:unsub', ({ subId } = {}) => socket.data.subs.delete(subId));

  socket.on('presence:list', guard(() => ({ online: [...online.keys()] })));

  /* ---------- calls: relay WebRTC signalling between the two people in a DM ---------- */
  socket.on('call:signal', ({ to, chatId, data } = {}) => {
    if (typeof to !== 'string' || typeof chatId !== 'string' || !data || typeof data !== 'object') return;
    if (!chatId.startsWith('dm-') || !rules.chatAccess(chatId, uid) || !rules.chatAccess(chatId, to)) return;
    if (JSON.stringify(data).length > 100000) return;
    for (const [, s] of io.sockets.sockets) {
      if (s !== socket && s.data.uid === to) s.emit('call:signal', { from: uid, chatId, data });
    }
  });

  /* ---------- search: text messages in chats you belong to ---------- */
  socket.on('search:messages', guard(({ q }) => {
    q = String(q || '').trim().toLowerCase();
    if (q.length < 2) return [];
    const out = [], access = new Map();
    for (const [p, d] of store.docs) {
      const s = p.split('/');
      if (s.length !== 4 || s[0] !== 'chats' || s[2] !== 'messages') continue;
      if (typeof d.text !== 'string' || d.type === 'sticker' || !d.text.toLowerCase().includes(q)) continue;
      if (!access.has(s[1])) access.set(s[1], rules.chatAccess(s[1], uid));
      if (access.get(s[1])) out.push({ chatId: s[1], id: s[3], from: d.from, at: d.at, text: d.text.slice(0, 300) });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, 50);
  }));
  socket.on('user:me', guard(() => auth.publicUser(uid)));
  socket.on('user:profiles', guard(({ ids }) => {
    const out = {};
    (Array.isArray(ids) ? ids.slice(0, 200) : []).forEach(id => { const u = auth.publicUser(String(id)); out[id] = { name: u ? u.name : '' }; });
    return out;
  }));
  socket.on('user:search', guard(({ q }) => auth.search(q)));
});

server.listen(PORT, () => {
  console.log(`\n  ✨ Lumi is running → http://localhost:${PORT}\n`);
});
