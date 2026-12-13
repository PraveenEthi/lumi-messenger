// Who may read and write what. Every database call from a browser goes through here.
//
//  profiles/<uid>                 everyone reads, only that user writes
//  chats/<chatId>                 only members read/write ("lounge" is open to everyone)
//  chats/<chatId>/messages/<id>   same as the chat; you can only send as yourself
//  posts/<id>                     everyone reads; author edits/deletes; others may only toggle their own like
//  posts/<id>/comments/<id>       everyone reads; you comment as yourself; author or post owner deletes
//  stories/<id>                   everyone reads; author creates/deletes
//  data/users/<uid>/...           private to that user
const { parentOf } = require('./store');

// Same hash the browser uses to name a direct-message chat (see public/index.html → hash()).
function hash(str) {
  let h1 = 0x811c9dc5, h2 = 0x2545f491;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 2246822519);
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}
const dmId = (a, b) => 'dm-' + hash([a, b].sort().join('|'));

function makeRules(store, auth) {
  function dmPartner(chatId, uid) {
    if (!chatId.startsWith('dm-')) return null;
    return auth.allIds().find(o => o !== uid && dmId(uid, o) === chatId) || null;
  }
  function chatAccess(chatId, uid) {
    if (chatId === 'lounge') return true;
    const chat = store.get('chats/' + chatId);
    if (chat && Array.isArray(chat.members)) return chat.members.includes(uid);
    return !!dmPartner(chatId, uid);
  }
  function canRead(path, uid) {
    const s = path.split('/');
    if (s[0] === 'data') return s[1] === 'users' && s[2] === uid;
    if (s[0] === 'chats') return s.length >= 2 ? chatAccess(s[1], uid) : true;
    if (s[0] === 'stories' && s.length > 2) {
      // story views: only the viewer and the story's owner can see them
      const story = store.get('stories/' + s[1]);
      return s[2] === 'views' && (s[3] === uid || (!!story && story.from === uid));
    }
    return ['profiles', 'posts', 'stories'].includes(s[0]);
  }
  const validName = n => typeof n === 'string' && n.trim().length >= 1 && n.length <= 40;
  const validMembers = (m, ids) => Array.isArray(m) && m.length <= 50 && new Set(m).size === m.length && m.every(x => typeof x === 'string' && ids.includes(x));
  const plain = o => o && typeof o === 'object' && !Array.isArray(o);
  const onlyKeys = (obj, keys) => obj && typeof obj === 'object' && Object.keys(obj).every(k => keys.includes(k));

  // op: 'set' | 'update' | 'delete'
  function canWrite(op, path, data, uid) {
    const s = path.split('/');
    const old = store.get(path);
    if (s[0] === 'data') return s[1] === 'users' && s[2] === uid;

    if (s[0] === 'profiles' && s.length === 2) {
      if (s[1] !== uid || op === 'delete') return false;
      return op !== 'set' || data.uid === uid;
    }

    if (s[0] === 'chats') {
      const newGroup = s.length === 2 && s[1].startsWith('g-') && op === 'set' && !old;
      if (!newGroup && !chatAccess(s[1], uid)) return false;
      if (s.length === 2) {
        if (op === 'delete') return false;
        if (op === 'set' && s[1] === 'lounge') return data.group === true && Array.isArray(data.members) && data.members.length === 0;
        if (s[1].startsWith('g-')) {
          // creating a group: you must be its creator and a member; everyone added must have an account
          if (op === 'set') {
          if (old) return false;
          const ids = auth.allIds();
          return data.group === true && data.createdBy === uid && validName(data.name) &&
            validMembers(data.members, ids) && data.members.includes(uid) && data.members.length >= 2;
          }
        }
        const partner = dmPartner(s[1], uid);
        if (op === 'set' && s[1] !== 'lounge' && !s[1].startsWith('g-')) return !!partner && Array.isArray(data.members) && data.members.length === 2 &&
          data.members.includes(uid) && data.members.includes(partner) && data.group === false;
        // updates: new last message, your own read receipt, leaving a group (milestone 2)
        const chat = store.get(path);
        if (!chat) return false;
        return Object.keys(data).every(k => {
          if (k === 'updatedAt') return typeof data[k] === 'number';
          if (k === 'last') return plain(data.last) && data.last.from === uid;
          if (k === 'reads') return onlyKeys(data.reads, [uid]) && typeof data.reads[uid] === 'number';
          if (!s[1].startsWith('g-')) return false;
          if (k === 'name') return validName(data.name);
          if (k === 'emoji') return typeof data.emoji === 'string' && data.emoji.length <= 8;
          if (k === 'members') {
            const next = data.members, prev = chat.members || [];
            if (!validMembers(next, auth.allIds())) return false;
            const leaving = !next.includes(uid) && next.length === prev.length - 1 && next.every(m => prev.includes(m));
            const adding = chat.createdBy === uid && next.includes(uid) && prev.every(m => next.includes(m));
            return leaving || adding;
          }
          return false;
        });
      }
      if (s.length === 4 && s[2] === 'messages') {
        if (op === 'delete') return !!old && old.from === uid;
        if (op === 'set') return old ? old.from === data.from : data.from === uid;
        if (!old || 'from' in data || 'at' in data) return false;
        if (old.from === uid) return true; // your own message: edit it
        // someone else's message: only your own reaction / vote, or a game move
        return Object.keys(data).every(k => {
          if (k === 'reactions' || k === 'votes') return onlyKeys(data[k], [uid]);
          if (['board', 'turn', 'o', 'winner'].includes(k)) return old.type === 'ttt';
          return false;
        });
      }
      return false;
    }

    if (s[0] === 'posts' && s.length === 2) {
      if (op === 'set') return old ? old.from === uid && data.from === uid : data.from === uid;
      if (op === 'delete') return !!old && old.from === uid;
      if (old && old.from === uid) return !('from' in data);
      // someone else's post: may only change their own like
      return onlyKeys(data, ['likes']) && onlyKeys(data.likes, [uid]) && typeof data.likes[uid] === 'boolean';
    }
    if (s[0] === 'posts' && s.length === 4 && s[2] === 'comments') {
      if (op === 'set') return !old && data.from === uid && typeof data.text === 'string' && data.text.length <= 500;
      if (op === 'delete') { const post = store.get('posts/' + s[1]); return !!old && (old.from === uid || (post && post.from === uid)); }
      return false;
    }
    if (s[0] === 'stories' && s.length === 4 && s[2] === 'views') {
      return op === 'set' && s[3] === uid && !!store.get('stories/' + s[1]) && onlyKeys(data, ['at']) && typeof data.at === 'number';
    }
    if (s[0] === 'stories' && s.length === 2) {
      if (op === 'set') return !old && data.from === uid;
      if (op === 'delete') return !!old && old.from === uid;
      return false;
    }
    return false;
  }

  // Documents whose visibility can change when `path` is written (used to refresh subscriptions).
  const affected = path => [path, parentOf(path)];

  return { canRead, canWrite, affected, chatAccess };
}

module.exports = { makeRules, hash, dmId };
