# ZTMY TV Radio Schedule

An unofficial, fan-made web tool for ZUTOMAYO's 24/7 YouTube radio "ZTMY TV" (Station).
It shows what is playing at any moment, lists every track in the loop, and tells you when a given song will play next.

> Not affiliated with ZUTOMAYO (ずっと真夜中でいいのに。), its related parties, or YouTube.

**Live site:** https://cozmoxjc.github.io/ZTMY-Station_SongTracker/  
**The radio itself (YouTube):** https://www.youtube.com/watch?v=2zKW4oyYVZM

## What it does

- **Now playing / Up next**: the current video and track, plus what follows (adjustable count).
- **All tracks**: the full loop, with the current track highlighted.
- **Find a song**: search by song or video title and see when each version plays next.
- **Watch along**: links to the real radio and its live chat on YouTube, plus an optional embedded player (privacy mode or account mode) and live chat that only load when you press the buttons.
- **Time zone and language**: pick any time zone; the UI is available in Traditional Chinese, Simplified Chinese, English, Japanese and Korean (auto-selected by time zone). Song and video titles are never translated. The colour theme follows your device (dark or light) and can be changed from the menu.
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
| `tools/probe_station.py` | Experiment: checks whether the YouTube API reveals which video the Station is playing (it does not) |
| `.github/workflows/refresh-data.yml` | Weekly automatic refresh with a sanity check |
| `CHANGELOG.md` | What changed in each version and why |

## Keeping up with new videos
A daily GitHub Actions job refreshes durations and checks the channel for new public uploads. New ones appear in a banner on the site (and as a GitHub issue) but are **not** added to the timeline automatically, because the radio does not publish where a video sits in the loop. When a new video is seen playing on the radio, the "Place new video" workflow works out the position from that single observation. Videos on the Station that are not public cannot be detected through the API.

## Run locally

```
python -m http.server 8000
```

Then open http://localhost:8000. To refresh the data yourself, set a `YT_API_KEY` environment variable and run `python fetch_durations.py`.

## Notes

- The page asks public time servers for the current time to correct your device clock; fonts come from Google Fonts.
- If you spot a mismatch with the real radio, please open an issue and mention the video number and the time you observed.

## Full track list

Video numbers (`#`) match the numbers shown in the app. **Radio only** = played on the radio but not public on the channel. Click "N tracks" to expand the tracks of a video. Titles and song names are kept in their original language.

