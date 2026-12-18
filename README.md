# CloudWatch

A free video platform: long videos, **Zaps** (short vertical videos), and **live streaming**, with every
file stored encrypted on **FastFlare CDN**. Accounts are free and need no email.

## Features

- **Videos**: upload (straight from the browser to FastFlare, with progress and speed), automatic
  thumbnails (pick one of three frames or upload your own), title, description with clickable links,
  `#hashtags` and `1:23` timestamps, tags, category, and visibility (public, unlisted, private).
- **Watch page**: resumes where you left off, autoplay of the next video, theater mode, keyboard
  shortcuts (`k`/space, `j`/`l`, arrow keys, `m`, `f`, `t`, `0`-`9`), likes and dislikes, share with a start
  time, Watch later, save to a playlist, and related videos.
- **Zaps**: a full-screen, snap-scrolling feed of vertical videos up to 3 minutes. Swipe or press ↑/↓,
  tap to pause, and use a comments side panel. Short vertical uploads are detected as Zaps
  automatically.
- **Live**: go live from your camera or your screen. Screen shares can mix in your microphone, and
  you can pick the camera, microphone and quality. Includes live chat, a live viewer count, likes,
  a seek bar to rewind to the start while live, a LIVE button to come back, notifications to subscribers,
  **replays for 30 days** after a stream ends (channel "Live" tab), and peak viewers in Studio.
- **Channels**: banner, picture, description, and tabs for Videos, Zaps, Playlists and About, sorted
  by latest, popular or oldest.
- **Counts**: views (one per viewer every 6 hours, counted after 10 s of watching or 3 s for a Zap), likes and
  dislikes, comment likes, replies and subscribers. Views and likes are totalled per channel in Studio.
- **Home** (ranked feed and category chips), **Trending**, **Subscriptions**, **Search** (full text, by
  type, sort by relevance, date or views), **History**, **Liked videos**, **Watch later**, **Playlists**, and
  **Notifications** (new uploads, go-lives, comments, replies, subscribers).
- **Studio**: totals, plus editing and deleting of your videos and Zaps, and a history of your streams.
- **Settings**: name, bio, picture and banner (also stored on FastFlare), password change, and account deletion.

## Run it

Needs Node.js 22.5 or newer, for the built-in `node:sqlite`.

```bash
npm install
npm start            # http://localhost:3000
```

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `FASTFLARE_API` | `https://129-225-87-247.sslip.io` | The FastFlare server (the one the public Live CDN page uses) |
| `FASTFLARE_TOKEN` | (empty) | Optional FastFlare owner token, for server-side uploads |
| `CW_MASTER_SECRET` | auto-generated in `data/master.key` | The secret that seals every FastFlare key. **Back it up**: without it, no stored video can be played again. |
| `CW_DATA_DIR` | `./data` | Holds the SQLite database and `master.key` |
| `CW_ALLOWED_ORIGINS` | `https://arthwarrior3201.github.io` | Sites whose pages may call this API (comma separated) |
| `TRUST_PROXY` | (unset) | Set to `1` behind a reverse proxy, so rate limits and view counting see real client IPs |

Browsers only allow the camera and screen capture on **HTTPS** (or `localhost`), so put CloudWatch
behind HTTPS (for example Caddy or nginx) before going live from other machines.

## How storage and keys work

1. **Upload.** The browser sends the file straight to FastFlare (`PUT /cdn/upload?video=1&done=1`).
   FastFlare encrypts it (AES-256-GCM) and returns a bundle id and a **decryption key** (`ffk_…`).
   Sending it from the browser means the upload counts against the uploader's own FastFlare quota,
   not the CloudWatch server's.
2. **Register.** The browser passes the bundle id and key to CloudWatch. CloudWatch checks the key with
   FastFlare (`GET /cdn/ID?list=1`), then stores it **sealed**:
   `wrappingKey = Argon2id(CW_MASTER_SECRET, random 16-byte salt)` (19 MiB, 3 passes), and the key is
   encrypted with AES-256-GCM under it. Every key has its own random salt. The sealed record is public
   (`GET /api/videos/:id/key`, and the key button on the watch page).

   A key can't be hashed with bcrypt or Argon2 alone, because a hash can't be reversed into the key that
   plays the video. Argon2id is used to derive the wrapping key instead. Passwords are hashed one-way
   with Argon2id.
3. **Play.** When someone presses play, CloudWatch opens the key on the server and streams the file from
   FastFlare (`GET /cdn/ID/NAME` with `X-FF-Key` and `Range`), so seeking works and the key never reaches the browser.
4. **Delete.** Deleting a video or an account drops its sealed key, so the encrypted copy on FastFlare
   can never be opened again.

## How live works

- CloudWatch starts the stream on FastFlare (`POST /cdn/live/start`) and keeps the stream key and
  publish token sealed. The broadcaster's browser records one-second pieces (MediaRecorder, H.264 MP4
  where supported, otherwise WebM) and sends them in order straight to FastFlare.
