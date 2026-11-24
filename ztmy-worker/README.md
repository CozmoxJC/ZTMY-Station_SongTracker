# ZTMY TV helper Worker

A Cloudflare Worker (with a D1 database) that runs next to the static site:

- Every minute it reads the radio's live chat via the YouTube Data API and keeps **only messages from the channel account (ACAね)**. Each one is translated (Gemini), stored for at most **30 days** (YouTube API policy), and sent as a Discord DM. Other viewers' messages are never stored.
- Discord slash commands, answered in each user's Discord language, with times shown in each reader's own time zone:
  - **/now**: what the radio is playing now and what comes next
  - **/next song:** when a song plays next (song names autocomplete while typing)
  - **/list page:** the track list, starting from the current video
  - **/recent**: the latest owner messages with a translation
  The schedule is calculated from the site's public `data.json` with the same maths as the site (`src/radio.js`).
- `POST /api/sync`: the site reports, anonymously, how much a visitor had to shift the schedule (seconds, video number, a random browser id; the Worker adds a one-way network code that changes daily, and never stores the IP). If 3+ visitors needed about the same shift of 2+ minutes within 6 hours, a DM says the radio may have changed.
- `GET /api/owner-messages`: owner messages from the last 30 days, for the site (CORS limited to the site's origin).

Setup and deployment: see the steps in the project notes. Secrets are set with `npx wrangler secret put` and are never committed.
