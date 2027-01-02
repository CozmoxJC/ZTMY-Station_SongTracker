# ZTMY TV Radio Schedule

An unofficial, fan-made schedule for **ZTMY TV**, ZUTOMAYO's 24/7 radio stream on YouTube.
See what's playing now, browse every track in the loop, and find out when a song comes up next, all in your own time zone.

**▶ Open the site:** https://ztmy-station.pages.dev/

**📻 The radio on YouTube:** https://www.youtube.com/watch?v=2zKW4oyYVZM

> This site has no connection to ZUTOMAYO (ずっと真夜中でいいのに。), its related parties, or YouTube.

## Features

- **Now playing and up next**: the current video and song with a progress bar, followed by what plays next.
- **All tracks**: the whole loop with start times, with the current song highlighted. Videos from a concert or a broadcast say which one, when and where.
- **Find a track**: type part of a song or video title and matching songs and videos appear as you type; pick one to see every time it will play, split into "later in this loop" and "next loop".
- **Look up a time**: pick any date and time to see what will be playing then.
- **Watch along** opens the radio or its live chat on demand. The standard YouTube player may use your existing browser session. Settings lets you switch to privacy-enhanced playback and, on phones and narrow windows, turn off pinning.
- **One-tap sync**: if the page is a little ahead of or behind your player, press **⏱ Just switched to this one** or **⏱ Just switched to the next** the moment the radio changes videos, and the page lines up with what you see.
- **Your time zone and language**: pick a time zone from a short list or search for it by country or city, choose a 12- or 24-hour clock, and read the page in Traditional Chinese, Simplified Chinese, English, Japanese or Korean. Segments such as intros, MC and interludes are shown in your language; song and video titles stay in their original language.
- **ACAね in chat**: messages that the ZTMY TV channel account (ACAね) posts in the radio's live chat, oldest first like a chat, each with a machine translation you can open. Messages are kept for 30 days.
- **Discord bot**: ask what's playing now or when a song is next, set reminders, and get ACAね's chat messages in Discord. See the [bot guide](https://ztmy-station.pages.dev/bot).
- **Light and dark themes** and layouts for both phones and desktops, with the tabs always on screen (at the bottom or the top, as you prefer). No sign-in, no tracking.

## How accurate is it?

The radio plays a fixed list of videos on repeat, so what's playing at any moment can be worked out from the length of each video and a single reference time. In other words, this is a **calculated schedule, not live data from YouTube**.

- The start of every video and the length of the loop were measured on the radio itself, most recently in December 2026, to within about a second. This includes the videos played only on the radio (marked **Radio only**) and the short gaps between videos.
- Live streams lag behind real time, usually by about 15 seconds but sometimes more, depending on your player. The page assumes 15 seconds; if you open the player on the page, it measures your actual delay and uses that instead. If you watch somewhere else, use the one-tap sync to match the page to your own player; the adjustment is saved in your browser only.
- When the radio's list changes, the schedule can be off until the change is noticed. Once it is confirmed, the site pauses the schedule until the new list is ready (see below).

**Something looks wrong?**

- If the radio is playing a different video from the one on the page, open "Out of sync with the stream?" on the site and press **Report it** (no account needed).
- For anything else, [open an issue](https://github.com/CozmoxJC/ZTMY-Station_SongTracker/issues) with the video's title, the time you saw it and your time zone.

## When the radio changes

The channel is checked once a week for new public videos. A new video is kept out of the schedule until its place in the loop has been confirmed, so the times on the site are never thrown off by a guess. Videos that are played only on the radio can't be found that way; they are noticed only while the maintainer's computer is listening to the radio, or when someone reports them.

## Privacy

- No accounts and no tracking. Your settings, your measured live delay and your sync adjustments are kept in your own browser and are never sent anywhere.
- "Report it" (under "Out of sync with the stream?") is the one thing you can send: the number of the video shown on the page and a random id made for these reports. Your IP address is not stored, only a one-way tag that changes every day; reports are deleted after 7 days.
- Standard mode requests thumbnails from YouTube as you browse. Privacy mode uses local artwork instead. The player and live chat load only when opened.
- The page checks the time against public time servers and loads its fonts from Google Fonts.
- "ACAね in chat" stores only the chat messages from the ZTMY TV channel account, for 30 days.

## For developers

This is a static site: plain HTML, CSS and JavaScript, with no build step and no server of its own.

**Public API**: other programs can read the schedule as JSON, for example `https://ztmy-radio-worker.cozmoxjcapi.workers.dev/api/now`. See [ztmy-worker/README.md](ztmy-worker/README.md#public-api) for every endpoint.

| Path | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | The web app |
| `shared/radio.js` | The schedule maths, shared by the web app, the Discord bot and the API |
| `i18n/` | Translations of the web app (English, Japanese, Simplified Chinese, Korean) |
| `data.json` | Videos, tracks, durations (from YouTube, and as measured on the radio), loop length and the reference time |
| `fetch_durations.py` | Refreshes `data.json` from the YouTube Data API and detects new uploads |
| `tools/place_new_video.py` | Places a new video in the loop, given one time it was seen playing |
| `tz.json` | Which country each time zone belongs to (from the IANA time zone database), for the time zone search |
| `.github/workflows/` | The weekly data refresh and the "Place new video" job |
| `ztmy-worker/` | Cloudflare Worker: ACAね's chat messages, the Discord bot and the public API |
| `CHANGELOG.md` | What changed in each version, and why |

To run it locally:

```
python -m http.server 8000
```

Then open http://localhost:8000. To refresh the data, put a YouTube Data API key in the `YT_API_KEY` environment variable and run `python fetch_durations.py`.

"Playing then" under ACAね's messages is off for visitors by default. To turn it on, set `"show_playing": true` in `data.json` (on GitHub: open the file, click the pencil, edit, commit); no new version is needed. Edit mode always shows it.

## Full track list

The video numbers (`#`) match the numbers on the site. They follow the play order and change when the radio's list does; the old and new numbers are listed in [CHANGELOG.md](CHANGELOG.md) (v56 and v77). **Radio only** means the video is played on the radio but isn't public on the channel. Click "N tracks" to see the tracks in a video. Titles and song names are kept in their original language.

| # | Video | Tracks | Note |
|--:|---|---|---|
| 1 | 『秒針を噛む』MV (ZUTOMAYO – Byoushinwo Kamu) | 1 |  |
| 2 | 【full】EXPO2025 大阪・関西万博 自主制作単独公演「名巧は愚なるが如し」 | <details><summary>23 tracks</summary>1. OPENING<br>2. ナレーション① - Narration1<br>3. 眩しいDNAだけ - Mabusii DNA Dake<br>4. 秒針を噛む - Byoushinwo Kamu<br>5. 残機<br>6. 消えてしまいそうです<br>7. ミラーチューン<br>8. クリームで会いにいけますか<br>9. ナビゲーター②<br>10. 夏枯れ<br>11. クズリ念<br>12. 海馬成長痛<br>13. MILABO<br>14. シェードの埃は延長<br>15. お勉強しといてよ<br>16. TAIDADA<br>17. 暗く黒く<br>18. ナビゲーター③<br>19. 閉会式（威風堂々）<br>20. MC① - MC1<br>21. 正義 - Seigi   +   [バンド紹介]<br>22. MC②- MC2<br>23. ENDING</details> |  |
| 3 | 【full】ずっと真夜中でいいのに。（スパイシーズ状態） Live at FUJI ROCK FESTIVAL ’26 - PYRAMID GARDEN | <details><summary>10 tracks</summary>1. Spice is the Place<br>2. マグネシア舞曲（80光年の旅）<br>3. アンチモン<br>4. 君がいて水になる<br>5. cinnamonoon（小さじver.）<br>6. マリンブルーの庭園<br>7. ハイ・ミー<br>8. 炭酸ラータン<br>9. 上辺の私自身なんだよ<br>10. lowmotion algae</details> |  |
| 4 | 「ZOMBIE CRAB MEMORIES」ASIA TOURの思い出 | 1 |  |
| 5 | 『地球存在しない説』 (ZUTOMAYO - 地球存在しない説)（Audio Track） | 1 | Radio only |
| 6 | 『胸の煙』(from ｢ROAD GAME『テクノプア』~叢雲のつるぎ~｣) (ZUTOMAYO - One's Mind) | 1 | Radio only |
| 7 | 『ハゼ馳せる果てるまで』MV | 1 |  |
| 8 | 『秒針を噛む』(from ROAD GAME『テクノプア』~叢雲のつるぎ~) ZUTOMAYO - Byoushinwo Kamu | 1 |  |
| 9 | 『TAIDADA』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - TAIDADA) | 1 |  |
| 10 | 『不死身の訓練』 (ZUTOMAYO - Learning How Not to Break)（Audio Track） | 1 |  |
| 11 | 『海馬成長痛』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - Hippocompal Pain) | 1 | Radio only |
| 12 | 『機械油』(from LIVE Blu-ray CLEANING LABO「温れ落ち度」) ZUTOMAYO - Engine Oil | 1 |  |
| 13 | 『正しくなれない』MV（ZUTOMAYO – Can't Be Right） | 1 |  |
| 14 | 『サターン (ろんりー)』(from ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」ZUTOMAYO - SATURN | 1 |  |
| 15 | 『MILABO』MV (ZUTOMAYO – MILABO) | 1 |  |
| 16 | 『猫リセット』MV (ZUTOMAYO – Neko Reset) | 1 |  |
| 17 | Reせんとくん 平城京召喚 | 1 | Radio only |
| 18 | 【TVアニメOP】『ultra魂』MV (ZUTOMAYO – Ultra Soul) | 1 |  |
| 19 | 【TVアニメOP】『ultra魂』MV (ZUTOMAYO – Ultra Soul) | 1 |  |
| 20 | 『ミラーチューン』MV (ZUTOMAYO - MIRROR TUNE) | 1 |  |
| 21 | 『イチジク煙』MV (ZUTOMAYO - Fig Smoke) | 1 |  |
| 22 | 『夏枯れ』Special Movie (ZUTOMAYO - Summer Slack) | 1 |  |
| 23 | 『綺羅キラー (feat. Mori Calliope)』(from ROAD GAME『テクノプア』~叢雲のつるぎ~) ZUTOMAYO - Kira Killer | 1 |  |
| 24 | 『メディアノーチェ(百鬼夜行)』(from「坐・ZOMBIE CRAB LABO」) (ZUTOMAYO - Medianoche(Santa Compaña) | 1 |  |
| 25 | 『あいつら全員同窓会』(from ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」) ZUTOMAYO - Inside Joke | 1 |  |
| 26 | 『暗く黒く（強）』(from 本格中華喫茶・愛のペガサス ~羅武の香辛龍~) （ZUTOMAYO - Darken (Strong)） | 1 |  |
| 27 | 『lowmotion algae』 (ZUTOMAYO - lowmotion algae)（Audio Track） | 1 |  |
| 28 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 29 | 【after movie】「文禍伝雷」奈良・平城京 2026.10.10-11 | 1 |  |
| 30 | ZUTOMAYO レア・グルーヴ集 (Rare Groove + Animation) | <details><summary>13 tracks</summary>1. 花一匁<br>2. 残機<br>3. 猫リセット<br>4. 綺羅キラー (feat. Mori Calliope)<br>5. 馴れ合いサーブ<br>6. あいつら全員同窓会<br>7. 夏枯れ<br>8. 袖のキルト<br>9. 不法侵入<br>10. ばかじゃないのに<br>11. 消えてしまいそうです<br>12. ミラーチューン<br>13. 上辺の私自身なんだよ</details> |  |
| 31 | 『お勉強しといてよ』MV (ZUTOMAYO – STUDY ME) | 1 |  |
| 32 | 『お勉強しといてよ』(from LIVE Blu-ray CLEANING LABO「温れ落ち度」)  ZUTOMAYO – STUDY ME | 1 |  |
| 33 | 『残機』MV (ZUTOMAYO – Time Left) | 1 |  |
| 34 | 『残機』(from ROAD GAME『テクノプア』~叢雲のつるぎ~) ZUTOMAYO – Time Left | 1 |  |
| 35 | 『正義』MV | 1 |  |
| 36 | 『正義』(from やきやきヤンキーツアー＠東京ガーデンシアター2020.11.29)  ZUTOMAYO – Siegi | 1 |  |
| 37 | 【1 Hour Live Performance】 ｢ZUTOMAYO FACTORY 鷹は飢えても踊り忘れず｣ | <details><summary>12 tracks</summary>1. 序<br>2. 眩しいDNAだけ<br>3. ヒューマノイド<br>4. 勘冴えて悔しいわ<br>5. マイノリティ脈絡<br>6. MC<br>7. ハゼ馳せる果てるまで<br>8. 違う曲にしようよ<br>9. 間奏(JAM SESSION)<br>10. 機械油<br>11. サターン 生弾き語りver<br>12. 正義</details> |  |
| 38 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 39 | 「オンラインライブ NIWA TO NIRA」 | <details><summary>19 tracks</summary>1. 序<br>2. 野菜カット<br>3. 眩しいDNAだけ<br>4. お勉強しといてよ<br>5. ヒューマノイド<br>6. 下ごしらえ<br>7. マリンブルーの庭園<br>8. 君がいて水になる<br>9. 焼き野菜串<br>10. 彷徨い酔い温度<br>11. いただきます<br>12. 間奏<br>13. MILABO<br>14. MC (小声)<br>15. 秒針を噛む<br>16. 低血ボルト<br>17. マイノリティ脈絡<br>18. 正義<br>19. 終(Ending Credit)</details> | Radio only |
| 40 | ZUTOMAYO 8bit Vol.1 | <details><summary>10 tracks</summary>1. 正しくなれない<br>2. Ham<br>3. お勉強しといてよ<br>4. MILABO<br>5. 暗く黒く<br>6. 勘冴えて悔しいわ<br>7. 秒針を噛む<br>8. 雲丹と栗<br>9. 脳裏上のクラッカー<br>10. 勘ぐれい</details> | Radio only |
| 41 | 『暗く黒く』MV（ZUTOMAYO – Darken） | 1 |  |
| 42 | 『メディアノーチェ』MV (ZUTOMAYO - Medianoche) | 1 |  |
| 43 | 『TAIDADA』MV (ZUTOMAYO - TAIDADA)【ダンダダン MAD】 | 1 |  |
| 44 | 『あいつら全員同窓会』MV (ZUTOMAYO - Inside Joke) | 1 |  |
| 45 | 『綺羅キラー (feat. Mori Calliope)』MV (ZUTOMAYO – Kira Killer) | 1 |  |
| 46 | 『海馬成長痛』MV (ZUTOMAYO – Hippocampal Pain) | 1 |  |
| 47 | MTV Unplugged: ZUTOMAYO | <details><summary>13 tracks</summary>1. 序（歩く）<br>2. 蹴っ飛ばした毛布<br>3. ばかじゃないのに<br>4. 秒針を噛む<br>5. 琥珀色の街、上海蟹の朝(Cover)<br>6. 出前ピザ<br>7. ろんりねす<br>8. 間奏<br>9. マリンブルーの庭園<br>10. 君がいて水になる<br>11. 脳裏上のクラッカー<br>12. Dear. Mr「F」<br>13. お勉強しといてよ</details> | Radio only |
| 48 | 『クズリ念(肯定)』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAY - KUZURI) | 1 |  |
| 49 | 『JK BOMBER』(from ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」ZUTOMAYO - JK BOMBER | 1 |  |
| 50 | 『マイノリティ脈絡』(from 本格中華喫茶・愛のペガサス ~羅武の香辛龍~) ZUTOMAYO - Minority Myakuraku | 1 |  |
| 51 | ZTMY TV「Blues in the Closet」About Songwriting (Blues in the Closet) SUB/字幕 | 1 |  |
| 52 | 【ZUTOMAYO Live Performance】ずっと真夜中でいいのに｡ - ｢ROAD GAME『テクノプア』~叢雲のつるぎ~ (EDIT ver.) | <details><summary>18 tracks</summary>1. 叢雲開幕<br>2. サターン<br>3. MILABO<br>4. 居眠り遠征隊<br>5. 勉強しといてよ<br>6. MC①<br>7. 猫リセット<br>8. 間奏<br>9. ばかじゃないのに<br>10. Dear. Mr 「F」<br>11. ミラーチューン<br>12. 正義<br>13. MC②<br>14. 残機<br>15. 綺羅キラー (feat. Mori Calliope)<br>16. MC③<br>17. あいつら全員同窓会<br>18. 叢雲終幕</details> |  |
| 53 | 『よもすがら』MV (ZUTOMAYO - yomosugara) | 1 |  |
| 54 | 『形』MV (ZUTOMAYO - Pain Give Form) | 1 |  |
| 55 | 『クリームで会いにいけますか』MV (ZUTOMAYO - CREAM) | 1 |  |
| 56 | 『微熱魔』MV (ZUTOMAYO - Warmthaholic) | 1 |  |
| 57 | 『シェードの埃は延長』MV (ZUTOMAYO - SHADE) | 1 |  |
| 58 | ZTMY TV「海馬成長痛」About Songwriting (Hippocampal Pain) SUB/字幕 | 1 |  |
| 59 | 『クズリ念』MV (ZUTOMAYO – KUZURI) | 1 |  |
| 60 | 『嘘じゃない』MV (ZUTOMAYO – Truth In Lies) | 1 |  |
| 61 | 『サターン(Acoustic ver.)』Lyric Video | 1 |  |
| 62 | 『虚仮にしてくれ』『嘘じゃない』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - KOKE/Truth in lies) | <details><summary>4 tracks</summary>1. 序（入場）<br>2. 虚仮にしてくれ<br>3. 開会式<br>4. 嘘じゃない</details> | Radio only |
| 63 | 『勘ぐれい』『馴れ合いサーブ』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - Hunch Gray / Nareai Serve) | <details><summary>3 tracks</summary>1. 序<br>2. 勘ぐれい<br>3. 馴れ合いサーブ</details> | Radio only |
| 64 | 『Spotify “Go Stream” Live』 (ZUTOMAYO – Spotify “Go Stream” Live) | <details><summary>5 tracks</summary>1. 序<br>2. ミラーチューン<br>3. 彷徨い酔い温度<br>4. あいつら全員同窓会<br>5. 終</details> |  |
| 65 | 【ZUTOMAYO Live Performance】ずっと真夜中でいいのに｡ -｢YAKI YAKI YANKEE TOUR 続『名巧は愚なるが如し』」(EDIT ver.) | <details><summary>5 tracks</summary>1. 海馬成長痛<br>2. MILABO<br>3. シェードの埃は延長<br>4. お勉強しといてよ<br>5. 眩しいDNAだけ</details> |  |
| 66 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