- Viewers get the pieces from CloudWatch, which fetches each piece from FastFlare **once**, keeps it in
  memory for about 100 s (256 MB at most), and serves it to every viewer. Playback uses Media Source
  Extensions: it joins at the live edge, and seeking reloads from the piece at that time (FastFlare
  reports when each piece arrived).
- FastFlare keeps every piece, so the stream is rewindable while live and stays watchable as a replay at
  the same `/live/ID` link for 30 days after it ends. Live chat is not kept.
- If the broadcaster closes the page or stops sending its 10-second heartbeat, the stream ends after 30 s.
  Restarting CloudWatch doesn't end streams.

### Limits to know

- Live streams can be rewound while live and are kept as replays for 30 days, then deleted by FastFlare.
- Best in Chrome, Edge and Firefox. iPhone viewers can watch stored videos. For live streams on iPhone, it depends on the video format the broadcaster's browser records in.
- Live video goes through the FastFlare VM, so its upload speed limits how many people can watch at once.

## Running with no server: GitHub Pages + FastFlare

CloudWatch can run with **no server of its own**: the website on GitHub Pages; videos on FastFlare CDN;
live streams on FastFlare Live CDN; and accounts, subscribers, comments, likes, views, playlists and
live chat on **FastFlare Data**. All of it is tested end to end.

1. Open <https://arthwarrior3201.github.io/FastFlare/data.html> and press **Create Store**. Save the keys file.
   The **secret key** stays with you; never put it in the site.
2. In `public/config.js`, set:

   ```js
   BACKEND: 'fastflare-data',
   DATA_STORE: 'your store ID',
   DATA_PUBLIC_KEY: 'ffp_… (the public key)',
   ```

3. Push. The Pages workflow publishes the site.

Optional, with the secret key: `POST /data/ID/settings {"usersOnly":true}` lets only signed-in users post,
count or join sets. Views from signed-out visitors then stop counting.

How it works and what it can't do: see `docs/DATA-CONTRACT.md` §9. In short:
- Each user's posts are stamped with their account by FastFlare Data, and only the owner's items count as profiles, videos and edits.
- Views count once per account, or once per browser for signed-out visitors.
- Private and unlisted videos are only hidden from feeds; they aren't secret.
- Watch history stays in the browser.
- Password changes and account deletion aren't available yet.

With `BACKEND: 'server'` (the default) the site uses the CloudWatch API in `server/` instead.

## Deploying (GitHub Pages + an API server)

CloudWatch is split the same way as TurboShot:

- **The website** (`public/`) is plain files and goes on **GitHub Pages**. The workflow in
  `.github/workflows/pages.yml` publishes it on every push. Turn it on once: repository
  **Settings > Pages > Source: GitHub Actions**. It will be at `https://arthwarrior3201.github.io/CloudWatch/`.
- **The API** (`server/`) keeps the accounts, counts, comments and the sealed FastFlare keys, so it
  needs a machine that runs Node 22 (TurboShot uses Vercel for this part; CloudWatch doesn't need it).
  Point the website at it in **`public/config.js`**:

  ```js
  window.CLOUDWATCH = Object.freeze({ API_BASE: 'https://your-api-address' });
  ```

  The API only accepts the Pages site (and localhost) by default. Add others with
  `CW_ALLOWED_ORIGINS=https://a.example,https://b.example`.

Run the API, for example on the FastFlare VM:

```bash
git clone https://github.com/ArthWarrior3201/CloudWatch /opt/cloudwatch && cd /opt/cloudwatch && npm install --omit=dev
PORT=3000 TRUST_PROXY=1 npm start        # or run it as a systemd service
```

and give it HTTPS (a Pages site can only call an `https://` API). With Caddy, which FastFlare already uses,
an sslip.io name needs no DNS setup:

```
cw.129-225-87-247.sslip.io {
    reverse_proxy localhost:3000
}
```

On first start the API creates `data/master.key`. Back up the whole `data/` folder (database and key) together.

Sign-in uses a token saved in the browser and sent as `Authorization: Bearer …` (no cookies, because
the pages and the API are on different sites). Private videos' media links carry a 12-hour signature.
Pages use `#/` routes (`…/CloudWatch/#/watch/ID`); `404.html` forwards `…/CloudWatch/watch/ID` there.

## Project layout

```
server/index.js      HTTP API, sessions, feeds, media proxy
server/live.js       Live streams: start/end, piece cache, chat and viewers (Server-Sent Events)
server/fastflare.js  FastFlare CDN client
server/crypto.js     Argon2id + AES-256-GCM key sealing, password hashing
server/db.js         SQLite schema
public/              The web app for GitHub Pages (no build step: plain ES modules); config.js holds API_BASE
```
