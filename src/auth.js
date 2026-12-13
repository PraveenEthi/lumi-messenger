// Accounts and sessions. Passwords are hashed with scrypt + a per-user salt.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

class Auth {
  constructor(file) {
    this.file = file;
    this.state = { users: {}, sessions: {} };
    try { this.state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  }
  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.state, null, 2));
    fs.renameSync(this.file + '.tmp', this.file);
  }
  hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }
  newSession(uid) {
    const token = crypto.randomBytes(32).toString('hex');
    this.state.sessions[token] = { uid, created: Date.now() };
    this.save();
    return token;
  }
  register({ username, name, password }) {
    username = String(username || '').trim().toLowerCase();
    name = String(name || '').trim().slice(0, 40);
    password = String(password || '');
    if (!/^[a-z0-9_.]{3,20}$/.test(username)) throw new Error('Username must be 3–20 letters, numbers, _ or .');
    if (password.length < 6) throw new Error('Password must be at least 6 characters');
    if (!name) name = username;
    if (Object.values(this.state.users).some(u => u.username === username)) throw new Error('That username is taken');
    const id = 'u' + crypto.randomBytes(8).toString('hex');
    const salt = crypto.randomBytes(16).toString('hex');
    this.state.users[id] = { id, username, name, salt, hash: this.hashPw(password, salt), created: Date.now() };
    this.save();
    return { token: this.newSession(id), user: this.publicUser(id) };
  }
  login({ username, password }) {
    username = String(username || '').trim().toLowerCase();
    const u = Object.values(this.state.users).find(x => x.username === username);
    const ok = u && crypto.timingSafeEqual(Buffer.from(this.hashPw(String(password || ''), u.salt), 'hex'), Buffer.from(u.hash, 'hex'));
    if (!ok) throw new Error('Wrong username or password');
    return { token: this.newSession(u.id), user: this.publicUser(u.id) };
  }
  logout(token) { delete this.state.sessions[token]; this.save(); }
  check(token) {
    const s = token && this.state.sessions[token];
    return s && this.state.users[s.uid] ? s.uid : null;
  }
  publicUser(id) {
    const u = this.state.users[id];
    return u ? { id: u.id, name: u.name, username: u.username } : null;
  }
  allIds() { return Object.keys(this.state.users); }
  search(q, limit = 20) {
    q = String(q || '').toLowerCase();
    return Object.values(this.state.users)
      .filter(u => !q || u.username.includes(q) || u.name.toLowerCase().includes(q))
      .slice(0, limit)
      .map(u => ({ id: u.id, name: u.name, username: u.username }));
  }
}

module.exports = { Auth };
