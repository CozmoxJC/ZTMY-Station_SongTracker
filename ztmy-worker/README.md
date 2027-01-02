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
  - **/servers list | approve id: | revoke id:** (bot owner only, v73): the servers that asked, their status and channel count, then every other server the bot is in (asked from Discord each time, up to 200; not stored); revoking stops all of a server's subscriptions.
  - **/webhook add | list | remove** (bot owner only): the same for a server that does not want the bot, through a webhook URL its admins create. The URL is kept only in the database and is never shown in full; a webhook deleted on their side is removed automatically.
  - **/remind add song: minutes: repeat:**, **/remind list**, **/remind remove id:**: a DM before a song plays (5 minutes by default, 1–120 with `minutes`), once or every time (at most 10 per person). Reminders are stored in D1 until they are sent or removed.
  Owner-message broadcasts use the v73 `outbox` in batches of 20. In v74 a single Cloudflare Queue wakes both the outbox and song reminders. The public guide, invite link and privacy notes are on the site at `bot.html`.
  The schedule is calculated from the site's public `data.json` with the same maths as the site (`src/radio.js`).
- `GET /api/owner-messages` and the other read-only endpoints below: public JSON.
- `POST /observer/beat | change | bye | now | live | checks`: for the maintainer's own observer page only (it must send the `OBSERVER_TOKEN` secret). A reported change of the radio's content becomes a Discord DM; if the heartbeat stops for 2 hours, the maintainer gets a DM.
  A list in `live` or `plan` comes with `base`, which names the `data.json` its video numbers are from; a list for another one is refused. So does what is heard (`now`): with another one, or none, its number is not used.
- `POST /observer/listener`: for the maintainer's listener, a program that hears a minute of the radio every half hour (same secret). When the radio is out of step with the list, the site shows only what is on, or, once a known video is on, a provisional timetable (`provisional` in `/api/live`): the times moved on, with the new video in its place when that is certain. It is never written to `data.json`, and is hidden at the next mismatch, once per loop. After the listener has heard a whole loop, the new list is used at once; it goes into `data.json` only after the same change was heard again in the next loop, and is taken back if it was not. A pause that came from the observer page (`POST /observer/live`) ends as well when a whole loop of the listener shows that the list is unchanged, and the page's old change does not begin it again; a pause by hand (`/radio pause`) stays. A change on top of a list that was heard only once itself does not count alone: every place that differs from `data.json` is heard again. The list in `/api/live` then has `sure: 1`; the program that writes `data.json` needs that mark, and a `base` that fits its own `data.json` (the list was made for those numbers). While an undo waits for `data.json`, no report can replace it; an undo pressed while the list is being uploaded is made up for as soon as `data.json` shows that list. Every step is a DM to the maintainer with an Undo button. An undone list is not applied again by itself. If the listener is silent for 2 hours, or recognises nothing for 3, the maintainer gets a DM.

Setup and deployment: see the steps in the project notes. Secrets are set with `npx wrangler secret put` and are never committed.

## Song reminders and broadcast delivery in v74

Before deploying to an existing installation, check the D1 table with `PRAGMA table_info(reminders)`. Apply `migrate-007.sql` once if `lease_until` is absent. A fresh database uses `schema.sql` directly. Provision the Cloudflare Queue `ztmy-reminder-wakeups` in the same account and verify the producer binding `REMINDER_QUEUE` and consumer in `wrangler.toml`. The Worker needs both the new column and the queue. A missing queue prevents dispatch. Earlier code ignores the new column and cannot honor active leases, so avoid running both delivery paths at once.

Keep `max_batch_size = 1` so each wakeup has its own Worker invocation budget. The message body is the number `1` for reminders or `2` for the outbox. Recipient details stay in D1.

### Song reminders

