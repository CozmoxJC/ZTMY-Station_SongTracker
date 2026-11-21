"""Experiment: can the YouTube API tell which video the Station is playing right now?
Usage:  set YT_API_KEY=your_key
        python probe_station.py            look once
        python probe_station.py --watch    query every 30 s; print and log to station_log.csv whenever the title/description changes
Add --lang=zh-TW or --lang=ja (or set ZTMY_LANG) to change the message language.
(Each query costs about 1 quota unit; --watch for a whole day is about 2,880 units, within the 10,000 free daily quota.)
Result of the experiment: the title and description are static, so the API cannot reveal the current video."""
import os, sys, json, time, csv, datetime, urllib.request, urllib.parse

MSG = {
    "en": {"need_key": "Please set the YT_API_KEY environment variable", "title": "Title:", "desc": "Description (first 400 chars):", "fail": "Query failed:"},
    "zh-TW": {"need_key": "請先設定環境變數 YT_API_KEY", "title": "標題:", "desc": "說明欄(前 400 字):", "fail": "查詢失敗:"},
    "ja": {"need_key": "環境変数 YT_API_KEY を設定してください", "title": "タイトル:", "desc": "概要欄（先頭400文字）:", "fail": "取得に失敗:"},
}
LANG = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--lang=")), os.environ.get("ZTMY_LANG", "en"))
msg = lambda k: MSG.get(LANG, MSG["en"])[k]
KEY = os.environ.get("YT_API_KEY") or sys.exit(msg("need_key"))
VID = "2zKW4oyYVZM"
def get():
    q = urllib.parse.urlencode({"part": "snippet,liveStreamingDetails,contentDetails", "id": VID, "key": KEY})
    with urllib.request.urlopen("https://www.googleapis.com/youtube/v3/videos?" + q) as r:
        return json.load(r)["items"][0]
def line(it):
    sn = it["snippet"]
    return sn["title"], sn["description"].strip().splitlines()[0][:120] if sn["description"].strip() else ""
if "--watch" not in sys.argv:
    it = get(); sn = it["snippet"]
    print(msg("title"), sn["title"]); print(msg("desc"), sn["description"][:400])
    print("liveBroadcastContent:", sn.get("liveBroadcastContent")); print("liveStreamingDetails:", it.get("liveStreamingDetails"))
    print("duration:", it.get("contentDetails", {}).get("duration"))
else:
    last = None
    with open("station_log.csv", "a", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        while True:
            try:
                cur = line(get())
                if cur != last:
                    t = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
                    print(t, *cur); w.writerow([t, *cur]); fh.flush(); last = cur
            except Exception as e: print(msg("fail"), e)
            time.sleep(30)
