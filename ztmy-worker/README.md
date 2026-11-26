# ZTMY TV helper Worker

A Cloudflare Worker (with a D1 database) that runs next to the static site:

- Every minute it reads the radio's live chat via the YouTube Data API and keeps **only messages from the channel account (ACAね)**. Each one is translated (Gemini), stored for at most **30 days** (YouTube API policy), and sent as a Discord DM. Other viewers' messages are never stored.
- Discord slash commands, answered in each user's Discord language, with times shown in each reader's own time zone:
  - **/now**: what the radio is playing now and what comes next
  - **/next song:** when a song plays next (song names autocomplete while typing)
  - **/list page:** the track list, starting from the current video
  - **/recent keyword: lang:**: the latest owner messages with a translation; `keyword` searches the original and the translations
  - **/subscribe lang:** and **/unsubscribe** (server members with the Manage Channels permission only): post each owner message in this channel too, translated into the chosen language. The bot checks that it can post there before saving; if a channel is deleted or the bot loses access, that subscription is removed automatically.
  - **/webhook add | list | remove** (bot owner only): the same for a server that does not want the bot, through a webhook URL its admins create. The URL is kept only in the database and is never shown in full; a webhook deleted on their side is removed automatically.
  The schedule is calculated from the site's public `data.json` with the same maths as the site (`src/radio.js`).
- `POST /api/sync`: the site reports, anonymously, how much a visitor had to shift the schedule (seconds, video number, a random browser id; the Worker adds a one-way network code that changes daily, and never stores the IP). If 3+ visitors needed about the same shift of 2+ minutes within 6 hours, a DM says the radio may have changed.
- `GET /api/owner-messages` and the other read-only endpoints below: public JSON.

Setup and deployment: see the steps in the project notes. Secrets are set with `npx wrangler secret put` and are never committed.

## Public API

Base URL: `https://ztmy-radio-worker.cozmoxjcapi.workers.dev`

Read-only JSON, free to use from any site or program (CORS `*`). Times are UTC in ISO 8601; convert them to your own time zone. The schedule is calculated from the site's `data.json` (same maths as the site and the bot), so it is not live data, and the live stream itself is delayed by seconds to about a minute.

| Endpoint | Returns |
|---|---|
| `GET /api` | this list |
| `GET /api/now` | current video and song, seconds played, and what comes next with its start time; `is_song: false` marks intros, MC and interludes |
| `GET /api/next?song=NAME&count=3` | the next `count` (1–10) times a song plays; `NAME` can be part of the title. 404 if nothing matches |
| `GET /api/songs?q=TEXT` | song names matching `TEXT`, for autocomplete |
| `GET /api/list` | every video in loop order, starting from the one playing now, with its next start time |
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
