# What CloudWatch needs from FastFlare Data

CloudWatch is moving to **no server of its own**: the website on GitHub Pages, and everything else on the
FastFlare VM. FastFlare already handles **video files** (CDN) and **live streams** (Live CDN). The rest
(accounts, subscribers, thumbnails, comments, likes, views and so on) will go to **FastFlare Data** (`data.html`).

This file lists exactly what that data layer has to hold and do, so `data.html` can be checked against it
and the adapter in `public/js/backends/fastflare-data.js` can be written straight away.

## 1. Records

| Record | Fields | Written by |
|---|---|---|
| **user** | id, handle (unique, case-insensitive), display name, bio, avatar file, banner file, created | the user |
| **session** | a login proof for one browser (token or similar) | sign-in |
| **video** | id, owner, kind (`video` or `zap`), title, description, tags, category, visibility (`public`, `unlisted` or `private`), FastFlare bundle + file name, **FastFlare key**, thumbnail (bundle, name, key), duration, width, height, created | the owner |
| **reaction** | video, user, +1 or -1 (one per user per video) | any user |
| **subscription** | subscriber, channel (one per pair) | any user |
| **comment** | id, video, author, parent comment (for replies), text (≤2000), created | any user; deletable by the author **or the video's owner** |
| **comment like** | comment, user (one per pair) | any user |
| **view mark** | video, viewer (user or anonymous id), time: a view counts once per viewer per 6 h | anyone, including signed-out visitors |
| **history** | user, video, position, time (private to the user) | the user |
| **watch later** | user, video (private to the user) | the user |
| **playlist** + items | id, owner, title, visibility; video list | the owner |
| **stream** | id, owner, FastFlare live id, **FastFlare live key**, title, description, category, status, started, ended, peak viewers | the owner |
| **stream like** | stream, user | any user |
| **notification** | for user, type (`new_video`, `new_zap`, `live`, `comment`, `reply`, `subscriber`), from user, video/stream/comment, read | made by other people's actions |
| **live chat message** | stream, user, text (≤300), time; short-lived, not kept with the replay | any signed-in user |

Images (avatars, banners, thumbnails) are FastFlare CDN files like the videos; Data only stores their bundle, name and key.

## 2. Counters shown on the site

Subscribers per channel, views per video, likes and dislikes per video, comment count per video,
replies per comment, likes per comment, likes per stream, current viewers per live stream, and channel totals in Studio.
They must not be settable by anyone directly; they have to come from the records (or an atomic increment tied to them).

## 3. Reads (queries)

- Video by id, with the channel and the viewer's own reaction, subscription and watch-later state.
- Newest public videos, all or by category (home ranks the newest ~600 in the browser, so a "latest N" read is enough).
- Public videos of the last 14 days (Trending).
- Public Zaps, newest ~800 (the Zaps feed shuffles them by score).
- Public videos from the channels a user subscribes to, newest first, paged.
- A channel's videos or Zaps, newest, oldest or most viewed, paged.
- Comments of a video: top-level, by likes or newest, paged; replies of one comment.
- A user's history, liked videos, watch later, playlists, and notifications (newest 50, unread count).
- Live streams now; a channel's streams from the last 30 days (replays).
- **Search** by words in title, description, tags and channel name. A prefix or full-text match is ideal; a plain "contains" match would do to start.

## 4. Rules (who can do what)

