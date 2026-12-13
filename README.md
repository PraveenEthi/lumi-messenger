# ✨ Lumi Messenger

A real-time messenger with an aesthetic UI:

- **Chats**: 1-to-1 DMs plus "The Lounge" group chat. You can send text, emoji stickers, photos, videos, **voice notes** and round **video notes**, and react to messages (❤️ 😂 😮 😢 🔥 👍, or double-click for ❤️).
- **Moments**: an Instagram-style feed with photo/video/text-card posts, 7 photo filters, likes (double-tap), comments and send-to-chat, plus 24-hour **Stories**.
- **Play**: a daily vibe check, Memory Match, a Reflex Test, leaderboards, and in-chat games (Tic-tac-toe, Would You Rather polls, Truth or Dare, dice).
- **You**: an emoji avatar, colour, bio, 4 themes (Dusk, Sakura, Ocean, Noir) and a grid of your posts.

- **New in this version**:
  - online dots, "last seen" and a live "typing…" indicator
  - "Seen" read receipts ("Seen by Bob, Carol" in groups)
  - reply to a specific message, plus Copy, Edit (within 15 minutes) and Unsend
  - **group chats**: name, icon and members; the creator can add people and anyone can leave; plus a chat info panel
  - mute a chat, unread counts in the tab title and nav, a soft chime, and desktop notifications
  - **install Lumi as an app** on phone or desktop (PWA)
  - 📞 **voice and video calls** between two people, with mute, camera off, and a call log in the chat ("Missed call" + **Call back**)
  - 🔎 **search all your messages** from the chat search box, then jump straight to the message
  - 👁 **story viewers**: see who viewed your story (only you can see this), and react to friends' stories
  - protection against password guessing and upload spam, plus safer security headers

Built with **Node.js + Express + Socket.IO**. Data is saved to JSON files and media to the `uploads/` folder, so you don't need to set up a database.

---

## 📁 Folder structure

```
lumi-messenger/
├── package.json            # dependencies & npm scripts
├── server.js               # Express + Socket.IO server (API, uploads, real-time sync)
├── src/
│   ├── store.js            # JSON document store (paths like posts/abc), saved to data/db.json
│   ├── auth.js             # sign-up / log-in, scrypt password hashing, sessions
│   └── rules.js            # privacy & permission rules for every read/write
├── public/                 # everything the browser loads
│   ├── index.html          # the whole UI: styles, screens, chat, groups, feed, games
│   ├── manifest.webmanifest# makes Lumi installable as an app
│   ├── sw.js               # service worker: fast loading + image caching
│   ├── icons/              # app icons (192, 512, Apple touch, SVG)
│   └── js/
│       └── lumi-client.js  # login screen + real-time client (database, presence, typing)
├── data/                   # created automatically: db.json (content), users.json (accounts)
├── uploads/                # created automatically: photos, videos, voice/video notes
├── .gitignore
└── README.md
```

---

## 🚀 How to run it (step by step)

### 1. Install Node.js
Download the **LTS** version from https://nodejs.org (it must be version 18 or newer), then check it:
```bash
node -v
npm -v
```

### 2. Get the project
Unzip `lumi-messenger.zip` and open a terminal **inside** the folder:
```bash
cd lumi-messenger
```

### 3. Install the dependencies
```bash
npm install
```

### 4. Start the server
```bash
npm start
```
You should see `✨ Lumi is running → http://localhost:3000`.
(For development, `npm run dev` restarts the server automatically when you edit `server.js`.)

### 5. Open the app
Go to **http://localhost:3000**, click **Sign up**, and create an account.

### 6. Chat with a second person
- **On the same computer:** open a **private/incognito window** at `http://localhost:3000` and sign up as a second user.
- **On your phone or a friend's laptop (same Wi-Fi):** find your computer's local IP address (`ipconfig` on Windows, `ifconfig` or `ip a` on Mac/Linux), e.g. `192.168.1.5`, then open `http://192.168.1.5:3000` on the other device.

Once both people have logged in, each appears in the other's **people row** and under **New chat** (✏️).

