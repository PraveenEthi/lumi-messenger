// Lumi browser client: login screen + a small real-time database client over Socket.IO.
// It exposes window.claude.use('db' | 'user' | 'assets') so the app in index.html
// talks to your own server.
(function () {
  const TOKEN_KEY = 'lumi:token';
  const getToken = () => { try { return localStorage.getItem(TOKEN_KEY); } catch { return null; } };
  const setToken = t => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch {} };
  const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  const escH = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  async function api(path, body, token) {
    const r = await fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Request failed');
    return j;
  }

  /* ---------- login / sign-up screen ---------- */
  function loginScreen() {
    return new Promise(resolve => {
      const wrap = document.createElement('div');
      wrap.id = 'auth';
      wrap.innerHTML = `
      <style>
        #auth{position:fixed;inset:0;z-index:500;display:grid;place-items:center;padding:20px;background:
          radial-gradient(60% 50% at 10% 0%,rgba(167,139,250,.35),transparent 70%),
          radial-gradient(50% 40% at 100% 100%,rgba(244,114,182,.3),transparent 70%),#0d0915;color:#f5f0fb;font-family:Outfit,system-ui,sans-serif}
        #auth .card{width:min(400px,100%);background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1);border-radius:28px;padding:30px;backdrop-filter:blur(20px)}
        #auth h1{font-family:'Instrument Serif',serif;font-style:italic;font-weight:400;font-size:64px;margin:0;text-align:center;background:linear-gradient(90deg,#a78bfa,#f472b6,#fbbf24);-webkit-background-clip:text;background-clip:text;color:transparent}
        #auth p.sub{text-align:center;color:#a69bb8;margin:0 0 22px}
        #auth .tabs{display:flex;background:rgba(255,255,255,.06);border-radius:999px;padding:4px;margin-bottom:16px}
        #auth .tabs button{flex:1;padding:9px;border-radius:999px;border:0;background:none;color:#a69bb8;font:inherit;cursor:pointer}
        #auth .tabs button.on{background:rgba(255,255,255,.12);color:#fff}
        #auth input{width:100%;box-sizing:border-box;margin-bottom:10px;padding:12px 14px;border-radius:14px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.05);color:#fff;font:inherit;outline:none}
        #auth input:focus{border-color:#a78bfa}
        #auth .go{width:100%;padding:13px;border:0;border-radius:999px;font:inherit;font-weight:600;color:#fff;cursor:pointer;background:linear-gradient(135deg,#a78bfa,#f472b6);margin-top:6px}
        #auth .go:disabled{opacity:.6}
        #auth .err{color:#fda4af;min-height:20px;font-size:14px;margin:4px 2px}
      </style>
      <form class="card" autocomplete="on">
        <h1>lumi</h1><p class="sub">Talk, share & play with your people.</p>
        <div class="tabs"><button type="button" data-m="login" class="on">Log in</button><button type="button" data-m="register">Sign up</button></div>
        <input name="name" placeholder="Your name" autocomplete="name" style="display:none" maxlength="40">
        <input name="username" placeholder="Username" autocomplete="username" required maxlength="20">
        <input name="password" type="password" placeholder="Password" autocomplete="current-password" required minlength="6">
        <div class="err"></div>
        <button class="go" type="submit">Log in</button>
      </form>`;
      document.body.appendChild(wrap);
      const f = wrap.querySelector('form');
      let mode = 'login';
      wrap.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
        mode = b.dataset.m;
        wrap.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
        f.name.style.display = mode === 'register' ? 'block' : 'none';
        f.password.autocomplete = mode === 'register' ? 'new-password' : 'current-password';
        f.querySelector('.go').textContent = mode === 'register' ? 'Create account' : 'Log in';
      });
      f.onsubmit = async e => {
        e.preventDefault();
        const go = f.querySelector('.go'); go.disabled = true;
        try {
          const r = await api('/api/' + mode, { name: f.name.value, username: f.username.value, password: f.password.value });
          setToken(r.token); wrap.remove(); resolve(r.token);
        } catch (err) { wrap.querySelector('.err').textContent = err.message; go.disabled = false; }
      };
    });
  }

  /* ---------- database client ---------- */
  function makeDB(socket) {
    const subs = new Map(); // subId -> {msg, cb}
    const call = (ev, payload) => new Promise((res, rej) => {
      socket.timeout(15000).emit(ev, payload, (err, r) => {
        if (err) return rej({ code: 'unavailable', message: 'Server not responding' });
        r && r.ok ? res(r.result) : rej((r && r.error) || { code: 'unavailable', message: 'Failed' });
      });
    });
    const docSnap = s => ({ id: s.id, exists: !!s.exists, data: () => s.data, metadata: { fromCache: false, hasPendingWrites: false } });
    const querySnap = rows => {
      const docs = rows.map(r => ({ id: r.id, exists: true, data: () => r.data, metadata: { fromCache: false, hasPendingWrites: false } }));
      return { docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: { fromCache: false, hasPendingWrites: false } };
    };
    socket.on('db:snap', ({ subId, snap }) => { const s = subs.get(subId); if (s) s.deliver(snap); });
    // re-subscribe after a reconnect
    socket.on('connect', () => subs.forEach((s, id) => call('db:sub', { subId: id, ...s.msg }).then(s.deliver).catch(() => {})));

    function subscribe(msg, wrap, next, error) {
      const subId = rid();
      const s = { msg, deliver: raw => next(wrap(raw)) };
      subs.set(subId, s);
      call('db:sub', { subId, ...msg }).then(s.deliver).catch(e => { subs.delete(subId); error ? error(e) : console.error(e); });
      return () => { subs.delete(subId); socket.emit('db:unsub', { subId }); };
    }
    function docRef(path) {
      return {
        id: path.split('/').pop(), path,
        get: () => call('db:get', { path }).then(docSnap),
        set: data => call('db:write', { op: 'set', path, data }).then(() => {}),
        update: data => call('db:write', { op: 'update', path, data }).then(() => {}),
        delete: () => call('db:write', { op: 'delete', path }).then(() => {}),
        onSnapshot: (next, error) => subscribe({ kind: 'doc', path }, docSnap, next, error),
        collection: p => colRef(path + '/' + p)
      };
    }
    function query(path, filters = [], order = null, limit = null) {
      const q = { path, filters, order, limit };
      return {
        where: (f, op, v) => query(path, [...filters, [f, op, v]], order, limit),
        orderBy: (f, dir = 'asc') => query(path, filters, [f, dir], limit),
        limit: n => query(path, filters, order, n),
        get: () => call('db:query', q).then(querySnap),
        onSnapshot: (next, error) => subscribe({ kind: 'query', ...q }, querySnap, next, error)
      };
    }
    function colRef(path) {
      return Object.assign(query(path), {
        path,
        doc: id => docRef(path + '/' + (id || rid())),
        add: async data => { const r = docRef(path + '/' + rid()); await r.set(data); return r; }
      });
    }
    return { doc: docRef, collection: colRef };
  }

  /* ---------- start ---------- */
  async function start() {
    let token = getToken();
    if (token) { try { await api('/api/me', null, token); } catch { setToken(null); token = null; } }
    if (!token) token = await loginScreen();

    const socket = io({ auth: { token } });
    await new Promise((res, rej) => { socket.once('connect', res); socket.once('connect_error', rej); })
      .catch(() => { setToken(null); location.reload(); });

    const emit = (ev, p) => new Promise((res, rej) => socket.timeout(15000).emit(ev, p, (e, r) => e ? rej(e) : r.ok ? res(r.result) : rej(r.error)));
    const me = await emit('user:me', {});
    const db = makeDB(socket);
    const user = {
      id: async () => me.id,
      me: async () => ({ id: me.id, name: me.name }),
      isOwner: () => false, canEdit: () => false, can: async () => true,
      profiles: ids => emit('user:profiles', { ids }),
      search: q => emit('user:search', { q })
    };
    const assets = {
      upload: async blob => {
        const fd = new FormData();
        fd.append('file', blob, 'upload');
        const r = await fetch('/api/upload', { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: fd });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || 'Upload failed');
        return j;
      }
    };
    const presenceCbs = new Set(), typingCbs = new Set(), signalCbs = new Set();
    socket.on('call:signal', s => signalCbs.forEach(cb => cb(s)));
    socket.on('presence', p => presenceCbs.forEach(cb => cb(p)));
    socket.on('typing', t => typingCbs.forEach(cb => cb(t)));
    socket.on('connect', () => presenceCbs.forEach(cb => cb({ resync: true })));
    const presence = {
      list: () => emit('presence:list', {}),
      onChange: cb => { presenceCbs.add(cb); return () => presenceCbs.delete(cb); },
      onTyping: cb => { typingCbs.add(cb); return () => typingCbs.delete(cb); },
      typing: chatId => socket.emit('typing', { chatId }),
      signal: (to, chatId, data) => socket.emit('call:signal', { to, chatId, data }),
      onSignal: cb => { signalCbs.add(cb); return () => signalCbs.delete(cb); },
      searchMessages: q => emit('search:messages', { q })
    };
    window.LUMI_LOGOUT = async () => { await api('/api/logout', {}, token).catch(() => {}); setToken(null); location.reload(); };
    window.claude = { use: async name => ({ db, user, assets, presence }[name] || null) };
  }

  // Opened without the server (e.g. double-clicking index.html)? Skip login and let the app run in demo mode.
  window.LUMI_READY = (location.protocol === 'file:' || typeof io === 'undefined') ? Promise.resolve() : start();
})();