1. Only the owner can edit or delete their videos, playlists, streams and profile.
2. Private videos, playlists, history, watch later and notifications are visible only to their owner.
3. One reaction per user per video, one subscription per pair, one like per comment per user, and no subscribing to yourself.
4. Rate limits: sign-ups, sign-ins, comments, chat and uploads (CloudWatch's server used 5 sign-ups/h, 20 sign-ins/15 min, 30 comments/10 min and 20 chat messages/30 s).
5. Passwords are stored only as an Argon2id hash with a random salt. Free accounts need no email.

## 5. The video keys (needs a decision)

With no CloudWatch server, there's no secret place to keep the FastFlare keys sealed. To play a
video, the viewer's browser itself has to send `X-FF-Key` to FastFlare. So either:

- **(a) Data hands the key to anyone allowed to watch** (everyone for public and unlisted videos, the owner
  for private ones), the same as sharing link + key on FastFlare's Live CDN page. Simple, and it works today.
- **(b) FastFlare plays CloudWatch videos without a key in the browser**: Data checks who is asking and
  FastFlare adds the key itself. Stronger, but FastFlare has to support it.

Until then, keys are stored with the video record and given only to people allowed to watch it, which is option (a).

## 6. Live streams without a CloudWatch server

- The broadcaster's browser calls `POST /cdn/live/start` itself, keeps the publish token, and records the stream (id + key) in Data.
- Viewers fetch pieces straight from FastFlare (`GET /cdn/live/ID/N` with `X-FF-Key`). The player for this is ready (`source: 'fastflare'` in `live-player.js`).
- Still needed from Data: live chat and viewer counts. These need either a live update channel (WebSocket or Server-Sent Events) or polling every 2 to 3 s.
- "Stream ended": the broadcaster marks it in Data, and FastFlare's `ended: true` is the backstop.

## 7. Questions for data.html

1. How do accounts and sign-in work? Does Data have its own, or do we store user records ourselves?
2. How are writes authorised per user, so nobody can edit someone else's video or comment?
3. Which queries are supported: filtering, sorting, paging, counting, text search?
4. Are there atomic counters or unique constraints?
5. Is there a live update channel for chat and viewer counts?
6. Size and rate limits per record, per user and per day.

## 8. FastFlare Data as published (data.html), checked against this list

What it offers: a **store** with a **secret key** (full control, must stay on a server) and a **public
key** (safe in a web page). Values (`kv`, ≤1 MB, the secret key writes them), lists (newest first, ≤16 KB items),
counters and sets. Each store holds 50 MB at most, and public writes are limited to 120 a minute per network.

What a web page can do with only the **public key**:

| Need | Public key can? |
|---|---|
| Read anything (profiles, videos, comments, counts) | ✅ |
| Add a comment, chat message or any list item | ✅ but the author name is whatever the page sends: **anyone can post as anyone** |
| Like, subscribe (sets: one per member) | ✅ but the member id is whatever the page sends: **anyone can subscribe or unsubscribe anyone**, or add 1,000 fake members |
| Count a view | ✅ but only by ±1, with no once-per-viewer rule: **views and likes can be inflated or lowered** by repeating the call |
| Create or edit a profile or a video record (`kv`) | ❌ secret key only |
| Delete your own comment or video | ❌ secret key only (moderation) |
| List your subscriptions or a channel's subscribers | ❌ (`?list=1` is secret key only) |
| Sign-in / accounts | ❌ not part of Data |

So a CloudWatch made of GitHub Pages plus the public key alone would have **no real accounts**:
nothing can stop one person from posting, liking or subscribing as another, and nobody could edit or delete what they posted.

### What would make it work with no CloudWatch server: additions to FastFlare Data

1. **Accounts in the store**: `POST /data/ID/auth/signup {handle, password}` and `/auth/login` return a **user
   token** (Argon2id passwords, unique case-insensitive handles, no email).
2. **Writes with a user token carry the user's id, stamped by the server:** list items get `"by": "<uid>"`, which the
   page can't fake. Set writes can only add or remove the caller's own id. `kv` writes are allowed only under that user's
   own names (e.g. `u/<uid>/…`, or a name the user created first: "first writer owns it").
3. **Delete your own** list items and values with your user token.
4. **Count once**: `POST /count/NAME {"by":1,"once":"6h"}` counts at most once per user (or network) per period,
   for views. Likes and subscribers can stay as sets, once item 2 is in place.
5. **Read values in bulk**: `GET /kv?prefix=videos/&values=1&limit=50`, so a feed is one request instead of 50.
6. **Wait for new list items**: `GET /list/NAME?after=ITEM&wait=25` (long-poll) for live chat.
7. **More room**: 50 MB per store fits about 2,000 to 5,000 videos' details, comments included. Thumbnails, avatars and
   banners would stay on the CDN, which handles them already.

### Or: a small CloudWatch server that holds the secret key

The website stays on GitHub Pages. A small CloudWatch API, running on the FastFlare VM itself, keeps the secret key,
checks sign-in and ownership, and stores **everything in FastFlare Data** instead of its own database. This works
with FastFlare Data exactly as it is today.

## 9. Layout in FastFlare Data (with accounts, as now published)

Values (`kv`) can only be written with the secret key, so everything users create goes in **lists**. The
server stamps each item with its author (`by`), and the app only trusts an item whose `by` matches the
expected owner. Everything is under `cw/`, so the store can hold other things too.

| What | Where | Notes |
|---|---|---|
| Account | FastFlare Data user (`/users/signup`, `/users/signin`) | handle = username; the token is kept in this browser |
| Handle → user | list `cw/handles/<handle>` | the owner posts one item at sign-up |
| Profile | list `cw/u/<uid>/profile` | newest item by the owner wins: name, bio, avatar, banner |
| A channel's videos | list `cw/u/<uid>/videos` | the video record; video id = `<uid>.<item id>` |
| Public feed | lists `cw/index/videos`, `cw/index/zaps` | card copies of public uploads |
| Edits | list `cw/v/<vid>/edits` | newest item by the owner wins; `{deleted:true}` removes the video |
| Views | counter `cw/v/<vid>/views` | `once: true`: each user (or anonymous viewer id) counts once |
| Likes / dislikes | sets `cw/v/<vid>/likes`, `cw/v/<vid>/dislikes` | a signed-in user can only add or remove themselves |
| Comments | list `cw/v/<vid>/comments`, replies `cw/c/<vid>/<cid>/replies` | authors can delete their own; counters `…/ncomments`, `…/nreplies` |
| Comment likes | set `cw/c/<vid>/<cid>/likes` | |
| Subscribers | set `cw/ch/<uid>/subs` | count, plus "am I subscribed" |
| My subscriptions, liked, watch later | lists `cw/u/<uid>/subs`, `…/liked`, `…/later` | newest on/off item per thing wins |
| Playlists | list `cw/u/<uid>/playlists`, items `cw/pl/<id>/items` | |
| Notifications | list `cw/u/<uid>/notifs` | comments and replies (posted by the commenter), plus new uploads and streams from subscriptions, worked out when read |
| Live streams | list `cw/index/streams`; end marker `cw/s/<sid>/status` | FastFlare Live CDN's own `ended` flag decides live or replay |
| Live chat, likes, viewers | list `cw/s/<sid>/chat` (long-poll), sets `cw/s/<sid>/likes`, `cw/s/<sid>/viewers` | |
| Watch history | this browser only (localStorage) | lists are readable by anyone with the public key |

Limits that follow from FastFlare Data, which the app explains to users:

- **Private and unlisted** only hide a video from feeds and search. Anyone using the public key can still
  read the record, including the FastFlare key: everything in a store is readable with the public key.
- Account password changes and account deletion aren't in the published API (`DELETE /users/USER` needs the secret key).
- Store owner, once: turn on `POST /data/ID/settings {"usersOnly":true}` with the secret key, so only signed-in users can post, count or join sets.