Each minute, Cron reads the earliest 600 eligible reminder times through the next 60 seconds. Already due reminders share immediate wakeups. Future reminders share a delayed wakeup when their remaining waits round up to the same whole second. Each wakeup covers up to six reminders. Cron recalculates the delays before sending each batch of up to 100 [queue messages](https://developers.cloudflare.com/queues/configuration/javascript-apis/).

Scheduling a wakeup leaves the row available for cancellation. When the consumer runs, it atomically claims up to six due rows for 45 seconds and handles three at a time. A timer that overlaps the next Cron can find its work already claimed. Overflow stays in D1 for the next scan. Queue latency, rate limits, a reminder created after the scan or a late Cron can still put a reminder past the start of the song. Missed reminders keep the next available play, including one-time reminders.

If a wakeup claims no rows, the consumer checks the next three seconds for an unleased reminder. If it claims one to five rows, it checks for a future deadline within 999 ms of the latest claimed deadline. A match triggers a retry after the remaining wait rounded up to whole seconds. Future rows remain unclaimed until due.

A new reminder or an expired lease can displace one of six intended recipients. After a full claim, the consumer checks for unleased work already due or due within 999 ms of the latest claimed deadline. An atomic update of `state.reminderCatchup` limits these extra one-second retries to one per second across consumers. Another wakeup may finish the work first.

The consumer checks for a pause or cancellation again before posting. Temporary errors keep the due time. Short retries use delayed wakeups and longer waits rely on cron. Discord errors 403, 404 and 50007 remove the reminder. The same reminder and play reuse a [Discord nonce](https://docs.discord.com/developers/resources/message#create-message) on retries. Discord checks recently sent messages for duplicates. A remote post and a D1 write cannot be committed atomically, so duplicate delivery remains possible after a prolonged interruption.

### Owner-message broadcasts

Each new owner message snapshots all subscribed channels and webhooks into D1 in one statement. If any rows were added, the producer immediately sends one wakeup. Once per minute, Cron also sends one wakeup if any queued posts have a matching owner message. This covers overflow and failed wakeups. Each consumer takes up to 20 posts, oldest first. Backlogs can delay later messages.

One consumer at a time holds a 45-second lease in `state` for the whole drain. Cron skips the outbox while the lease is active. Only the matching lease token can release it. Unsent rows remain in D1 during the drain. After an attempt, a batch removes that row, records any result and looks up the next subscription. A crash after Discord accepts a post but before D1 commits can cause a duplicate. As before, a failed Discord request can lose that post.

For a post sent without a translation, the completion batch saves a message ID only if the translation is still pending. If the translation arrived during delivery, the consumer edits the post directly. An empty translation object is final.

Allow 25 seconds per drain. Stop starting new lookups when fewer than 10 seconds remain. Each POST gets at most 10 seconds within the remaining budget. D1 operations and final writes can finish after the deadline. On a budget stop or five immediate translation edits, release the lease and retry the same wakeup with zero delay up to three times. Cron covers remaining work and normal overflow beyond 20 rows.

For [Queue usage](https://developers.cloudflare.com/queues/platform/pricing/), add three operations per new wakeup and one per retry. Include reminder wakeups, broadcasts with recipients and minute scans that find pending broadcasts. A scan can overlap a new wakeup, even if one consumer ends up finding no work.

A successful 20-post drain uses 24 D1 calls (two lease operations, one read, 20 batches and a final flush). With all translations ready this executes 43 SQL statements, compared with 83 when all translations are pending. Each batch counts once toward the [D1 per-invocation limit](https://developers.cloudflare.com/d1/platform/limits/). [Daily row usage](https://developers.cloudflare.com/d1/platform/pricing/) also includes index writes. The separate Cron budget still depends on chat volume, translations and other scheduled jobs.

### Local verification

From `ztmy-worker/` with Node 24 and the locked development dependencies installed, run the offline tests below. The integration test starts a temporary loopback-only Miniflare instance with local D1 and Queues. It intercepts every outbound request.

```sh
node --test test/schedule.test.cjs test/reliability.test.cjs test/live-state.test.cjs test/outbox.test.cjs
node --test test/queue.integration.cjs
```

## Public API

Base URL: `https://ztmy-radio-worker.cozmoxjcapi.workers.dev`

Read-only JSON, free to use from any site or program (CORS `*`). Times are UTC in ISO 8601; convert them to your own time zone. The schedule is calculated from the site's `data.json` (same maths as the site and the bot), so it is not live data. Times are shifted by a typical live delay of 15 s (`assumed_delay_s` in `/api/now`) so they match what a typical player shows; your own player may be a few seconds earlier or later.

| Endpoint | Returns |
|---|---|
| `GET /api` | this list |
| (while the radio's list is changing) | `/api/now`, `/api/next` and `/api/list` answer `{ paused: true, mode, since, note }` instead of times; `/api/live` has the details |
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
