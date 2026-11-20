# ZTMY TV Radio Schedule

An unofficial, fan-made web tool for ZUTOMAYO's 24/7 YouTube radio "ZTMY TV" (Station).
It shows what is playing at any moment, lists every track in the loop, and tells you when a given song will play next.

> Not affiliated with ZUTOMAYO (ずっと真夜中でいいのに。), its related parties, or YouTube.

## What it does

- **Now playing / Up next**: the current video and track, plus what follows (adjustable count).
- **All tracks**: the full loop, with the current track highlighted.
- **Find a song**: search by song or video title and see when each version plays next.
- **Time zone and language**: pick any time zone; the UI is available in Traditional Chinese, English and Japanese (auto-selected by time zone). Song and video titles are never translated.
- Works on phones and desktops; no sign-in, no tracking.

## How it works

The radio plays a fixed list of videos on endless repeat. Given the length of each video and one known reference time, the position at any moment is a simple modulo calculation done in your browser.
This is a **calculated schedule, not live data**: playback latency, hand-recorded reference points and a few estimated durations can cause errors of a few seconds to a few minutes. Always treat YouTube itself as the source of truth.

Video IDs and durations come from the YouTube Data API and are refreshed automatically (GitHub Actions). Videos that only exist inside the radio (not public on the channel) have durations calibrated by hand and are marked "Radio only".

## Project layout

| File | Purpose |
|---|---|
| `index.html`, `style.css`, `app.js` | The static web app (no build step, no server) |
| `data.json` | Videos, tracks, durations, loop length and reference time |
| `fetch_durations.py` | Refreshes `data.json` from the YouTube Data API |
| `build_playlist.py` | One-off conversion of the original playlist sheet |
| `.github/workflows/refresh-data.yml` | Weekly automatic refresh with a sanity check |
| `CHANGELOG.md` | What changed in each version and why |

## Run locally

```
python -m http.server 8000
```

Then open http://localhost:8000. To refresh the data yourself, set a `YT_API_KEY` environment variable and run `python fetch_durations.py`.

## Notes

- The page asks public time servers for the current time to correct your device clock; fonts come from Google Fonts.
- If you spot a mismatch with the real radio, please open an issue and mention the video number and the time you observed.
