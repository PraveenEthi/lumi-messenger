// Tiny document store: JSON documents at slash-separated paths, saved to disk.
// Paths with an even number of segments are documents ("posts/abc"),
// odd ones are collections ("posts", "chats/x/messages").
const fs = require('fs');
const path = require('path');

const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

function isDocPath(p) {
  if (typeof p !== 'string' || p.length > 1000) return false;
  const s = p.split('/');
  return s.length % 2 === 0 && s.length <= 16 && s.every(x => SEG.test(x) && x !== '.' && x !== '..');
}
function isColPath(p) {
  if (typeof p !== 'string' || p.length > 1000) return false;
  const s = p.split('/');
  return s.length % 2 === 1 && s.length <= 15 && s.every(x => SEG.test(x) && x !== '.' && x !== '..');
}
const parentOf = p => p.split('/').slice(0, -1).join('/');

function deepMerge(a, b) {
  const o = { ...(a || {}) };
  for (const k of Object.keys(b)) {
    const v = b[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) o[k] = deepMerge(o[k], v);
    else o[k] = v;
  }
  return o;
}

class Store {
  constructor(file) {
    this.file = file;
    this.docs = new Map();
    this.timer = null;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      for (const [k, v] of Object.entries(raw)) this.docs.set(k, v);
    } catch { /* first run */ }
  }
  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      const tmp = this.file + '.tmp';
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.docs)));
      fs.renameSync(tmp, this.file); // atomic replace
    }, 300);
  }
  get(p) { return this.docs.get(p); }
  set(p, data) { this.docs.set(p, JSON.parse(JSON.stringify(data))); this.save(); }
  update(p, data) {
    if (!this.docs.has(p)) throw { code: 'invalid_argument', message: 'Document does not exist' };
    this.docs.set(p, deepMerge(this.docs.get(p), JSON.parse(JSON.stringify(data))));
    this.save();
  }
  delete(p) { this.docs.delete(p); this.save(); }
  query(col, filters = [], order = null, limit = null) {
    let out = [];
    for (const [p, d] of this.docs) if (parentOf(p) === col) out.push({ id: p.split('/').pop(), path: p, data: d });
    for (const [field, op, val] of filters) {
      out = out.filter(({ data }) => {
        const x = data[field];
        switch (op) {
          case '==': return x === val;
          case '!=': return x !== val;
          case '<': return x < val;
          case '<=': return x <= val;
          case '>': return x > val;
          case '>=': return x >= val;
          case 'in': return Array.isArray(val) && val.includes(x);
          case 'not-in': return Array.isArray(val) && !val.includes(x);
          case 'array-contains': return Array.isArray(x) && x.includes(val);
          default: return false;
        }
      });
    }
    if (order) {
      const [f, dir] = order;
      out.sort((a, b) => {
        const x = a.data[f], y = b.data[f];
        if (x === y) return 0;
        if (x === undefined) return 1;
        if (y === undefined) return -1;
        return (x < y ? -1 : 1) * (dir === 'desc' ? -1 : 1);
      });
    } else out.sort((a, b) => (a.id < b.id ? -1 : 1));
    if (limit) out = out.slice(0, Math.min(1000, limit));
    return out;
  }
}

module.exports = { Store, isDocPath, isColPath, parentOf };
