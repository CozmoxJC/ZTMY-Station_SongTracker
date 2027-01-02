# Changelog

> Entries for v1–v17 and v21–v28 were reconstructed after the fact, so version numbers and details are approximate. From now on, read this together with the Git commit history.
> Format: what changed / why.
> The maintainer's local observer page is not in this repository. Its own changes are kept in private notes; only what it changes on the site or the Worker is listed here.

## v77
- "Find a song" lists the four new songs of #3 FUJI ROCK under the songs the radio plays, no longer under covers. Changing the language keeps the rest of the address, and on phones going back from the live chat keeps the chosen language in the address. If the file with the translated song names fails to load, the timetable still works.
- A song's name in the page language is shown small beside the original Japanese title: now playing, up next, all tracks and Find a track, which also searches these names. English uses the official names, Korean the channel's own translated titles where there are any, and Chinese names were chosen one by one from the Taiwan editions, the channel's titles and the lyrics. Japanese stays as it was.
- #3 FUJI ROCK FESTIVAL ’26 has an introduction and its running order: 10 parts with their start times, from the official video's description. It was a single one-hour block, and アンチモン was listed as not played on the radio.
- Every language has its own address (`/zh-TW`, `/zh-CN`, `/en`, `/ja`, `/ko`, and the same for the bot page and the FUJI ROCK page), so a shared link opens in that language and its preview card is in it too. The plain addresses work as before.
- The notes at the foot of the page link to GitHub: issues for mistakes and suggestions, and the source code with this changelog.
- Link previews no longer say "ZTMY Station": the site is called "ZTMY TV 電台時刻表" everywhere. The address stays the same.
- New page `/shared/fuji-rock-2026`: ACAね's 117 chat posts from the premiere of the FUJI ROCK FESTIVAL ’26 video appear in time with the official YouTube video, with translations into Chinese (Traditional and Simplified), English and Korean. Clicking a post jumps to its moment.
- The radio's list changed on 2027-01-01 (Taiwan time): new: #3 「【full】ずっと真夜中でいいのに。（スパイシーズ状態） Live at FUJI ROCK FESTIVAL ’26 - PYRAMID GARDEN」 (1:00:45); no longer played: 「アピクラクリスマスリハ」 (was #3), 「merry xmas 🏴‍☠️（正しくなれない）」 (was #4), 「🌲🕯（君の知らない物語 Cover）」 (was #5), 「【Cover弾き語り】山下達郎 / クリスマスイヴ」 (was #6). One loop is 13:03:20 (`loop` 44141.434 → 46999.994, 66 videos).
- The videos are renumbered in play order (`old_id` holds the earlier number); what the browser stored by video number moves by itself. "Playing then" under older chat messages uses `lists/until-2026-12-31.json`.
- "ACAね in chat" shows new posts by itself, within about two minutes, while the tab is open. It used to read them only when the tab was opened. The page does not move while you read older posts.
- "Playing then" under a chat post always names the video first and then the song or the talk part (#55 …｜MC③). It showed only the song's name during a song and only the video's title during talk, so two posts from the same concert looked like two different videos. The maintainer's DM says it the same way.
- After a change of the radio's list the site has a timetable again as soon as a known video is on, instead of only after a whole loop (13 hours). It is marked "provisional" (暫定), and hidden again when the next video does not match; then the site waits for the whole loop.
- When the radio's list changes, the site now follows by itself: it shows only what is playing at the moment, uses the new list once a whole loop has been heard, and puts it into `data.json` after the next loop has confirmed it.
- A page that is open while the list changes reads the new `data.json` by itself, without a reload.
- `data.json` keeps the earlier video numbers (`numbers`), so what a browser stored by number still moves along when it was not here for one of the changes.
- A video that is shorter on the radio than its track times say no longer runs over into the next one.
- #19 猫リセット and #23 ミラーチューン link to the full music videos. The links and pictures were from the 34 and 39 second versions on the same channel; the schedule already used the full lengths.
- Wide windows (960 px and up) in the two styles with the list beside the card: the header, the button row, the card and the tabs stay where they are, and only the right side scrolls. The card used to move by about 130 px as the header went away and came back. In low windows the buttons sit beside the title; very low ones scroll as before. The notes at the foot of the page end the right side there.
- Wide windows (960 px and up) always keep the player in the card, and Settings shows "Pin player" only on phones and narrow windows. Turned off on a computer, the player moved above the card and pushed everything else down.
- All tracks: videos from a concert, a broadcast or a bonus CD now say which one, when and where, with a short introduction in the reader's language. The same text shows when a video is picked in Find a track, and in Up next when a video is opened (videos with a single track have a small fold for it).
- Every video now has an introduction: music videos say when they came out, what they were made for and who made them. The ones for MTV Unplugged and Spotify "Go Stream" say more than one line.
- The three songs by other artists name the original artist, with a link to the official video. The songs the radio does not play link to the band's official upload.
- Find a track: 海馬成長痛 and Blues In The Closet were missing from the list, because the "About Songwriting" talks about them were counted as the songs.
- Links to the site and to the bot page show a title, a description and a picture when shared, and search engines get a description.
- Find a track: the note about dashed lines and ◆ sits above the list of all songs instead of after its last row.
- The header (title, time settings, language, settings) hides while scrolling down and comes back as soon as the page is scrolled up a little. It returned only at the very top, thousands of pixels away in All tracks.
- Phones with the player pinned: only the video stays on the screen and the card scrolls away under it, with the one-line version taking over at its end. The whole card used to collapse at once and made the list jump by about 250 px.
- Short windows: the video gets smaller first, so the card beside the list no longer scrolls inside itself or comes back with its top cut off.
- Phones on their side: the player, the card and the playlist names are no longer pinned, which had left almost no room for the chat posts and the list.
- Windows 760 to 1199 px wide: the to-top, to-bottom and translation buttons sit at the end of the tab bar, as on phones, instead of over the page's own buttons.
- When the schedule cannot be loaded, the message follows the page language, leaves out the browser's technical text, and the empty card, player and tabs are hidden.
- 「ナビゲーター」 parts are now called narration in every language, like 「ナレーション」 (site and Discord bot). They were "Navigator" (導覽) beside "Narration" (旁白) in the same video.
- All tracks no longer marks some lengths "(manual)"; that note is for edit mode. A radio video with a single part no longer says "(segment)" in Up next. English and Korean have a space before such notes.
- The number of the playing track is readable again in All tracks, and the classic style's green and grey texts are stronger on its tinted rows.
- Keyboard: an item reached with Tab is no longer left behind the pinned parts at the top or the tab bar.
- Phones: song results keep the title beside the picture, "Playing then" under a chat post shows in full, and the viewer count no longer touches the edge.
- The tab bar position in Settings shows the right value after turning a phone.
- The card's title is smaller for parts that are not songs (talk, interludes, openings), so song names stand out. Both had the same size.
- The song name on the card is smaller on wide screens in the two split styles: at most about 30 px, it grew to 41 px. Phones keep their size.
- Names of parts (talk, interludes, cooking) follow the page language everywhere: "Next song" on the card and in the ring, the playing line in All tracks, and what screen readers say. Those showed the Japanese name. The screen reader line for the current track also changes right after switching the language, and the last untranslated texts of edit mode are translated.
- With live chat open, the line below the player also names the video (number and title) under the track. It showed only the track, so an intro or a talk part did not say which video was playing.
- "Out of sync with the stream?" has a new button, "Report it", for when a different video is playing. When people on three networks report within 20 minutes, the maintainer gets one message. Only the video number, a random id and a one-way daily tag of the network are kept, for 7 days (`POST /api/report`).
- After a report the button turns into "✓ Reported" for 20 minutes and the line beside it says what happens next. It used to say only "thank you", also when nothing was sent again.
- With the chat open, "Out of sync?" beside the song's name opens the sync tools and the report button above the chat. They were hidden together with the card.
- Wide screens: the place to type in the live chat is no longer cut off. The chat keeps the height YouTube needs, the player keeps its size, and in lower windows the left side scrolls. The line with the YouTube link moved up beside "Live chat".
- Changes of the radio's list can be handled from the maintainer's Discord messages: "a new video started" and "it ended" place a new video from the two presses, and "Apply" makes the site use the new list at once. One loop later the change is checked again, and a video that was played only once is taken out. While an applied list is in use, the bot and the schedule API stay paused until data.json carries it.
- Every video in data.json has a permanent number (`key`) that stays the same when the list is renumbered.
- The weekly refresh finds the hand-corrected track list of 『Spotify “Go Stream” Live』 by its YouTube id instead of its number, which had moved with the renumbering.
- The radio has four new videos after #2, all radio only, first heard on 2026-12-24 at 20:38 Taiwan time: #3 「アピクラクリスマスリハ」 (8:01), #4 「merry xmas 🏴‍☠️（正しくなれない）」 (1:48), #5 「🌲🕯（君の知らない物語 Cover）」 (1:54) and #6 「【Cover弾き語り】山下達郎 / クリスマスイヴ」 (1:23). For the first day the site showed them as one video of 13:06. One loop is 12:15:41 (`loop` 43355.034 → 44141.434). A start measured the next morning, after the loop had come round, fits the new list within 0.1 s; the site had run 13 minutes early since that second airing.
- The videos are renumbered in play order: #1 and #2 stay, the old #3–#65 are now #7–#69 (for part of 2026-12-25 they were #4–#66; `old_id` holds that number). What the browser stored by video number moves to the new numbers by itself, also when it was last used with the list before that.
- "Playing then" under older chat messages uses the list of that time (`lists/until-2026-12-01.json`, `lists/until-2026-12-24.json`). Messages sent while 「ZUTOMAYO FACTORY 鷹は飢えても踊り忘れず」 played before 2026-12-01 now show its right number (it was missing or #39).
- Make the loop 0.024 s longer (`loop` 43355.01 → 43355.034; #64's `radio_duration` 1740.11 → 1740.134). 1,961 video starts measured on the radio from 12-06 to 12-24 fell behind the schedule by that much each loop, so the site, the bot and the API had come to run about 0.9 s early and would have been about 18 s early after a year.
- Changing the site theme or following a system theme change keeps live chat open without reloading it or adding a browser history entry. The new theme is requested the next time you open chat.
- Move the time settings (time zone, zone search, 12/24-hour clock and clock sync) into their own panel, opened from a new clock button at the left of the header (clock, language, settings) or from the clock on the Now Playing card. The general settings keep the player, appearance and the bot guide; the two chat links there are gone, as the chat button and the chat's own toolbar already open it.
- Show keyboard shortcuts as hints: hovering a tab shows its number key (1–4), and the search box in Find a track shows "/" on devices with a mouse and keyboard. Screen readers announce both.
- Clock sync is one short line: "Checking the clock…" until the first check ends, then "Clock corrected" (tap it for the measured offset) or that it failed.
- Use the current stylesheet version on the Discord bot guide page.
- Add a newly reached airing to a selected track's list as soon as it enters the chosen range, instead of waiting for the next track.
- Keep keyboard focus on the card clock or the current tab after returning to now from the card, and on the search box after clearing a selection in Find a track.
- Show a short line with a YouTube link above the embedded live chat, for when the chat cannot load here. It opens the chat in a new window on wide screens and the radio's YouTube page on phones, and hides while typing in the chat.
- Phones: when the chat is restored while typing on a very short screen, keep the bottom of the chat (where you type) on screen and trim the top of the player instead.
- On touch devices, remember the full height at previously seen widths to help detect the keyboard after rotation. Resizing a narrow desktop window with a mouse no longer automatically enlarges the chat.
- Discord bot: lower the chance that a server gets the same ACAね message twice when a slow database lets a second worker pick it up. Channel posts carry an ID that lets Discord recognise a quick repeat, a webhook delivery is skipped once the first one is recorded, and a worker that has lost its turn stops before posting. A worker that has lost its turn can no longer remove a failed delivery from the queue.
- Discord bot: a translation that arrives while a channel or webhook post is still being sent is added to that post right afterwards with a full time limit of its own, instead of in whatever time was left.
- Discord bot: an ACAね message that a server channel or webhook could not receive is tried again a limited number of times instead of being dropped after one failure. A rate limit waits as long as Discord asks. When it is unclear whether a channel post went through (a server error, a timeout or a lost reply), it is retried twice, never more than three minutes after the first try, while Discord can still recognise a repeat. Webhooks have no such check: they are retried only after a server error or a rate limit, and one that was interrupted is given up rather than sent twice. Retries and new messages take turns in each batch, so destinations that keep being rate limited, even slowly, no longer keep the others from getting theirs. Messages still waiting are given up after about a day.
- Discord bot: while Discord keeps failing, deliveries pause and Discord is checked at growing intervals (1 to 10 minutes) without using a waiting message, so an outage does not use up the bot's daily limits, and the waiting messages are sent once Discord answers again.
- Discord bot: a translation that could not be added to an already posted message is tried again on that same message, never as a second post. A translation that arrives late is saved together with the edits it needs and added to each server's post through the same queue instead of all at once, so none is forgotten and it also reaches servers beyond the first few. If a repeated post brings back the earlier message without its translation, that message is edited.
- Discord bot: the per-minute check for messages still waiting for a translation reads only those messages instead of every stored message. Database: new columns in `outbox` and two new indexes (`migrate-008.sql`, to run before deploying this Worker). `rollback-008.sql` holds deliveries and prepares the database for going back to an older Worker without posting queued edits as new messages; `resume-008.sql`, run after this Worker is deployed again, puts them back.
- On phones, Back dismisses the detected chat keyboard or returns to the previous tab, even when chat was enlarged manually. Quickly reopening and closing chat no longer sends you off the site. Forward and reload show the ACAね archive without automatically loading YouTube chat.

## v76
- Move the time picker to Up next, with a preview of the selected schedule and a shortcut back to now. Rename the search tab to Find a track.
- Show the selected zone's clock and GMT offset on the expanded Now Playing card. The clock follows the selected time in preview mode and opens time zone settings on tap.
- Move language selection to the header and put time settings first in Settings. Keep sync controls accessible while scrolling on phones and move instructions below the controls.
- Expand live chat automatically while the phone keyboard is open and restore the player when it closes. Manual expansion stays on until restored or chat is closed.
- Show YouTube live chat below the player on desktop. On smaller screens, the Chat tab opens ACAね's messages first and loads YouTube chat only on explicit request. Keep an external link for browsers that cannot display the chat.
- Preview the space for MC captions without loading any transcripts.
- Keep the full player card visible while scrolling in the two-column Starlight and Dawn layouts at widths of 960px and above.
- List upcoming airings across all versions of a selected song or video in chronological order. Show 48 hours by default and remember the selected range of 24 hours, 48 hours, 3 days or 7 days.
- Update the remaining time for each airing and the current loop every second in live search results without replacing the range selector. Keep previews fixed at the selected time.
- Simplify song filters and live sync instructions. Hide the unknown-track notice when every track has a name.

## v75
- Group consecutive playlist videos under a localized sticky heading in Up next and All tracks. Wrap full video titles below the badges in Up next.
- Move the video count and Show all controls above the Up next list.
- Collapse multi-track videos in Up next by default. Keep the start time and entry count visible.
- Keep the song catalog collapsed by default. Show the current or next scheduled version with its thumbnail and time in search results and the expanded catalog.
- Show YouTube thumbnails on the station cover, Up next, All tracks and search results. Fall back to the station cover for unavailable videos and use local artwork in privacy mode or if the station image fails.
- Keep Up next times and countdowns current on first load and when a tab resumes on the same track in a later loop.
- Correct the YouTube data refresh date after a successful check, even when video details stay the same. Keep the previous date if the refresh fails.
- Retry new uploads with unavailable durations on the next refresh so scheduled premieres no longer block other updates.
- Combine appearance, time zone, language and playback settings in a single panel with four style previews. Keep time lookup in the header.
- Open the standard YouTube embed directly on request and pin it by default in all styles. Remember pinning and privacy mode on this device.
- Require three consistent live timestamps before adjusting the schedule. Keep the last good delay through invalid readings and buffering.
- Choose between Starlight, Dawn, Amber and Minimal. Keep existing selections. Without a saved style, use Starlight. Starlight starts dark and Dawn starts light unless a theme preference is saved.
- Place the full-width pinned player above the card in all four mobile styles. Keep scroll controls beside the tabs so they no longer cover the schedule.
- Put tabs before the schedule in keyboard navigation, reuse thumbnails across rows and defer cover artwork until it is visible.
- Preview a time directly from the Up next timeline or daily schedule without changing the live stream. Show version labels for identifiable videos and hide predictions during schedule pauses.
- Load the player and chat on request and compact the pinned mobile card to a single line with the track and countdown on scroll without replacing the iframe.

## v74
- Keep the current schedule state when live status fails to load. An old confirmation can no longer clear a newer pause while the Worker reads the schedule.
- Protect concurrent schedule updates from overwriting one another. Recognize confirmations already included in the site's data even after videos have been renumbered.
- Recalculate delayed reminders and keep the next available play after a missed reminder, including one-time reminders.
- Schedule reminders up to a minute ahead so a song starting just after the minute can still get its one-minute warning.
- Process simultaneous song reminders in small batches, guard against duplicate deliveries from overlapping jobs, and retry temporary DM failures independently.
- Recheck full reminder batches so newly eligible reminders are less likely to delay another listener's notification until the next minute.
- Queue all Discord channel and webhook broadcasts separately from the chat check. Save message IDs only for pending translations. Allow up to 10 seconds per request within a 25-second delivery budget to keep slow destinations from delaying reminders.
- Keep unsent broadcasts queued when a batch runs out of time, retry promptly and apply translations that arrive during delivery.
- Show the same live performance as playing through its band introduction and final section in song search, Discord and the API.

## Worker: pauses with the site while the radio's list is changing (site unchanged, still v73)
- The bot's `/now`, `/next` and `/list`, new `/remind` reminders, and the API's `/api/now`, `/api/next` and `/api/list` now stop giving times while the radio's list is changing (the same moment the site pauses its schedule). The bot says the schedule is paused until the new list is confirmed; the API answers `{ paused: true, mode, since, note }`. Reminders that come due then are held. Before, they kept answering from the old list, so they could be wrong while the site said "observing".
- A confirmed new list that `data.json` already contains is now treated as finished. The 12-02 confirmation had stayed active, and while it did, a later change could not pause the site at all.
- The maintainer's change reports say whether the change was confirmed by audio fingerprints, which is what decides if the site and the bot pause. Changes found from lengths alone are only reported to the maintainer: on 12-13 the radio switched about 2 s early after #20 『イチジク煙』MV and the observer took it for a new video.

## v73
- #36 鷹は飢えても踊り忘れず: a new talk segment "MC②" at 36:13, after 機械油 (where YAMNet first hears speech after the applause), and "MC③" at 47:38, after サターン and before 正義; the first one is now "MC①". Checked against the broadcast on 12-11.
- The Discord bot is renamed "ZTMY TV Tracker" (it was "ZTMY Radio Bot"), a name that reads as a fan-made tool rather than the radio's own account.
- The Discord bot is public: anyone can invite it from the new guide page `bot.html` (in all five languages; linked from a "🤖 Bot" button at the top of every tab and from a card below the newest message in "ACAね in chat", which also has the invite button), which lists the commands, how server subscriptions work and what the bot stores. /now, /next, /list, /remind, /recent and /help are for everyone, as before.
- The header's "⚙ 設定" (Settings) is split in two: "🌐 時區・語言" (time zone, language, time format) and "🎨 外觀" (Look: style, dark / light, tab bar position); a gear alone did not say the look settings were in there. The dark / light row is now called "深色／淺色".
- ACAね in chat: the "Show / hide all translations" switch is a round 🌐 button on the right, above ↓ and ↑, filled while the translations are shown; the wide floating button on the left covered the start of every message. The text button above the messages stays.
- Phones (no ring on the card): a song picked in "Find a song" shows on the card as "🎯 你選的歌 (your song): … next 08:33 (in 5:06:21)", counting down like the ring's centre; it said "marked on the ring" although there was no ring. Computers keep the ring mark. The line also follows a change of language now.
- New /follow and /unfollow (anyone): ACAね's chat messages as a DM, in the chosen translation language. Running /follow again changes the language.
- /subscribe needs approval the first time a server uses it: the channel is told the request was sent, the maintainer approves or rejects it, and the channel is told the result. After approval the server's admins add or remove channels themselves, at most 3 per server. Servers already subscribed keep working.
- Posts to channels and DMs go out at most 20 at once and the rest within the next minutes, so many subscribers no longer risk some of them being skipped.
- /help and the first post in a subscribed channel or DM say the bot is unofficial and fan-made, and /help links to the guide page.

## v72
- The second style is finished: "觀測站" (Observation station) no longer says "（開發中）" (in development) in the settings.
- The "obs" style (觀測站, in development) on the other tabs. All tracks: the playing video has an amber tint without the side stripe, ids in the mono face, titles bold. Find a song: the picked song as a heavy title, "… to go" in amber mono, the playing version on an amber tint, the loop dividers in mono. ACAね in chat: the name in an amber pill, the day dividers in mono.
- Computers with the "obs" style: the tab bar sits at the top as a row of tabs (the current one underlined in amber), unless the visitor chose a position in the settings; the classic style keeps the bar at the bottom.
- Phones (both styles): smaller text. All tracks: 14 px rows (16 px before), labels such as "radio only" and the playlist name 12 px, and no bold video rows in the "obs" style; other text 15 px (16 px). Titles keep their size.
- Design review of 2026-12-10 (27/40; the full list is in the plan doc), first batch:
  - Find a song on computers: a picked song's times land below the pinned card; the first "… to go" was hidden under it (F1).
  - Edit mode, "Calibrate" / "Edit data": long video titles no longer stretch the selects and the page past the screen; on phones the tab bar had ended up off-screen (F2).
  - "Time off?": the help text names the buttons as they read ("Just switched to this song / one", "… the next song / the next"); it said "video" while the buttons said "song" (F4).
  - The settings button reads "⚙ 設定" (Settings); "時區/語言" hid that the style, theme, time format and tab position are in there too (F10).
  - ACAね in chat: when the messages cannot be loaded there is a "Reload" button (F11), and the floating "Show all translations" no longer covers the footer links (F13).
  - All tracks: no side stripe on the playing video (F39), and the playing track takes the style's accent (it was always mint, also in the "obs" style).
- Second batch: the "obs" style's sign stays "ON AIR" while the list is being checked, with "· 時刻表暫停" (schedule paused) after it; it said "OFF AIR", which read as if the stream had stopped (F14). Warnings in the "obs" style (unknown tracks, a looked-up time, banners, the paused schedule) take a red-orange (#ff7a45) of their own; they were the same amber as times, links and tabs (F15).
- Computers with the player pinned beside the card: the ring has its own column there too (up to 260 px, at most 38% of the card; it was about 130 px beside the title).
- Third batch (the rest of the P2 items):
  - Up next (classic): a one-song video leads with the song in bold and its video title muted below; the full YouTube title had been the bold line (F3).
  - Phones: with the player open, its buttons are one row of icons (the names stay for screen readers and tooltips), and the privacy line shows with the open "Watch" menu, ⓘ always (F5).
  - Find a song: one line above the times says what the loop is ("the radio plays the same list over and over; one loop is 12:02:35") and what "position in the loop" means (F9).
  - Computers: "Show all translations" sits at the content column's edge instead of the window's (F12).
  - Edit mode, "Calibrate": "Restore default" asks first, since it cannot be undone (F17).
  - Screen readers: the current tab is marked (aria-current), and the song is announced when it changes (F29).
  - Not changed: the loop length and position stay on the phone card and in the find-a-song results for everyone (F6, part of F9), as decided for v66 and v70.
- The ring's centre names what plays next in both styles ("下一首", the name, the time left); the classic style had repeated the song already shown beside it (F20). Names are fitted by width: one line when they fit, otherwise broken at a space or between scripts and never inside a Latin word ("TAIDADA" had been cut into "TAID / ADA"), with "…" when a line is still too long. A one-line legend sits under the big ring.
- Fourth batch (P3): "Show next N videos" moved below the list (F7); with the "obs" style the theme setting reads "Dark (this style is dark only)" (F16); ↑ shows after one screen of scrolling (F19; ↓ stays on every tab); a song picked in Find a song shows under the card as "Marked on the ring: …" with ✕, from any tab (F21); the bottom tab bar is as wide as the 1040 px content on computers (F23); a failed clock check shows beside "Time off?" (F24); while a time is looked up, the look-up box's "Live" button and the sync tools are hidden (the card's "Back to live" remains, F25); the "obs" title sits left next to its lamp (F26); English: "Messages: n" and the colon after "Playing then" come from the translations (F27); keys: "/" Find a song, 1–4 the tabs, Esc closes the settings and look-up panels (F28); phone touch targets of at least 44 px for ⓘ, the fine-tune buttons, "Time off?", "Collapse" and the tabs (F30); the band button in the card is smaller (F37); the playlist name in All tracks is grey, not link-coloured (F38); the "Time off?" help box has a thin frame instead of a side stripe (F40); the "radio only" tag is 12 px (F41).
- Last design-review items: the text of a big-ring card is centred vertically beside the ring (the empty space had all been at the bottom, F8); the loop dividers in Find a song no longer stick out to the left of the pinned card (F22); on computers the "Edit data" track rows line up in columns (F36).

## v71
- Wide cards (720 px and up, no player pinned beside the card): the ring has a column of its own, as tall as the card (about 220–280 px; it was 200 px, as tall as the title, beside empty space), so its centre text is larger too.
- Phones, collapsed card: two lines. The first has the song and its time; the second has the next song, plus the viewer count (just the number) while the player is pinned, so the line under the player goes. "Time off?" and "Expand" are hidden on a collapsed card; tapping the card opens it.
- Phones, player pinned and card collapsed: once the page is scrolled, the player shrinks to about 45% width to the right of the card, and it returns to full size at the top of the page. Only CSS widths change, so the video keeps playing. On a 360 × 780 screen, the area above the list goes from about 340 px (card, player, viewer line) to about 90 px.
- Phones, player pinned: scrolling down no longer jumps back to the top. When the player shrank (earlier v71 upload), the pinned area got shorter, the browser's scroll anchoring moved the page up by the difference, the area was back at its start and grew again, and so on. The pinned area now keeps the room it takes in the page (a bottom margin makes up what it lost), so nothing below it moves when it shrinks or grows. Then (still under v71) the few frames that still stuck went too: the player switches size at once instead of in a 0.2 s animation (the YouTube frame was laid out again every frame of it, while the finger was moving); a scroll no longer measures anything (where the pinned area starts is measured when the page changes and kept, and a scroll compares the scroll position with it once a frame); it shrinks 40 px past that point and grows back only at it; and scroll anchoring is off while the player is pinned (it still moved the page 10 px when the player shrank).
- The version shown by the title says v71 (v70 showed v69: only the cache key had been raised).

## v70
- Phones (now-playing card under 521 px wide): the loop ring is gone. Beside the text it took about 136 px, squeezing the song and video titles to half the card's width (3–4 lines each), making the card about 47 px taller, and its centre text came out at 6–8 px; what it showed is already on the card. The loop length and the position in it now sit on their own line under the song's time ("一輪 12:02:35 … 輪內 2:54:28"), so "(one loop …, position …)" no longer breaks onto a second line. Tablets and computers keep the ring.

## v69
- The second style is now "觀測站" (Observation station; en "Observation station", ja 観測所), replacing the "Glow" preview (a browser set to Glow switches to it by itself). Every visitor can now pick it in the settings panel under "Style" (it was for edit mode only), labelled "觀測站（開發中）" (in development) until it is finished. Ink ground, amber, an ON AIR red: an "ON AIR" sign by the title (a red dot on phones; "OFF AIR" in grey while the radio is paused), Zen Kaku Gothic New for text and the song playing (heavy, without the offset shadow of the concept, which was hard to read), M PLUS 1 Code for times, and the radio-only tag as a tilted amber sticker. Both faces are fetched only when the style is on; DotGothic16 is no longer used.
- Its ring: a thinner band of videos (the part already played dim, the rest in dark amber), the video playing in amber, an hour scale outside, a red line at now. The concept's sweeping radar light was dropped: the loop is known, nothing is being searched for, and a light circling all the time pulls the eye. The centre names what plays next ("下一首" and the song, or the next video's first song or title) with the time left; with a song picked in "Find a song", that song and the time until its next version.
- Wide screens (both styles): the page is a 1040 px column again (1280 px since v67 spread the card and the list too far apart); it widens to 1280 px only while the player is pinned beside the card.
- ACAね in chat: "Show all translations" floats at the lower left (the lower right has ↑ and ↓), so it can be pressed however far the page is scrolled; it was only at the top of the list. "Playing then" is shown to every visitor (data.json `"show_playing": true`; the "developer preview" tag goes with it). As before, a message is placed with the list the radio was playing then: before 2026-12-01 10:53 UTC with the old list, after 15:18 UTC with the current one, and in between only where both agree. With more old lists later, the earliest one still in use at that time is taken (they were not sorted).
- GitHub Actions: `actions/checkout@v6` and `actions/setup-python@v6` (Node 24; the v4/v5 ones ran on Node 20, which GitHub warned about).
- "Up next" board (Glow, now Observation station): each video opens with a heading row (title, radio-only tag, start time) instead of a "video" column that was empty on every row but the first and left a wide blank on large screens; the time left sits right after the time.
- Edit mode: the to-check panel shows only when there is something to do (a point to check, or a write to data.json that failed or is waiting). Today's YouTube quota and the data.json link moved to the settings panel (edit mode only), and the band-introduction buttons (🎸) to the now-playing card (edit mode only, while a song of a long video plays).
- Worker: the viewer count is read every minute until the day has used 8,000 quota units, then every 2 minutes, and pauses at 9,000 as before. The chat alone takes about 7,200 units a day, so a day now ends near 8,600 (about 7,900 before), leaving room under 10,000 for the chat.

## v68
- Edit mode, "To check": every point in the list can be answered from the list at any time, not only in the minute it plays: "No, nothing to change" (a possibly missing track start), "The start is right" (a possibly misplaced one), and "Don't ask again" for any point, including a band introduction whose times are still to be marked (it asks first; to have it asked again, delete its entry from `review` in data.json). Points that waited for a moment the maintainer was not there for kept coming back every loop.
- A newer answer for the same point replaces the older one in data.json (before, the first answer stayed, so "band introduction, times to follow" could never be changed).
- Edit mode, "Edit data": with data.json linked, a change to a video's tracks (a recorded start, a typed start, moving, adding, renaming or deleting a track, shifting them all) is also written straight into the file, like the to-check answers; durations and calibration records still need "Export". Before, these changes stayed in the browser until exported.
- Worker: points already answered in the published data.json (or inside a marked band introduction) drop out of `/api/checks` and its reminders at once, even when the observer page is not running to send a new list; and a point is reminded by DM at most twice (state `checkCount`, kept 30 days), the second DM saying so. After that it stays on the site's list only.
- data.json: #36 鷹は飢えても踊り忘れず, 正義 split for its band introduction (52:39–55:58, marked in "Edit data" and exported); #64 YAKI YAKI YANKEE TOUR 続's band introduction is 23:08–26:45 (from the same export). To-check answers: #36 at 49:38 is not the band introduction (it had been answered so on 12-06; the introduction starts three minutes later) and needs no change; #51 at 1:10 (inside 叢雲開幕) needs no change.

## v67
- The ring is redrawn per style. Classic: the observer page's band, one block per video at its real length, the video playing lit and lifted a little out of the band (it had been pushed out 5 px and looked broken off). Glow: a thin track lit up to now, short ticks where videos change, the video playing drawn thicker and a glowing dot at now. Both name the song playing in the centre (two lines for a long name), with a countdown under it: to the song picked in "Find a song", or else to the next song or video. The triangles for the picked song's versions stay outside the ring.
- Wide screens: the page is up to 1280 px wide from a 1200 px window (it was 860 px unless the chat was shown beside the player). With the player pinned beside the card it takes at most 45% (560 px), and the card sizes its ring and the song name by its own width, so a name no longer breaks onto two lines in a squeezed card. The to-check panel in edit mode keeps to the left margin when there is room.
- Clock check: the site asks the Worker's own `/api/time` (Cloudflare's clock) first and Cloudflare's trace as a fallback; worldtimeapi.org and timeapi.io are gone (they took up to several seconds to answer, so the correction could be off by seconds). Samples with a round trip over 1.5 s are not used, and an error smaller than the measuring error is not corrected. (The 23.4 s it showed on 12-08 was real: the computer's Windows Time service was not running.)

