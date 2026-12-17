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
