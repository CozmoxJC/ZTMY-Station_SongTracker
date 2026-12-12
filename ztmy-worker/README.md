# ZTMY TV helper Worker

A Cloudflare Worker (with a D1 database) that runs next to the static site:

- It reads the radio's live chat via the YouTube Data API and keeps **only messages from the channel account (ACAね)**. Every minute it opens a streaming connection (`liveChatMessages.streamList`) for about 50 seconds, so a message reaches the DM within seconds; this uses the same quota as polling once a minute. If streaming fails it polls instead, and if streaming looks broken (unreadable replies, or silent while a check poll finds messages) it is switched off for 6 hours. Set the variable `CHAT_STREAM = "off"` to poll only. The DM is sent first with the original; the translation is added to it a few seconds later. Each message is translated (DeepL first, then Gemini or Workers AI if that fails), stored for at most **30 days** (YouTube API policy), and sent as a Discord DM, with the translation behind a spoiler so the Japanese shows first. Other viewers' messages are never stored.
- Discord slash commands, answered in each user's Discord language, with times shown in each reader's own time zone:
  - **/now**: what the radio is playing now and what comes next (segments such as intros and MC are named in the user's language; song names stay as they are)
  - **/next song:** when a song plays next (song names autocomplete while typing)
  - **/list page:** the track list, starting from the current video
  - **/recent keyword: lang:**: the latest owner messages, oldest first, with a translation; `keyword` searches the original and the translations
  - **/follow lang:** and **/unfollow** (anyone): each owner message as a DM, translated into the chosen language (default: the person's Discord language). Running /follow again changes the language. Discord only lets the bot DM people who share a server with it.
  - **/subscribe lang:** and **/unsubscribe** (server members with the Manage Channels permission only): post each owner message in this channel too, translated into the chosen language. (v73) A server's first /subscribe is a request: the bot owner gets a DM with Approve / Reject buttons, and the channel is told the result; after approval the server's admins add or remove channels themselves (at most 3 per server). The bot owner's own servers are approved at once; servers subscribed before v73 count as approved (migrate-006.sql). The bot checks that it can post there before saving; if a channel is deleted or the bot loses access, that subscription is removed automatically.
  - **/servers list | approve id: | revoke id:** (bot owner only, v73): the servers that asked, their status and channel count; revoking stops all of a server's subscriptions.
  - **/webhook add | list | remove** (bot owner only): the same for a server that does not want the bot, through a webhook URL its admins create. The URL is kept only in the database and is never shown in full; a webhook deleted on their side is removed automatically.
  - **/remind add song: minutes: repeat:**, **/remind list**, **/remind remove id:**: a DM before a song plays (5 minutes by default, 1–120 with `minutes`), once or every time (at most 10 per person). Reminders are stored in D1 until they are sent or removed.
  (v73) Posts to channels and DMs go out at most 20 at once; the rest wait in the `outbox` table and 20 more are sent each minute, so a run stays under the free plan's request limit. The public guide, invite link and privacy notes are on the site at `bot.html`.
  The schedule is calculated from the site's public `data.json` with the same maths as the site (`src/radio.js`).
- `GET /api/owner-messages` and the other read-only endpoints below: public JSON.
- `POST /observer/beat | change | bye | now | live | checks`: for the maintainer's own observer page only (it must send the `OBSERVER_TOKEN` secret). A reported change of the radio's content becomes a Discord DM; if the heartbeat stops for 2 hours, the maintainer gets a DM.

Setup and deployment: see the steps in the project notes. Secrets are set with `npx wrangler secret put` and are never committed.

## Public API

Base URL: `https://ztmy-radio-worker.cozmoxjcapi.workers.dev`

Read-only JSON, free to use from any site or program (CORS `*`). Times are UTC in ISO 8601; convert them to your own time zone. The schedule is calculated from the site's `data.json` (same maths as the site and the bot), so it is not live data. Times are shifted by a typical live delay of 15 s (`assumed_delay_s` in `/api/now`) so they match what a typical player shows; your own player may be a few seconds earlier or later.

| Endpoint | Returns |
|---|---|
| `GET /api` | this list |
| `GET /api/now` | current video and song, seconds played, and what comes next with its start time; `is_song: false` marks intros, MC and interludes; `part: "band"` marks a song's band introduction |
| `GET /api/next?song=NAME&count=3` | the next `count` (1–10) times a song plays; `NAME` can be part of the title. 404 if nothing matches |
| `GET /api/songs?q=TEXT` | song names matching `TEXT`, for autocomplete |
| `GET /api/list` | every video in loop order, starting from the one playing now, with its next start time |
| `GET /api/checks` | for the site's edit mode: points in long videos the observer asks the maintainer to check (a track start that may be missing or wrong), each with `next_at`; the Worker also sends a Discord DM 5 minutes before each one plays |
| `GET /api/viewers` | the stream's concurrent viewer count as YouTube reports it: `{ viewers, at, paused, every_min }`; read every minute (every 2 minutes once the Worker has spent 8,000 units that quota day), paused for the rest of a quota day once it has spent 9,000 units (the rest is left for the chat). A DM goes out when it first reaches 20,000, 30,000, … (each step at most once a day) |
| `GET /api/owner-messages` | messages from the ZTMY TV channel account (ACAね) in the live chat, last 30 days, with translations |

Example: `GET /api/now`

```json
{
  "now": "2026-11-24T16:53:51.924Z",
  "video": { "id": 37, "title": "『正義』(from …)", "radio_only": false, "duration": 300,
             "position": 37, "of": 71, "started_at": "2026-11-24T16:50:08.000Z", "elapsed": 224 },
  "song": { "index": 1, "name": "正義", "started_at": "2026-11-24T16:50:08.000Z" },
  "next": { "type": "video", "video": { "id": 38, "title": "『あかねさす頃』MV …" }, "starts_at": "2026-11-24T16:55:08.000Z" },
  "loop": { "length": 42238, "position": 23564 }
}
```

In `/api/next`, `exact: false` means the song's start inside a longer video is unknown, so the time given is when that video starts. Responses are cached for 15–60 seconds.