## v66
Start of the redesign chosen after the design critique (see the design canvas "ZTMY TV 設計方向比較").
- The now-playing card has a "one loop" ring beside the song: one segment per video at its real length, the video playing lifted out of the ring with the part already played lit, and a line at the current position. With a song picked in "Find a song", a triangle outside the ring marks each of its versions (the next one filled) and the centre counts down to it; otherwise the centre counts down to the next song or video.
- The card shows the loop length and the position in it to everyone: "(one loop 12:02:35, position 4:45:34)". It had been for edit mode only.
- Find a song: times are to the second again ("1:16:46 to go · 12/8 (Tue) 23:42:26"), and each version shows its position in the loop to everyone. v65 had dropped the seconds and kept the position for edit mode.
- The settings button reads "時區/語言" (half-width slash; the translations follow).
- A second style, "Glow" (夜光), in the settings panel under "Style", for edit mode only until it is finished: black ground, amber accent, LED type (DotGothic16, fetched only when Glow is on) for times and the song playing, and "Up next" as a board with one row per track: time, track, video, time left (counting to the second). Glow has a dark version only, so the light/dark setting is disabled while it is on. "Classic" is the existing look, light and dark.

## v65
First round of fixes from the design critique (Impeccable; 47 findings, the 10 most serious here). `PRODUCT.md` records the product context the critique and later design work use.
- The now-playing card opens with "▶ Now playing" (or "Playing at that time" for a looked-up time). The video's place in the list ("video 34/65 (#34)") and the video number on the one-line bar are shown in edit mode only.
- The playback delay line ("delay 15.0 s (default)") moved inside "Time off?", where the sync tools are; it had sat on the card every visitor glances at.
- Find a song: each result starts with how long until it plays and the time ("1 h 16 min · 12/8 (Tue) 23:42"), then the video and the song. The position in the loop and the known-song-list line are shown in edit mode only; visitors see "n versions on the radio".
- If the schedule cannot be loaded, visitors get a plain message and a Reload button. The local-server hint is shown only on the maintainer's own copy (localhost or a file).
- Edit mode: a to-check question that is due now gets the accent ring again, and the browser tab title starts with "●". The line that set it had ended up inside a comment, so a live question looked the same as an idle panel.
- Edit mode on phones: the "Jump to the track playing now" bar sits right under the one-line bar instead of a card's height down the screen; the six tabs fit on one row ("ACAね in chat" is shortened to "ACAね" there); the to-check panel spans the width above the tabs and stays folded to its header line until opened or a question is due.