### 7. Try everything
| Feature | Where |
|---|---|
| Photo / video | 🖼️ button in the chat composer |
| Voice note | 🎤 button: record, then tap **Send** |
| Video note | ◎ button: records a round selfie video |
| Games | 🎮 button: Tic-tac-toe, Would you rather, Truth, Dare, Dice |
| Reactions, Reply, Copy, Edit, Unsend | hover a message → smiley button (always visible on phones), or double-click for ❤️ |
| Group chat | ✏️ **New chat** → **New group** |
| Group members, mute, leave | tap the chat name or the ⓘ button |
| Notifications | **You** tab → Notifications |
| Voice / video call | open a 1-to-1 chat → 📞 or 🎥 in the top bar (the other person must be online) |
| Search messages | type 2+ letters in **Search chats**; results appear under **Messages** |
| Story viewers | open your own story → **Seen by …** at the bottom |
| Install as an app | **You** tab → **Install app** (Chrome/Edge), or Share → Add to Home Screen (iPhone) |
| Post / Story | **Moments** tab → **+ New** or **Your story** |
| Vibe check, Memory Match, Reflex Test | **Play** tab |
| Themes, avatar, bio, log out | **You** tab |

---

## 🎙️ Important: microphone & camera
Browsers only allow the mic and camera on **https** or on **localhost**.
- On `http://localhost:3000` recording works.
- On another device using `http://192.168.x.x:3000`, the browser blocks recording, so Lumi opens a file picker instead (on a phone this can open the camera or recorder). To record live from other devices, put the app on HTTPS. The quickest way is a tunnel:
  ```bash
  npx localtunnel --port 3000
  # or, with ngrok installed:  ngrok http 3000
  ```
  Then share the `https://…` link it prints.

---

## 📞 About calls
Calls are peer-to-peer (WebRTC); the server only helps the two browsers find each other.
- They need **https** or **localhost**, the same as the mic and camera.
- They work on the same Wi-Fi and on most home and mobile networks. Some strict office or college networks block direct connections; for those you'd add a TURN relay server (for example the free tier of Metered or Twilio) to `ICE` in `public/index.html`.

## ☁️ Putting it online (optional)
Any Node host works (Render, Railway, Fly.io, a VPS):
1. Push the folder to GitHub (`node_modules`, `data` and `uploads` are already in `.gitignore`).
2. Create a **Web Service**: build command `npm install`, start command `npm start`.
3. The host sets `PORT` automatically, and the server reads it.
4. Attach a **persistent disk** (for example at `/var/data`) and add the environment variable `DATA_DIR=/var/data`. The server then keeps `data/` and `uploads/` on the disk. Without one, chats and media are wiped on every redeploy.
5. Health check path: `/healthz`.

---

## 🔐 How privacy works
- Passwords are hashed with **scrypt** and a unique salt; they are never stored in plain text.
- Every database read and write is checked in `src/rules.js`:
  - only the two people in a DM can read or write it;
  - you can only send messages, posts, comments and stories as yourself;
  - on someone else's post you can only toggle **your own** like;
  - only you can edit your profile.
- Uploaded media gets a random 32-character file name. Anyone who has the exact link can open the file, so links are private in practice but not locked.

- Log-in and sign-up are limited to 20 tries per 15 minutes per visitor, uploads to 60 per 10 minutes, and database changes to 60 per 10 seconds per connection.

### Before real-world use, consider adding
- HTTPS (hosts like Render add it for you)
- a real database (MongoDB or PostgreSQL) instead of the JSON files, if you expect many users
- media storage on S3 or Cloudinary, plus image/video size checks
- message deletion and blocking/reporting

---

## 🛠️ Customising
- **Colours / themes**: the `[data-theme=…]` blocks at the top of `public/index.html`
- **Games, prompts, moods, stickers**: the `WYR`, `TRUTHS`, `DARES`, `MOODS` and `STICKERS` arrays in `public/index.html`
- **Upload size limit**: `MAX_UPLOAD` in `server.js`
- **Port**: `PORT=4000 npm start`

If you open `public/index.html` directly as a file (without the server), it runs in **demo mode** with sample friends and nothing is saved, which is handy for tweaking the design.
