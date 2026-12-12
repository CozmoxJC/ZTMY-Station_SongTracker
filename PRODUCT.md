# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
- ZUTOMAYO fans listening to ZTMY TV, the band's 24/7 radio stream on YouTube. They come in four situations: a quick look on a phone at what is playing now; finding when a given song plays next, to tune in for it; reading ACAね's messages in the stream chat ("ACAね in chat"), in the original with a translation; and keeping the site open on a computer for hours beside a pinned player, following the track list as it plays.
- Visitors read Traditional Chinese, Simplified Chinese, English, Japanese or Korean, and live in different time zones.
- Some visitors see YouTube ads and some do not (Premium); either way they must be able to tell what is playing.
- The maintainer (CozmoxJC) also uses an edit mode on the site and a local observer page (observer5, run only on the maintainer's computer) to keep the schedule correct.

## Product Purpose
Tell fans what ZTMY TV is playing at any moment, the full track list of the radio loop, and when any song or version plays next, without opening YouTube. Success: the shown song matches what is actually playing, and a radio update is followed quickly without the maintainer watching live.

## Positioning
An unofficial, fan-made tool, not affiliated with ZUTOMAYO, its labels or YouTube. Its schedule is measured from the stream itself (acoustic fingerprints, recorded track starts), at the level of individual tracks inside long live videos, including radio-only videos that are not public on the channel.

## Operating Context
- Phone and desktop browsers. Time zone and language are chosen by the visitor. Light and dark themes follow the device or the visitor's choice.
- A Discord bot (/now, /next and others) and Discord DMs to the maintainer run from the same Cloudflare Worker.
- While the radio's list is changing, the site shows no guesses: the schedule and calibration pause until a full loop has been detected and the maintainer confirms it.

## Capabilities and Constraints
- Static site (plain HTML/CSS/JS, no framework) on Cloudflare Pages; a Cloudflare Worker (free plan) with D1 for chat, viewers, the YouTube quota count and observer notices.
- data.json is maintained by hand by the maintainer; the site never writes to the repo. Edit mode changes only the visitor's own browser, except the maintainer's opt-in write to their own local data.json.
- Videos and versions are never merged: MV, live and acoustic versions of a song stay separate and selectable. Unknown or unrecorded tracks are shown as unknown, never guessed.
- Band introductions inside a closing song are labelled as part of that song.
- No audio is downloaded or recorded; the observer keeps numbers only.
- The Discord bot is public (v73): the schedule commands, reminders and /follow (DMs of ACAね's messages) for everyone; posting ACAね's messages in a server channel (/subscribe) only after the maintainer approves that server.

## Brand Commitments
- Always presented as unofficial and fan-made.
- The chat feature is named "ACAね in chat" in every UI language; her original text is prominent and the translation de-emphasized. In Chinese texts she is not labelled "Owner".
- Song and video titles are kept in their original Japanese.

## Evidence on Hand
- The live radio schedule (data.json), the channel's video titles and lengths, and ACAね's chat messages as they appear. No testimonials, user counts or press to cite; the live viewer count shown is YouTube's own figure for the stream.

## Product Principles
1. Correct beats complete: show unknown, or pause, rather than guess.
2. The answer to "what is playing now" is reachable in one glance on a phone.
3. Every language and time zone is a first-class reader.
4. Respect the source: unofficial, original titles, the artist's own words first.