## v64
- Edit mode no longer lists new channel uploads ("New videos awaiting confirmation"). Most uploads (goods ads, Throwback Shorts) never air, and whether one does is only known once the radio plays it. The weekly refresh still records them in `new_videos.json`; the observer page uses that file to name candidates when it hears a new video.
- `fetch_durations.py`: the closing summary rounds the total to whole seconds. Hand-calibrated durations with decimals had made it stop with `ValueError: Unknown format code 'd' for object of type 'float'`, so the 12-07 weekly refresh failed and committed nothing.

## v63
- Edit mode, writing to data.json: a write that fails is kept (in this browser) and the panel shows why, with "Retry writing (n)", which writes everything kept in one go. Answers given here that the published data.json does not have yet (one whose write failed under v62) are kept to be written too. 12-07 19:09 a write failed and its reason had been only in a dialog that was gone.
- Worker: `GET /api/time` (the server's clock, never cached), for the observer page's clock check.
- data.json: #2 名巧は愚なるが如し — `song` of 眩しいDNAだけ and 秒針を噛む without the romanisation (they now group with the other versions in "Find a song"), and no `song` on ナレーション① and MC① (found by stage B2).

## v62
- Edit mode can write straight into the maintainer's `data.json`: "Link data.json" in the panel at the bottom left picks the project's file once (Chrome / Edge; after a reload the browser asks once for permission on the next press). Each answer and band-intro marking then also goes into that file: the video's track list as the page has it, and the answer in `review`; the rest of the file is read just before and left as it is. Only that browser and that file are touched; nothing goes to a server. Push and deploy as usual.
- A to-check point answered "band intro (times to follow)" is asked again as a band-intro point until its times are marked: shown in the panel (with the 🎸 buttons when its song plays) and reminded by DM 5 minutes before, like the other points.
- With the player pinned, only the viewer count under it is shown (the bar above showed a second one).
- Edit mode shows the YouTube quota the Worker has spent today (`GET /api/quota`, its own count; the quota day starts at midnight Pacific time, 3–4 pm in Taiwan), with a note once the viewer count has paused.
- Worker: the to-check list accepts points of the kind `band` (band introductions, sent by the observer).

## v61
- With the player pinned, the viewer count is shown under it (the bar above the player, where it was, stays at the top of the page and scrolls away).
- Edit mode, "To check": a point inside a marked band introduction (30 s either side) is no longer listed, as the observer already counts it; a new answer "It's the band intro (times to follow)" for when the times cannot be marked yet.
- #64 YAKI YAKI YANKEE TOUR 続: 眩しいDNAだけ is split for its band introduction, 23:06–26:44 (marked with the buttons while it played, then corrected from the public video). With the song split, its first part (19:05–23:06) is no longer an over-long "song", so the observer no longer asks about 20:39 inside it. #36 鷹は飢えても踊り忘れず: the to-check point at 49:38 is recorded as the band introduction (`review`), its times still to be marked.


## v60
- Viewer count: with the player open, the bar above it shows how many people are watching the stream ("👁 23,456 watching"), as reported by YouTube. The Worker reads it every 2 minutes (`videos.list`, 1 quota unit; 720 a day) and the site only reads the Worker's copy (`GET /api/viewers`), so visitors use no quota.
- Worker: it now counts the YouTube quota units it spends per quota day (Google resets at midnight Pacific time; state `yt:YYYY-MM-DD`, kept 7 days). From 9,000 units on, the viewer count pauses for the rest of that day and the remaining quota is left for the chat; the site then says the count is paused.
- Worker: a Discord DM when the viewer count first reaches 20,000, 30,000, 40,000 and so on (each step at most once a day).
- Band introduction: in ZUTOMAYO's lives, the last song stops partway for the band introduction (each instrument's solo in turn) and then goes on. In `data.json` the song can now be split into entries with the same `song`: before, the part marked `"part": "band"`, after. The site, the Discord bot and the API show the part as "正義（樂團介紹）" ("(band intro)", "（バンド紹介）"…); the split song is still one song (one place in "Find a song", one track number, one count in `/list`); "next song" skips the song's continuation. `/api/now` returns `part`.
- #51 ROAD GAME『テクノプア』~叢雲のつるぎ~: あいつら全員同窓会 is split for its band introduction, 1:13:17–1:16:06 (from the public video). #36 and #64 are radio-only, so theirs will be marked with the buttons below when they play.
- Edit mode: while a song of a long video plays, the panel at the bottom left has "Band intro starts now" / "Band intro ends now"; it splits the song at that second (a record like any other: undo, "Edit data", export). A to-check point of that video asking at that moment is answered "band".

