"""實驗：YouTube API 讀不讀得到「Station 現在播的是哪一支」？
用法:  set YT_API_KEY=你的金鑰
       python probe_station.py            看一次
       python probe_station.py --watch    每 30 秒查一次，標題/說明欄有變化就印出並存到 station_log.csv
(每次查詢約 1 單位額度；--watch 跑一整天約 2,880 單位，在每日 10,000 的免費額度內)"""
import os, sys, json, time, csv, datetime, urllib.request, urllib.parse
KEY = os.environ.get("YT_API_KEY") or sys.exit("請先設定環境變數 YT_API_KEY")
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
    print("標題:", sn["title"]); print("說明欄(前 400 字):", sn["description"][:400])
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
            except Exception as e: print("查詢失敗:", e)
            time.sleep(30)