| # | Video | Tracks | Note |
|--:|---|---|---|
| 1 | 『秒針を噛む』MV (ZUTOMAYO – Byoushinwo Kamu) | 1 |  |
| 2 | 【full】EXPO2025 大阪・関西万博 自主制作単独公演「名巧は愚なるが如し」 | <details><summary>23 tracks</summary>1. OPENING<br>2. ナレーション① - Narration1<br>3. 眩しいDNAだけ - Mabusii DNA Dake<br>4. 秒針を噛む - Byoushinwo Kamu<br>5. 残機<br>6. 消えてしまいそうです<br>7. ミラーチューン<br>8. クリームで会いにいけますか<br>9. ナビゲーター②<br>10. 夏枯れ<br>11. クズリ念<br>12. 海馬成長痛<br>13. MILABO<br>14. シェードの埃は延長<br>15. お勉強しといてよ<br>16. TAIDADA<br>17. 暗く黒く<br>18. ナビゲーター③<br>19. 閉会式（威風堂々）<br>20. MC① - MC1<br>21. 正義 - Seigi   +   [バンド紹介]<br>22. MC②- MC2<br>23. ENDING</details> |  |
| 3 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 4 | MTV Unplugged: ZUTOMAYO | <details><summary>13 tracks</summary>1. 序（歩く）<br>2. 蹴っ飛ばした毛布<br>3. ばかじゃないのに<br>4. 秒針を噛む<br>5. 琥珀色の街、上海蟹の朝(Cover)<br>6. [出前ピザ]<br>7. ろんりねす<br>8. [間奏]<br>9. マリンブルーの庭園<br>10. 君がいて水になる<br>11. 脳裏上のクラッカー<br>12. Dear. Mr「F」<br>13. お勉強しといてよ</details> | Radio only |
| 5 | 「ZOMBIE CRAB MEMORIES」ASIA TOURの思い出 | 1 |  |
| 6 | 『地球存在しない説』 (ZUTOMAYO - 地球存在しない説)（Audio Track） | 1 | Radio only |
| 7 | 『胸の煙』(from ｢ROAD GAME『テクノプア』~叢雲のつるぎ~｣) (ZUTOMAYO - One's Mind) | 1 | Radio only |
| 8 | 『ハゼ馳せる果てるまで』MV | 1 |  |
| 9 | 『秒針を噛む』(from ROAD GAME『テクノプア』~叢雲のつるぎ~) ZUTOMAYO - Byoushinwo Kamu | 1 |  |
| 10 | 『TAIDADA』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - TAIDADA) | 1 |  |
| 11 | 『不死身の訓練』 (ZUTOMAYO - Learning How Not to Break)（Audio Track） | 1 |  |
| 12 | 『海馬成長痛』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - Hippocompal Pain) | 1 | Radio only |
| 13 | 『機械油』(from LIVE Blu-ray CLEANING LABO「温れ落ち度」) ZUTOMAYO - Engine Oil | 1 |  |
| 14 | 『正しくなれない』MV（ZUTOMAYO – Can't Be Right） | 1 |  |
| 15 | 『サターン (ろんりー)』(from ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」ZUTOMAYO - SATURN | 1 |  |
| 16 | 『MILABO』MV (ZUTOMAYO – MILABO) | 1 |  |
| 17 | 『猫リセット』MV (ZUTOMAYO – Neko Reset) | 1 |  |
| 18 | Reせんとくん 平城京召喚 | 1 | Radio only |
| 19 | 【TVアニメOP】『ultra魂』MV (ZUTOMAYO – Ultra Soul) | 1 |  |
| 20 | 【TVアニメOP】『ultra魂』MV (ZUTOMAYO – Ultra Soul) | 1 |  |
| 21 | 『ミラーチューン』MV (ZUTOMAYO - MIRROR TUNE) | 1 |  |
| 22 | 『イチジク煙』MV (ZUTOMAYO - Fig Smoke) | 1 |  |
| 23 | 『夏枯れ』Special Movie (ZUTOMAYO - Summer Slack) | 1 |  |
| 24 | 『綺羅キラー (feat. Mori Calliope)』(from ROAD GAME『テクノプア』~叢雲のつるぎ~) ZUTOMAYO - Kira Killer | 1 |  |
| 25 | 『メディアノーチェ(百鬼夜行)』(from「坐・ZOMBIE CRAB LABO」) (ZUTOMAYO - Medianoche(Santa Compaña) | 1 |  |
| 26 | 『あいつら全員同窓会』(from ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」) ZUTOMAYO - Inside Joke | 1 |  |
| 27 | 『暗く黒く（強）』(from 本格中華喫茶・愛のペガサス ~羅武の香辛龍~) （ZUTOMAYO - Darken (Strong)） | 1 |  |
| 28 | 『lowmotion algae』 (ZUTOMAYO - lowmotion algae)（Audio Track） | 1 |  |
| 29 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 30 | 【after movie】「文禍伝雷」奈良・平城京 2026.10.10-11 | 1 |  |
| 31 | ZUTOMAYO レア・グルーヴ集 (Rare Groove + Animation) | <details><summary>13 tracks</summary>1. 花一匁<br>2. 残機<br>3. 猫リセット<br>4. 綺羅キラー (feat. Mori Calliope)<br>5. 馴れ合いサーブ<br>6. あいつら全員同窓会<br>7. 夏枯れ<br>8. 袖のキルト<br>9. 不法侵入<br>10. ばかじゃないのに<br>11. 消えてしまいそうです<br>12. ミラーチューン<br>13. 上辺の私自身なんだよ</details> |  |
| 32 | 『お勉強しといてよ』MV (ZUTOMAYO – STUDY ME) | 1 |  |
| 33 | 『お勉強しといてよ』(from LIVE Blu-ray CLEANING LABO「温れ落ち度」)  ZUTOMAYO – STUDY ME | 1 |  |
| 34 | 『残機』MV (ZUTOMAYO – Time Left) | 1 |  |
| 35 | 『残機』(from ROAD GAME『テクノプア』~叢雲のつるぎ~) ZUTOMAYO – Time Left | 1 |  |
| 36 | 『正義』MV | 1 |  |
| 37 | 『正義』(from やきやきヤンキーツアー＠東京ガーデンシアター2020.11.29)  ZUTOMAYO – Siegi | 1 |  |
| 38 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 39 | 【1 Hour Live Performance】 ｢ZUTOMAYO FACTORY 鷹は飢えても踊り忘れず｣ | <details><summary>12 tracks</summary>1. 序<br>2. 眩しいDNAだけ<br>3. ヒューマノイド<br>4. 勘冴えて悔しいわ<br>5. マイノリティ脈絡<br>6. MC<br>7. ハゼ馳せる果てるまで<br>8. 違う曲にしようよ<br>9. 間奏(JAM SESSION)<br>10. 機械油<br>11. サターン 生弾き語りver<br>12. 正義</details> |  |
| 40 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 41 | 「オンラインライブ NIWA TO NIRA」 | <details><summary>17 tracks</summary>1. 序<br>2. 眩しいDNAだけ<br>3. お勉強しといてよ<br>4. ヒューマノイド<br>5. 下ごしらえ<br>6. マリンブルーの庭園<br>7. 君がいて水になる<br>8. 烤肉(菜<br>9. 彷徨い酔い温度<br>10. いただきます<br>11. 間奏<br>12. MILABO<br>13. MC (小声)<br>14. 秒針を噛む<br>15. 低血ボルト<br>16. マイノリティ脈絡<br>17. 正義</details> | Radio only |
| 42 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 43 | 『虚仮にしてくれ』『嘘じゃない』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - KOKE/Truth in lies) | <details><summary>4 tracks</summary>1. 序（入場）<br>2. 虚仮にしてくれ<br>3. 開会式<br>4. 嘘じゃない</details> | Radio only |
| 44 | 『暗く黒く』MV（ZUTOMAYO – Darken） | 1 |  |
| 45 | 『メディアノーチェ』MV (ZUTOMAYO - Medianoche) | 1 |  |
| 46 | 『TAIDADA』MV (ZUTOMAYO - TAIDADA)【ダンダダン MAD】 | 1 |  |
| 47 | 『あいつら全員同窓会』MV (ZUTOMAYO - Inside Joke) | 1 |  |
| 48 | 『綺羅キラー (feat. Mori Calliope)』MV (ZUTOMAYO – Kira Killer) | 1 |  |
| 49 | 『海馬成長痛』MV (ZUTOMAYO – Hippocampal Pain) | 1 |  |
| 50 | 『クズリ念(肯定)』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAY - KUZURI) | 1 |  |
| 51 | 『JK BOMBER』(from ZUTOMAYO FACTORY「鷹は飢えても踊り忘れず」ZUTOMAYO - JK BOMBER | 1 |  |
| 52 | 『マイノリティ脈絡』(from 本格中華喫茶・愛のペガサス ~羅武の香辛龍~) ZUTOMAYO - Minority Myakuraku | 1 |  |
| 53 | ZTMY TV「Blues in the Closet」About Songwriting (Blues in the Closet) SUB/字幕 | 1 |  |
| 54 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 55 | 【ZUTOMAYO Live Performance】ずっと真夜中でいいのに｡ - ｢ROAD GAME『テクノプア』~叢雲のつるぎ~ (EDIT ver.) | <details><summary>18 tracks</summary>1. 叢雲開幕<br>2. サターン<br>3. MILABO<br>4. 居眠り遠征隊<br>5. 勉強しといてよ<br>6. MC①<br>7. 猫リセット<br>8. 間奏<br>9. ばかじゃないのに<br>10. Dear. Mr 「F」<br>11. ミラーチューン<br>12. 正義<br>13. MC②<br>14. 残機<br>15. 綺羅キラー (feat. Mori Calliope)<br>16. MC③<br>17. あいつら全員同窓会<br>18. 叢雲終幕</details> |  |
| 56 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 57 | 『よもすがら』MV (ZUTOMAYO - yomosugara) | 1 |  |
| 58 | 『形』MV (ZUTOMAYO - Pain Give Form) | 1 |  |
| 59 | 『クリームで会いにいけますか』MV (ZUTOMAYO - CREAM) | 1 |  |
| 60 | 『微熱魔』MV (ZUTOMAYO - Warmthaholic) | 1 |  |
| 61 | 『シェードの埃は延長』MV (ZUTOMAYO - SHADE) | 1 |  |
| 62 | ZTMY TV「海馬成長痛」About Songwriting (Hippocampal Pain) SUB/字幕 | 1 |  |
| 63 | 『クズリ念』MV (ZUTOMAYO – KUZURI) | 1 |  |
| 64 | 『嘘じゃない』MV (ZUTOMAYO – Truth In Lies) | 1 |  |
| 65 | 『サターン(Acoustic ver.)』Lyric Video | 1 |  |
| 66 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 67 | 『勘ぐれい』『馴れ合いサーブ』(from 永遠深夜万博「名巧は愚なるが如し」) (ZUTOMAYO - Hunch Gray / Nareai Serve) | <details><summary>2 tracks</summary>1. 勘ぐれい<br>2. 馴れ合いサーブ</details> | Radio only |
| 68 | 『Spotify “Go Stream” Live』 (ZUTOMAYO – Spotify “Go Stream” Live) | <details><summary>5 tracks</summary>1. 序<br>2. ミラーチューン<br>3. 彷徨い酔い温度<br>4. あいつら全員同窓会<br>5. 終</details> |  |
| 69 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
| 70 | 【ZUTOMAYO Live Performance】ずっと真夜中でいいのに｡ -｢YAKI YAKI YANKEE TOUR 続『名巧は愚なるが如し』」(EDIT ver.) | <details><summary>5 tracks</summary>1. 海馬成長痛<br>2. MILABO<br>3. シェードの埃は延長<br>4. お勉強しといてよ<br>5. 眩しいDNAだけ</details> |  |
| 71 | 『あかねさす頃』MV (ZUTOMAYO - akanesasu) | 1 |  |