## v59
- Edit mode has a new way in: on a computer, Ctrl+Shift+E and then type `ztmy`; on a phone, tap the version number at the foot of the page 5 times. The same switches it off again. The `#edit` / `#view` addresses no longer do anything. (Edit mode only ever changed this browser's own copy, so this is about keeping visitors from stumbling into it, not about security.)
- Edit mode: a "To check" panel (bottom left) with the points in long videos the observer asks about: a track start that may be missing (music starting after a real break inside a segment recorded as not a song, or inside a "song" much longer than a song) or wrong (a recorded song start followed by talk or applause). It counts down to the next one, and while it plays it asks with buttons: "Yes, a new track starts now", "Yes, starting at m:ss", "No, leave it" for a missing one; "The start is right", "Move the start to now" for a wrong one; "Later". An answer is a record like any other (undo, "Edit data", export).
- `data.json` can carry `review`: the answers exported from that panel (`video`, `at`, `kind`, `result`, `date`). The observer does not ask again about a point within 10 s of an answered one.
- Worker: `POST /observer/checks` keeps the observer's list, `GET /api/checks` returns it with the next time each point plays, and 5 minutes before one plays a Discord DM says what to check.

## v58.1
- `radio_duration` of all 65 videos is now measured from the observer's fingerprint results instead of from switch silences: each result says how far into a video the radio is, which gives the exact moment each video started, so a video's length on the radio is the gap between its start and the next one's. Measured 3–5 times per video over 12-03..12-06, the measurements of one video agree within about 0.01 s, and videos joined without a silence (#50 + #51) are measured separately too.
- 22 videos changed by 0.15 s or more; the biggest: #51 ROAD GAME 『テクノプア』 −0.78 s and #52 『よもすがら』 +0.74 s (the switch between them falls inside a 9 s silence, earlier than the old lengths said), #2 『名巧は愚なるが如し』 −0.50 s, #60 『サターン(Acoustic ver.)』 +0.47 s. The loop is 0.06 s longer (`loop` 43354.95 → 43355.01); the anchor is unchanged.
- Against the 274 starts heard in those four days, the schedule's start times are off by 0.035 s on average (0.06 s for 9 in 10) instead of 0.19 s (0.39 s).
- The hand-maintained version is kept as `History/data.manual-2026-12-06.json` (and in Git); copy it back over `data.json` to return to it.

## v58
- While the radio's list is changing (the schedule is paused), the "Now playing" card shows what the observer's audio fingerprinting hears: the video and how far into it, moved on to the visitor's screen (or "in no known video: probably a new one"). It is only shown while fresh (updated at every recognised switch and every 5 minutes, dropped after 15 minutes without one); the schedule itself stays hidden until the new list is confirmed. While paused, the site asks for it every minute.
- Worker: `/observer/now` takes it from the observer (`{ id, at, bt, verified }` or `{ unknown, bt }`), `/api/live` returns it as `now` while observing, and `/radio status` mentions it.
- Worker: `/radio confirm` gives a new video that has no name the title of the one recent public upload on the channel whose length fits within 1.5 s (as the change messages already suggested); the reply says which titles it used. Without exactly one such upload the video stays "new video n".

## v57.1
- ZUTOMAYO 8bit Vol.1 (#39): the track starts are filled in, worked out from the observer's records instead of by hand. The video is five blocks of two tracks: the four digital silences between blocks (at 7:52, 17:13, 25:28 and 34:24) were at the same place on all five plays heard (within 0.3 s); inside each block the start of the second track is the one quiet second in the fingerprints (4:02, 12:32, 21:23, 29:45, 38:52). The names follow the order already in `data.json`. The block starts are measured; the in-block starts are inferred, so they may be a second or two off.

## v57
- "ACAね in chat" now looks like the YouTube live chat: the time, a round avatar, the account name in a pill, then the message on the same line (it wraps when long). Translations stay folded under the message, with "Show all translations" as before, and "Playing then" below them.
- Worker: each stored message also keeps the author's profile image URL that YouTube sends with it (no extra API call), and `/api/owner-messages` returns it as `avatar`. The site shows the image from Google's servers and never downloads or stores it. Messages stored before this have no avatar and use the latest one; with none at all, a letter in a circle is shown. The D1 table needs the new column once: `ALTER TABLE owner_messages ADD COLUMN avatar TEXT;` (run it before deploying the Worker, or storing messages fails).
- "Playing then" under a chat message is worked out with the list the radio was playing at that time, not always with today's list. `data.json` now has `list_since` (when the current list started) and `previous_lists`; the list from before the 2026-12 update is in `lists/before-2026-12-01.json` (old numbering) and is loaded only when an older message needs it. A video that is still on the radio is shown with today's number; a removed one with its title only. The update happened somewhere between 12-01 18:53 (the old list was still exact) and 23:18 (UTC+8, the new list already fitted); for messages in between, "Playing then" is shown only where both lists give the same video at the same point (within 3 s), and otherwise says it cannot be worked out.
- "Playing then" shows a track name only when that track's start is known; otherwise the video title (a multi-track video with missing starts used to show its first track for the whole video).
- `tools/deploy-pages.cmd` also uploads the `lists` folder.
- Discord: ACAね's messages (the DM, subscribed channels, webhooks and `/recent`) are now embed cards laid out like the YouTube chat: the avatar and the account name on top, the original as the card text, the translation in a field below (still behind a spoiler, with the translator's name), the time as the card's timestamp, and in the DM "Playing then" as the card's footer. A late translation edits the same card. Nothing is drawn as an image, so it fits the Workers free plan (10 ms of CPU time per run); the original is now normal-size text instead of a heading. The latest avatar is also kept in the Worker's state, for messages stored before avatars were.
- Not handled: channel custom emoji arrive from the API as `:name:` text and are shown as text.

## v56
- Correction (after the release): ten copies of the 『あかねさす頃』MV were in the old list. Seven were removed (old #3, #38, #42, #54, #56, #66, #69) and three stay, as the new #27, #37 and #65 (old #29, #40, #71); both loops heard a video of exactly that length at those three places. The first bullet below wrongly says six were removed and one stays. The README's full track list now shows the new numbers too.
- Worker: no more GitHub Issues. Confirming a new list is a DM only; the change is recorded here and in the commit that updates `data.json`. The `GITHUB_TOKEN` secret is no longer used.
- The radio's new list (confirmed on 2026-12-03 after two identical loops heard by observer page 4.1) is now in `data.json`, renumbered in play order: #1–#65, starting from the same #1. What changed on the radio: "ZUTOMAYO 8bit Vol.1" (43:13, radio only) was added after the old #41; six copies of the 『あかねさす頃』MV were removed (old #3, #38, #42, #54, #56, #66, #69; the one between the old #39 and #41 stays); the old #4 moved after the old #49 and the old #43 after the old #65. One loop is now 12:02:35 (was 11:44:04).
- Every video keeps its earlier id as `old_id`; the removed ones are kept in `retired_videos` (with `old_id` only). Old → new: 1→1, 2→2, 5–37→3–35, 39–41→36–38, 8bit→39, 44–49→40–45, 4→46, 50–53→47–50, 55→51, 57–65→52–60, 43→61, 67–68→62–63, 70–71→64–65.
- The browser moves everything it stored by video id to the new ids, once: your records (track starts, track lists, lengths, sync points, every undo step), the calibration and the quiet points. Records of removed videos are dropped; the records as they were are kept under `ztmy_patch_before_2026-12-02`.
- A switch silence is partly the previous video's tail, so after the reorder five videos measure a little differently from start to start on the radio: their `radio_duration` is now the value measured over the two loops (new #35 −0.5 s, #38 +1.2 s, #45 +0.7 s, #52 −0.6 s, #60 +10.3 s). Without this the schedule would drift about 11 s per loop; with it, the 105 starts heard since 12-02 00:13 are within 0.6 s of the schedule.
- `fetch_durations.py`: the track fix for the old #68 now points at its new id #63. The 8bit video has no YouTube id and is marked manual, so the daily refresh leaves it alone.

## v55.2
- While the schedule is paused, only the "Now playing" card shows the note; the tabs below stay empty instead of repeating it.
- A new video's switch silences are used as its track starts only when there are as many tracks as segments (an album video can have ten tracks but only four audible switches); otherwise only the first track starts at 0 and the rest are left for "Edit data".
- Worker: new `/radio confirm`. After a full loop the observer also sends the list it would confirm, and the confirmation sheet arrives by DM, so the new list can be confirmed from the phone (this opens the GitHub Issue). Run `register-commands.mjs` again to add it.

## v55.1
- While the radio's list is changing, the site no longer guesses. As soon as the maintainer's observer page notices a change (a new video, or the old order broken), or the maintainer runs `/radio pause` in Discord after an official announcement, the "Now playing" card, "Up next", "All tracks", "Find a song", "Sync" and the card's sync tools are replaced by a short note. The yellow notice says what has been confirmed so far (how many new videos, whether the order changed) and when the observer last reported. v55 showed a list that mixed what had been heard with the old order for the rest, so the card could name the wrong video with confidence.
- The schedule comes back when the maintainer confirms the new list on the observer page after a full loop (the site then uses that list), or with `/radio resume`. Once `data.json` carries the confirmed list (`list_confirmed`), the site reads `data.json` again by itself. An open page checks for changes every 5 minutes.
- Worker: `/observer/live` stores a mode (`observing` or `confirmed`) and what is confirmed so far. A GitHub Issue is opened only when the maintainer presses "Confirm and apply"; everything the observer works out by itself (preliminary alerts, new videos, order changes, the loop summary) is a DM only, since a wrong guess had opened Issues. New owner-only command `/radio pause | resume | status` (run `register-commands.mjs` again to add it).

## v55
- After a radio update the site follows the running order that the maintainer's observer page works out from the switch silences (read from the Worker's new `/api/live`), until `data.json` is updated. New videos appear with the title and tracks the maintainer typed, or as "New video N" placeholders with their measured length, and every visitor sees a notice that the schedule is being re-measured. Export still writes `data.json` as published.
- A new upload on the channel no longer shows a notice, and visitors no longer see it under "All tracks": an upload is not radio content until the radio plays it, and the local observer page reports real radio changes. In edit mode it is still listed under "All tracks", to place it once the radio plays it.
- The old address (cozmoxjc.github.io/ZTMY-Station_SongTracker) now forwards to https://ztmy-station.pages.dev/, keeping `#edit` and the like. Settings saved in the browser stay with the old address.
- Worker: `/observer/live` stores the observer's running order and `/api/live` serves it; the loop summary from the observer has its own message type.

## v54.4
- Edit mode: the buttons in "Edit data" no longer turn into numbers. Refreshing the page text (collapsing the "Now playing" card, changing the language or the time zone) wrote each element's `data-k` value into it as its label; the settings labels keep their translation key there, but the track buttons and the "All tracks" rows use `data-k` for the track number. The translation key now has its own attribute, `data-i18n`.
- Edit mode: "Export data.json" now writes `data.json` as it was loaded plus only what was edited (track lists, track starts, lengths typed in by hand). It used to also replace the anchor with the last "this video just started" press (screen time, delay included) and every `duration` with the radio-measured length.

## v54.3
- Edit mode: "Record now" on a track whose start is already known no longer re-anchors the whole schedule. It used to add a sync point, so a track start that was a few seconds off moved every video by that much; it now only corrects that track's start inside its video. A new "Shift whole video" button moves all of a video's segment starts together, for a video whose segments are all off by the same amount. On the local site (localhost:8000) each video also lists the quiet points the observer page heard in it, as candidate segment boundaries.
- `_headers` (uploaded with the site) lets the local observer page read the live `data.json`.

## Site moved to Cloudflare Pages
- The site is now at https://ztmy-station.pages.dev, uploaded straight from the maintainer's computer with `tools/deploy-pages.cmd` (only the files the site needs). The GitHub Pages address returns 404 while the GitHub account is flagged. The bot's "Website" link and the Worker's `data.json` source point to the new address.

## Worker: keeps working when the site is down (site unchanged)
- The bot and the API read `data.json` from the site. When the site could not be reached (GitHub Pages went offline on 2026-11-28), every command and `/remind` song search failed. The Worker now keeps the last copy it read, or falls back to the copy of `data.json` bundled at deploy time, and tries the site again a minute later. After changing `data.json`, redeploy the Worker so the bundled copy stays current.
- ACAね's messages arrive within seconds instead of up to a minute later. Every minute the Worker opens a streaming connection to the chat (`liveChatMessages.streamList`) for about 50 seconds and YouTube pushes new messages through it; the quota is the same as one poll per minute. The DM goes out first with the original, and the translation is added to it once ready. If streaming fails, that minute polls as before; if it looks broken (unreadable replies three times, or silent while a check poll finds messages), it is switched off for 6 hours. `CHAT_STREAM = "off"` in `wrangler.toml` turns it off. The other per-minute jobs (reminders, observer watch) now run alongside the chat instead of after it.
- The DM sent to the maintainer for each ACAね message has one more small line: what the schedule says was playing when it was posted (same maths and 15 s delay as the site). It is there to check "Playing then" against the stream before turning it on for visitors; subscribed channels and webhooks do not get it.
- Song choices in `/next` and `/remind add` say when each song plays next ("· in 25 min"). With nothing typed, Discord can show only 25 choices, so the 25 songs that play soonest are offered; any other song appears as soon as part of its name is typed.

## v54.2
- The sync tools are folded away. Since v53 the delay is taken off automatically, so most visitors never need them, and the two sync buttons only work for someone who can tell the moment the radio switches. The card now shows the next song and the delay; "Time doesn't match?" opens a short explanation, the two sync buttons and the ±1/±5 fine-tune (which works without knowing the songs). When a correction is in use, its size is shown next to "Time doesn't match?".
- The sync tip bar shown on entry is removed: it told every visitor to press the sync buttons.

## v54.1
- "Playing then" under ACAね's messages is hidden from visitors again until it has been checked against the stream. It is now switched in `data.json` (`"show_playing": true` shows it, missing or `false` hides it), so it can be turned on by editing that one line on GitHub, without a new version. Edit mode always shows it, marked "Developer preview".

## Worker: /remind and radio-change reports (site unchanged, v54)
- New `/remind add | list | remove`: a DM before a chosen song plays (5 minutes by default; `minutes` sets 1–120), once (default) or every time with `repeat`. At most 10 per person. Times assume the typical 15 s live delay, like `/now`. Database: new table `reminders` (`migrate-005.sql`); the commands must be registered again (`register-commands.mjs`).
- New `POST /observer/beat`, `/observer/change` and `/observer/bye`, accepted only with the `OBSERVER_TOKEN` secret and only from the maintainer's local observer page. A reported change (a video inserted, removed or moved) is sent as a DM with the recent public uploads whose length matches, and opened as a GitHub issue when `GITHUB_TOKEN` is set; the same change is reported once a week at most. No heartbeat for 2 hours sends one DM saying the observer stopped.

## v54
- The starts of #10, #25, #53 and #68 had no silence to measure, so v53 split each pair's measured total in proportion to the YouTube lengths. They now use what the measured videos show: on the radio a public video lasts its YouTube length minus about 0.5 s (41 videos, spread 0.7 s). Three pairs move by 0.1–0.3 s; #67 (radio only) turns out to be about 454 s instead of the 444 s entered by hand, and #68 about 1077 s. #17 and #18 keep the proportional split (neither has a reliable YouTube length).
- "ACAね in chat" shows what was playing when each message was posted again, now that the schedule is accurate to about a second.

## v53
- The schedule now uses lengths measured on the radio itself: the time from the start of one video to the start of the next, gaps included, measured over a full loop in November 2026 and checked against an earlier run (every switch within ±1 s). They are stored in a new field, `radio_duration`, so the weekly refresh of the YouTube data never overwrites them; `duration` keeps the YouTube length. Five videos whose start could not be seen (#10, #18, #25, #53, #68) share the measured time with the video before them in proportion to their YouTube lengths.
- The loop is 42,243.6 s (measured directly: the same six videos one loop apart). Some gaps are much longer than others, for example about 11 s after #42 and about 2 s after #71, which is why the YouTube lengths alone never added up.
- The reference time in `data.json` is now broadcast time (`"basis": "broadcast"`). The page shows the radio as it is on your screen by adding your live delay: measured by the player on the page when you open it (and remembered for 6 hours, since YouTube reloads the player about that often and the delay jumps when it does), 15 s otherwise. A delay saved by v50 is discarded. The player is read every 2 s; a real change of the delay (YouTube reloading the player, which moved it by 7 s once in a 12-hour run) is followed within about 4 s. The Discord bot and the API assume 15 s too; `/api/now` says so in `assumed_delay_s`. The delay in use and where it comes from are always shown on the card, above "Adjust".
- Calibration saved in your browser by earlier versions (sync presses, nudges, a calibrated reference time, hand-entered lengths) was relative to the old reference, so it is cleared once on the first visit.
- The card says how long until the next song or video ("Next: … (in 23 s)").
- `tools/place_new_video.py` uses the measured lengths and the broadcast-time reference.

## v52
- Phones: the "Now playing" card is no longer pinned (it took almost half the screen). Once it scrolls out of view, a one-line bar (song, time, progress) appears at the top; tapping it goes back to the card. The card itself never changes size, so the page does not jump. A player pinned with "📌" stays pinned as before.
- Phones: the header is one row (the 🕒 and ⚙ buttons show only their icons), the watch button and the one-line privacy note share a row, and the sync tip is one line with "How to line it up?" to open the rest. The first screen now reaches the card and the start of the list.
- The loop length and position in the loop on the card, and the version number next to the title, are shown only in edit mode.
- A "to the bottom" button above "back to top".
- The tabs stay fixed on screen on every width, not only on phones. ⚙ has a new "Tab bar position" setting: bottom (default) or top.
- "Find a song": nothing is listed until you type (all names at once was a wall of buttons). From the first character, matching songs and matching videos are listed as rows; picking one shows only its play times, with "✕ Clear" (tapping it again or changing the query also clears it). The full list of names is folded under "Browse all song names". On phones, tapping the search box brings it to the top of the screen, so the results show right under it instead of below the fold.
- Segments that are not songs (intro, MC, interludes, "Pizza delivery", the Murakumo opening and finale...) are shown in the page language; song names stay in their original language. The names live in `shared/radio.js`, so the Discord bot uses them too. "烤肉(菜)" is now "焼き野菜串" (grilled vegetable skewers), and it and the Murakumo opening and finale are counted as segments, not songs (also fixed in `data.json`).
- README: the full track list is regenerated from `data.json`; it was out of date (#41 and #67 were missing segments, #4 still showed brackets around two segment names). The feature list, the developer table (new `tz.json`, weekly refresh) and the Worker README (translation order, spoilers, `/recent` order, segment names in `/now`) are brought up to date.
- "Up next": the video title is the heading and the song name sits below it in normal weight (it was the other way round for single-song videos).
- Time zone: the menu lists about 45 common zones by UTC offset, named by the browser in the page language, instead of every zone in the world. A search box finds a zone by country or city in any of the five languages (e.g. 日本, Japan, Paris; 臺灣 and 台灣 both work); a country with several zones lists them all. The country table is the new file `tz.json`, taken from the IANA time zone database and downloaded only when the search box is first used. The choice is now remembered (it used to reset on every visit).
- "ACAね in chat": oldest message at the top and newest at the bottom, like a chat; opening the tab shows the newest one. The explanation at the top is folded to one line. Messages are grouped by day, with the time on the left and the Japanese text as the main line. Translations are folded under "🌐 Translation" (or all open with "Show all translations", which is remembered). (Showing what was playing at the time of each message is built but switched off until the video start times have been corrected.)
- Fixed: after an update, browsers could keep an old copy of one file and use it with a new copy of another (the page then failed with "RADIO.segLabel is not a function"). The `?v=` on the CSS and scripts in `index.html` and the new `BUILD` in `app.js` (used for `i18n/*.json`) are now `52.2`; raise both together whenever a file changes.
- Fixed: on wide screens the "to the bottom" and "back to top" buttons overlapped.
- Fixed: a player pinned with "📌" was unpinned whenever you switched tabs; now only the pin that "Edit data" adds by itself is undone when leaving that tab.

## Worker: translations behind a spoiler, /recent in chat order (site unchanged, still v51)
- The translation under each ACAね message is hidden behind a spoiler (tap to show), so only the Japanese shows at first; the translator's name stays visible. Applies to DMs, subscribed channels, webhooks and `/recent`.
- `/recent` lists the messages oldest first, like a chat.

## v51
- The sync buttons no longer send anything. They used to report, anonymously, how many seconds a visitor adjusted, to warn the maintainer when many visitors needed the same large shift; those reports turned out not to be a reliable sign that the radio had changed, so both the reports and the alert are gone. Adjustments stay in your browser only, and the privacy notes say so.
- Worker: removed `POST /api/sync`, the schedule-shift alert and the network tags used for it. Reports already stored are deleted within 7 days. The `SYNC_SALT` secret and the `SITE_ORIGIN` setting are no longer used.
- The YouTube data for the public channel videos (durations, titles, track starts) and the check for new uploads now run once a week instead of every day. Public video durations do not change, and YouTube asks only that API data be refreshed at least every 30 days.
- New channel uploads no longer open a GitHub issue: a new video on the channel does not mean it will be added to the radio. They are still listed in edit mode, ready to be placed if one does show up on the radio.

## Worker: webhooks and keyword search (site unchanged, still v50)
- New `/webhook add | list | remove`, for the bot owner only: a server that does not want to add the bot can create a webhook in its channel and hand over the URL, and ACAね's messages are sent there in the chosen language. Adding it posts a confirmation first, so a wrong URL is caught at once. The list shows only the webhook ID and a name, never the URL, since anyone holding it can post in that channel. A webhook deleted on their side is removed automatically; a late translation is added to these messages too.
- `/recent` has a `keyword` option that searches both the original messages and their translations (the last 30 days, up to 5 results).
- Database: new table `webhooks` (`migrate-004.sql`).

## Worker: easier-to-read ACAね messages in Discord (site unchanged, still v50)
- The original Japanese is now the most visible part (a small heading: larger and bold). The account name and time moved into small grey text above it, and the translation is in normal-size text instead of small grey text. Applies to DMs, subscribed channels and `/recent`.

## Worker: channel subscriptions (site unchanged, still v50)
- New Discord commands `/subscribe` and `/unsubscribe`: a server channel can now receive ACAね's chat messages, with a translation in the language chosen there (Traditional or Simplified Chinese, English, Japanese, Korean). Until now the messages only went to the maintainer's DMs.
  - Only members who can manage channels see the commands, and they work only in servers.
  - Before saving, the bot posts a confirmation in the channel; if it cannot post there, the person is told why and nothing is saved.
  - A translation that arrives late is added to the posted messages, as it already was for the DM.
  - If a channel is deleted or the bot loses access, that subscription is removed instead of being retried every minute.
  - Chat text never pings anyone (`@everyone` or role mentions in a message are shown but do nothing).
- Database: new tables `subscriptions` and `posts` (`migrate-003.sql`).

## Repository cleanup (site unchanged, still v50)
- Removed `build_playlist.py`. It was a one-off script that turned the original playlist spreadsheet into `data.json`; the spreadsheet is not in the project, and running it again would overwrite everything added to `data.json` since then. It is still in the Git history if it is ever needed.

## v50
- Page layout reworked so "now playing" is near the top, especially on phones:
  - Time zone, language, theme and time format moved into a "⚙ Time zone / Language" panel; the page still picks them from the device on first visit.
  - The date/time field is behind a "🕒 Look up a time" button; most visitors only need "now". It starts at the current time and applies only when "Look up" (or Enter) is pressed, so picking just the date no longer jumps the card.
  - The three watch buttons and two links became one "▶ Watch the radio" button with a menu. One line about privacy is always shown; the details are behind ⓘ.
  - The first-visit sync tip is a bar above the card instead of a pop-up covering the page. "Go to the player" now really opens the player.
  - On the card: the sync buttons keep short labels (the next title used to be cut off) and the full next title is shown below them; the long explanation is behind "❓ How to sync?"; the ±1/±5 buttons are folded into "Fine-tune".
  - On phones the tabs are fixed at the bottom of the screen.
  - "Up next" shows the song name in bold and the full YouTube title in small text.
  - The footer shows only the "unofficial fan site" line; the other notes fold into "About this site".
  - ACAね in chat: the translation service name now follows the translated text.
- The yellow notices (estimated durations, missing track starts, new channel videos, API data age) are shown only in edit mode; visitors cannot act on them.
- Fixed: since v49 dates and times did not follow the chosen language (the locale line had ended up inside a comment).

## v49
- The schedule maths (which video and track plays at a given time, when a position plays next, song grouping, default names, duration estimates) moved to `shared/radio.js`. The web app and the Worker (Discord bot and API) now load the same file, so they can no longer drift apart; the bot and the API also gained the "track may be inaccurate" flag the site already had. Checked: old and new code give identical results for every 5 minutes over two days.
- Translations moved out of `app.js` into `i18n/<language>.json`; the page downloads only the language in use. `app.js` went from about 209 KB to about 92 KB.

## v48
- ACAね in chat: each translation now shows the service that made it (DeepL, Gemini or Workers AI) instead of "machine translation"; the note above the list says so.
- "間奏" (interlude) is treated as a non-song segment everywhere, like intros and MC.
- Worker: the sync-report alert is renamed "schedule shift alert" and now needs 5 networks instead of 3, since it was too easy to trigger; it will be replaced by the live-title detection.
- Worker API: `/api/now` marks whether the current and next segment is a song (`is_song`), so other bots can skip interludes and MC.

## Worker: public API (site unchanged, still v47)
- New read-only JSON API on the Worker for other sites, bots and widgets: `/api/now`, `/api/next?song=`, `/api/songs?q=`, `/api/list`, `/api/owner-messages`, and `/api` for the list. Open to any origin (CORS `*`), cached for 15–60 s. Uses the same schedule maths as the site and the Discord bot, so all three agree. `/api/sync` stays limited to the site.

## v47
- New "ACAね in chat" tab (the same name in every language): messages the ZTMY TV channel account posts in the radio's live chat, with an AI translation in the page language. Recorded by the Cloudflare Worker in `ztmy-worker/` and kept for 30 days (YouTube API policy).
- The sync buttons now report, anonymously, how far the visitor had to shift the schedule (seconds and video number, plus a random browser id so one visitor counts once; no personal data). When several visitors need the same large shift, the Worker alerts the maintainer that the radio may have changed. Visitors in edit mode or with their own records do not report. The sync tip says so.
- Sync reports are counted once per network: the Worker stores a one-way, daily-changing network code (never the IP address) so one person cannot pose as several visitors, and the alert lists what it is based on (each shift, report times, videos). The privacy notes say so.
- Privacy notes shortened across the page (player modes, chat, footer, sync tip, ACAね in chat) and in the README; translations are labelled "machine translation".
- On localhost the page can now be switched to visitor mode (`#view` or "Leave edit mode"), to test what visitors see.
- Navigation buttons keep their labels on one line and wrap as a row when space runs out.

## v46
- The language menu in the sync tip is now labelled "🌐 Language" (in every UI language) and sits on its own line, so it is recognisable as a language switch.
- Removed a stray space between sentences in the Chinese and Japanese sync texts.

## v45
- One-tap sync now has two buttons, "⏱ Just switched to this one" and "⏱ Just switched to the next: …", so it works whether the page is ahead of or behind the radio (v43–v44 guessed the direction from the nearest switch, which failed when the card still showed the previous video). Differences over 3 minutes are rejected as a likely wrong button.
- The sync tip popup has its own language menu; changing it also changes the page language.
- In videos with several songs (concerts, compilations) the buttons switch to "this song / next song" and align on the song change, using the known track starts. Songs whose start is unknown are skipped (the next known start, or the next video, is used).

## v44
- New videos awaiting confirmation now also appear at the bottom of "All tracks", with the song name guessed from 『』 in the title (marked as a guess) or "(unknown)". They stay out of the schedule until placed, so existing times are unaffected. `tools/place_new_video.py` uses the same guess; renaming a track in edit mode confirms it.
- The "⏱ The radio just switched videos" button is now the first, highlighted item on the pinned card, and a sync tip pops up on entry (with "Don't show again" and a shortcut to the player).
- README rewritten for visitors; developer details moved to a short section at the end.
- Removed the stream-probe experiment: YouTube blocks GitHub Actions ("Sign in to confirm you're not a bot"), so automatic switch detection from Actions is not possible. Local-only files (History/, record backups) are now git-ignored.

## v43
- New "⏱ The radio just switched videos" button on the pinned card: pressed the moment the radio changes videos, it snaps the nearest predicted switch (within 90 s) to now, so each visitor can match the page to their own player delay in one tap. Stored only in that browser, like ±1/±5. A one-line note explains the live-stream delay until the visitor has adjusted once.
- Fix: "Export data.json" now writes the reference point the page is really using (the latest record) as `anchor`. Before, it wrote the old anchor and put the new one in an unused `effAnchor` field, so a calibration made by recording only worked in the browser that recorded it, and other devices stayed off.

## v42
- New-video detection: the data refresh now runs daily and compares the channel's public uploads with what it has already seen. New ones go to `new_videos.json` (pending) and the site shows a banner; a GitHub issue is opened so GitHub emails the owner. The first run only records the current uploads as the baseline (no alert). Videos that are not part of the radio can be listed in `ignored_videos.json`.
- Pending videos never touch the radio timeline: where a new video sits in the loop is not published anywhere, so guessing could shift everything after it.
- `tools/place_new_video.py` + the "Place new video" workflow: from ONE observation (the time you saw the new video playing) it tries every insertion point, keeps the best fit, and only writes data.json when the fit is within 45 s and clearly better than the runner-up. The loop length is updated and the track name stays unknown (『』) until confirmed. In edit mode the banner has a button that copies the time and opens the workflow form.
- The daily job commits only when something really changed (no noise commits); the durations safety check no longer blocks the new-video files, and a failed check makes the run fail so GitHub notifies the owner.
- Experiment (manual workflow "Probe Station stream"): tests whether Actions can read a few seconds of the live stream and see silence gaps at video switches. Nothing is committed.
- Cache-busting query strings in index.html bumped to v=42.

## v41
- "Find a song": the places where the selected song plays are now sorted by when they play next and split around the current position: the one playing now, the rest of the current loop (with the time left), and the next loop. Each entry also shows how long until it plays.

## v40
- The page is only widened (up to 1280px, everything on the same width so the edges line up) while the chat is open to the right of the player; otherwise it keeps the normal width. The player height is still limited to the window height minus about 400px.

## v39
- With the chat on the right, the player height is now limited to the window height minus about 400px (at least 560px wide), so the "Now playing" card below stays mostly visible.

## v38
- With the chat on the right, the player and chat now use the full window width like YouTube's own layout: the chat is 400px wide and the player takes the rest, never taller than the window.

## v37
- With the player pinned, the embedded chat now opens below the pinned card instead of above it.

## v36
- Group and segment names that were typed in Chinese (the group "傳雷歌單" and segments such as 開會式, 備菜, 烤肉(菜, 開吃) now default to Japanese names; the mapping is the `NAME_JA` table in app.js and also applies to names typed in the "Edit data" tab and to exports.
- The embedded chat can sit to the right of the player (wide screens) or below it; a button switches between the two and the choice is remembered.
- Replaced the browser's datetime-local box (which always shows AM/PM in the browser's own language) with a date field plus a time field. A new menu switches between 24-hour and 12-hour display (default 24-hour); in 12-hour mode AM/PM is shown in the page language (上午/下午, 午前/午後, AM/PM, 오전/오후) both in the time field and in every displayed time.
- Translated the remaining texts of the "Calibrate", "Edit data" and "My records" views (buttons, hints, the to-do card, the consistency check) into all five languages.

## v35
- The embedded player now keeps its full size by default. A "Pin to top" button (and pressing "Jump to now playing" in the "Edit data" tab) pins a smaller player next to the "Now playing" card so it stays visible while recording times; leaving the tab unpins it.

## v34
- Added Simplified Chinese (简体中文) and Korean (한국어). The language is auto-selected by time zone (mainland China → Simplified Chinese, Korea → Korean); the Traditional Chinese menu entry is labelled 繁體中文.
- Added a colour theme menu (auto / dark / light). "Auto" follows the device setting; the embedded chat asks YouTube for its dark theme when the page is dark.
- `fetch_durations.py` messages are now also available in Simplified Chinese and Korean (`--lang=zh-CN`, `--lang=ko`).
- The embedded player is now pinned under the "Now playing" card (next to it on wide screens, and in edit mode on phones), so it stays visible while recording times.
- The embedded chat now uses YouTube's dark theme.
- The player now offers two modes, chosen by the visitor: privacy mode (youtube-nocookie.com, may show ads) and account mode (youtube.com, uses the signed-in YouTube account, so Premium members normally see no ads). What each mode means for privacy is explained next to the buttons, in all three languages.

## v33
- Added a "Show chat here" button that embeds the YouTube live chat on the page (loaded only when pressed; the player and chat can be opened independently). The "new window" link stays as a fallback for browsers that block third-party cookies.
- Added a floating "Back to top" button that appears after scrolling down.
- Added a "Leave edit mode" button in the footer when edit mode is on. Removing `#edit` from the URL does not leave edit mode, because it is remembered in the browser; `#view` or the new button does.

## v32
- Added an "Open live chat (new window)" link next to the YouTube link; the chat opens in YouTube's own pop-out window, so sign-in and posting are handled by YouTube and no chat content is embedded in the site.

## v31
- When a time other than "now" is picked, the pinned card shows "Viewing: <time>" with a "Back to live" button. The embedded player keeps running and only refreshes its texts when the language changes. Why: it was not obvious that the picked time had been applied.

## v30
- Optional embedded player: a "Watch here" button creates the YouTube player (youtube-nocookie.com) only after it is pressed; the footer explains that Google may set cookies. Why: compare the schedule with the live radio without leaving the page, without loading anything from YouTube beforehand.

## v29
- Added a "Watch the radio on YouTube" link above the pinned card (translated). Why: let visitors compare the schedule with the real radio in one click.

## v28
- `fetch_durations.py`: no longer overwrites `loop` (only writes it when missing); durations of `manual` videos are no longer replaced by YouTube API values. Why: the automatic refresh reset #17 and #21 to the short YouTube cuts (34 s / 39 s), so the duration sum was 7 minutes short, the loop length became 11:36:55, and after a dozen loops other devices drifted by about six videos (#61).
- `fetch_durations.py`: track starts that are already filled in are no longer overwritten by description timestamps. `refresh-data.yml`: before committing, checks that the duration sum is close to the loop length; if not, the run fails and nothing is committed.
- `refresh-data.yml`: runs weekly and commits only on real changes (or when `fetched_at` is older than 14 days), keeping the history clean.
- `data.json`: corrected durations, loop length 42242, reference time set to the latest record (#24).
- "Recalibrate radio-only durations" now only adjusts radio-only videos; public videos (YouTube durations) are never touched, as a safeguard. The confirmation dialog lists each video with a ◆ and its title. Why: it was unclear from the dialog whether public videos were being changed.
- Moved the finished experiment `probe_station.py` to `tools/`.
- `README.md` rewritten for visitors; private setup notes moved to `DEV-NOTES.md` (git-ignored).

## v27
- English/Japanese UI completed: the edit-mode suffixes in the yellow notice box and the edit-mode footer line.
- To-do ② logic changed: a gap between two records is only suggested when it contains videos with uncertain durations (radio-only or estimated). Spans made only of public videos are no longer flagged. Why: public durations are reliable, so such spans have a fixed length and accumulate no error.

## v26
- "Now playing" became a pinned card (`#stick`) visible on every tab and collapsible; the "Now playing" tab was removed.
- The "Up next" count is now a free number input, plus an "All" button.

## v25
- Multi-language UI: Traditional Chinese / English / Japanese, chosen manually or by time zone (Tokyo → Japanese; Taipei, Hong Kong, Macau → Traditional Chinese; others → English). Song and video titles are not translated. The dictionary is `I18N` in `app.js`; add a language by adding another block in the same format.
- Date/time formatting follows the language (`LOCALE`).

## v24
- Find a song: the search box is created once and handles IME composition (fixes reversed/scrambled input); titles that contain one another are grouped (e.g. "X" and "X ver").
- Items such as ナビゲーター③ are classified as non-songs (`NON_SONG`). Fixed the marker in the calibration dropdown.

## v23
- Loop length check: estimates the loop length by linear regression over records that span several loops, and offers an "Apply and recalibrate" button when it differs. Why: the loop length 11:43:59 was not fully certain; it can only be estimated well from records spanning many loops.
- To-do card: ① videos whose start should be recorded because their duration is missing, ② gaps between records, ③ loop length check.

## v22
- Rolling re-anchor: the latest record (a video start or a track sync) becomes the temporary reference, plus a manual ± second nudge (`ztmy_nudge`). Why: accumulated error was about a minute; the closer to the latest record, the more accurate.
- Nudge buttons on the pinned card (−5/−1/+1/+5 s, reset).

## v21
- Up next: shows the upcoming tracks of each video (sub-items) with an adjustable count; radio-only videos are marked everywhere with a pink "Radio only" badge.
- Edit data: tracks can be added, inserted, moved, edited and deleted; unknown `『』` titles can be edited; a plain-language consistency check with a jump button; the current track is highlighted in "Edit data" and "All tracks" with a "▶ Jump to now playing" button.

## v20
- The "duration too short" warning threshold is configurable: `SHORT_WARN_SECONDS` in `fetch_durations.py` (default 60 s), written to `short_warn_sec` in `data.json` and shared by the page and the report. Why: #19 and #20 (ultra魂 MV) are legitimately under 90 seconds.

## v19 — Fix short-cut videos and oversized estimates
- `fetch_durations.py`: when a video has several candidates (e.g. a full version and a short cut), the longest is chosen and all candidates are listed in the report for review; added a "duration under 90 s" warning; videos with a manual duration (`manual`) are no longer overwritten by the API. Why: the 猫リセット MV matched a 34-second short cut, which made the known total too small, so the unknown videos were given too much time (e.g. #12 showed 8:21) and everything after was off.
- `app.js`: estimates for videos that cannot be derived yet are now weighted by track count (single-track videos shorter, multi-track longer); "All tracks" labels durations as estimate / derived from records / manual; edit mode warns about durations under 90 s; with "only show missing data" unchecked, every video's duration can be entered by hand.

## v18 — Organised into a deployable, learnable project
- Split `index.html` into `index.html` (structure), `style.css` (styles) and `app.js` (logic), with comments. Why: easier to read and learn from, and to diff in Git.
- Added edit mode: always on locally; on the public site "Calibrate" and "Edit data" are hidden, `#edit` in the URL enables it and `#view` disables it. Why: separate viewers from the editor (changes only affect your own browser).
- Added footer disclaimers (unofficial, calculated not live, API data source and update date, time servers and fonts).
- Added notices: incomplete track starts in multi-track videos; API data older than 30 days.
- Edit data: added "Quick record" (one click to record the video the radio just switched to) and a to-do list (which video starts still need recording). Why: reduce manual recording effort.
- `fetch_durations.py`: writes `fetched_at` and no longer stores `yt_title`. Why: follow the YouTube API 30-day refresh rule and store less API data.
- Added `probe_station.py`: an experiment to see whether the API exposes which video the Station is playing.

## v17
- Edit data dropdown: ★ only marks videos whose duration is still missing.
- `fetch_durations.py`: added `KNOWN_ADD` (known songs missing from the list, e.g. あかねさす頃) and `NON_SONG_NAMES` (marks non-songs, e.g. チャリで、来た).

## v16
- Edit data: added "Back up records" / "Restore records". Why: records live in the browser and disappear when site data is cleared.
- `fetch_durations.py`: added `TRACKS_FIX` to correct the tracks of #68 (intro, ending).

## v15
- The solver now solves partially: a video's duration is derived as soon as the records determine it uniquely. Why: #67 and #68 were recorded but did not become known.
- The yellow notice lists which videos are still missing.

## v14
- Video IDs (`#number`) shown everywhere. Why: several videos share the title "あかねさす頃" and could not be told apart.

## v13
- "All tracks" gained "My records", each of which can be cancelled; each video shows its own records.
- The Edit data dropdown shows full titles.

## v12
- "Find a song" gained filters: in both / radio only / known list only; tracks without a standard title (e.g. Reせんとくん) are included; non-songs (MC etc.) are hidden by default.

## v11
- After pressing "Record now", the latest record becomes the reference and the page immediately matches the video currently playing.
- Added undo (up to 30 steps).

## v10
- Record card: the dropdown defaults to "Choose a video first", a track can be chosen, and a confirmation message is shown after pressing.

## v9
- Edit data: tracks can be reordered with ↑↓ and sorted by start time.

## v8
- Track starts are now computed from the video's start time instead of relying on the page timeline.

## v7
- Automatic clock sync (fetches the standard time from public time servers to correct the device clock).

## v6
- The title shows the version, `data.json` is fetched without cache, and a warning is shown when `loop` is missing.

## v5
- `data.json` supports `loop` (loop length, measured 11:43:59 = 42239 s); `LOOP_SECONDS` in `fetch_durations.py` is written into it.

## v4
- "Record playback time": uses recorded video start times to solve a system of equations for the missing video durations.

## v3
- The page works with missing data (using estimates); added the "Edit data" tab and `data.json` export.

## v2
- `fetch_durations.py`: title matching by "contains", in-channel search candidates, timestamp assignment by song title, reading timestamps from pinned comments.

## v1
- `build_playlist.py`: Excel → `data.json`.
- `fetch_durations.py`: fetches video IDs, durations and timestamps via the YouTube Data API.
- `index.html`: now playing / all tracks / find a song / calibrate.
