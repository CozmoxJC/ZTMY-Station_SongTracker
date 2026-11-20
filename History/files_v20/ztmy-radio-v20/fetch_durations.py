"""用 YouTube Data API v3 補上 data.json 裡每支影片的 youtube_id、時長、曲目起點。
用法:  set YT_API_KEY=你的key  然後  python fetch_durations.py   (加 --nosearch 可跳過搜尋、省額度)
只用標準函式庫。額度: 基本約 20~30 單位；搜尋每支未找到的影片約 100 單位 (每日免費 10,000)。
找不到的影片: 在 overrides.json 填 {"影片id數字": "YouTube影片ID"} 後重跑。"""
import os, re, json, sys, unicodedata, difflib, datetime, urllib.request, urllib.parse, urllib.error
KEY = os.environ.get("YT_API_KEY") or sys.exit("請先設定環境變數 YT_API_KEY")
STATION = "2zKW4oyYVZM"
LOOP_SECONDS = 42239   # 一輪總長(秒)，實測 11:43:59；之後重新量測就改這個數字
SHORT_WARN_SECONDS = 60   # 時長低於這個秒數就警告「可能抓到縮短版」(網頁與報告共用，改這裡再重跑即可)
# 手動修正某支影片的曲目清單 {影片id: [曲名, ...]}，每次執行都會套用。
# 曲名可寫成 {"name": "序", "kind": "other"}，表示這段不是歌曲(找曲子預設隱藏)。
TRACKS_FIX = {
    68: [{"name": "序", "kind": "other"}, "ミラーチューン", "彷徨い酔い温度", "あいつら全員同窓会", {"name": "終", "kind": "other"}],
}
# 已知曲目清單漏登記的曲子 (會補進 known_songs，找曲子會歸在「兩邊都有」)
KNOWN_ADD = ["あかねさす頃"]
# 這些名稱不算歌曲 (kind: other)，找曲子預設隱藏
NON_SONG_NAMES = ["チャリで、来た"]
def api(path, **p):
    p["key"] = KEY
    with urllib.request.urlopen(f"https://www.googleapis.com/youtube/v3/{path}?" + urllib.parse.urlencode(p)) as r:
        return json.load(r)
norm = lambda s: re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", s).lower())
ratio = lambda a, b: difflib.SequenceMatcher(None, a, b).ratio()
d = json.load(open("data.json", encoding="utf-8"))
try: ov = json.load(open("overrides.json"))
except FileNotFoundError: ov = {}

ch = api("videos", part="snippet", id=STATION)["items"][0]["snippet"]["channelId"]
uploads, tok = [], None
while True:
    r = api("playlistItems", part="snippet", playlistId="UU" + ch[2:], maxResults=50, **({"pageToken": tok} if tok else {}))
    uploads += [(i["snippet"]["resourceId"]["videoId"], i["snippet"]["title"]) for i in r["items"]]
    tok = r.get("nextPageToken")
    if not tok: break
print(f"頻道公開影片 {len(uploads)} 支")
un = [(norm(t), vid, t) for vid, t in uploads]
unmatched, fuzzy, multi, pending = [], [], [], {}
for v in d["videos"]:
    if str(v["id"]) in ov: v["youtube_id"] = ov[str(v["id"])]; continue
    if v.get("manual"): continue
    k = norm(v["title"])
    cl = [u for u in un if u[0] == k]                                   # 標題完全相同
    cl += [u for u in un if u not in cl and len(k) >= 4 and (k in u[0] or (len(u[0]) >= 6 and u[0] in k)) and abs(len(u[0]) - len(k)) <= 40]   # 互相包含
    if not cl:
        best = max(un, key=lambda u: ratio(k, u[0]))
        if ratio(k, best[0]) >= 0.8: cl = [best]
    if cl: pending[v["id"]] = [(u[1], u[2]) for u in cl]
    elif not v.get("youtube_id"): unmatched.append(v)

cands = {}
if "--nosearch" not in sys.argv:
    for v in unmatched[:20]:
        q = re.split(r"[(（]", v["title"])[0].strip()[:60]
        try:
            r = api("search", part="snippet", channelId=ch, q=q, type="video", maxResults=3)
            cands[v["id"]] = [(i["id"]["videoId"], i["snippet"]["title"]) for i in r["items"]]
        except urllib.error.HTTPError as e:
            print("搜尋失敗:", e); break

ids = sorted({v["youtube_id"] for v in d["videos"] if v["youtube_id"]} | {c[0] for cl in pending.values() for c in cl})
info = {}
for i in range(0, len(ids), 50):
    for it in api("videos", part="contentDetails,snippet", id=",".join(ids[i:i+50]))["items"]:
        m = re.match(r"PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", it["contentDetails"]["duration"])
        h, mi, s = (int(x or 0) for x in m.groups())
        info[it["id"]] = (h * 3600 + mi * 60 + s, it["snippet"]["description"], it["snippet"]["title"])
# 同一支影片有多個候選(例如完整版與縮短版)時，選時長最長的，並列在報告裡讓你確認
for v in d["videos"]:
    cl = pending.get(v["id"])
    if not cl: continue
    cl = [c for c in cl if c[0] in info] or cl
    best = max(cl, key=lambda c: info[c[0]][0] if c[0] in info else 0)
    v["youtube_id"] = best[0]
    if len(cl) > 1: multi.append((v, cl, best))
    elif norm(best[1]) != norm(v["title"]): fuzzy.append((v, best[1], "近似"))
TS = re.compile(r"^\W{0,2}((?:\d+:)?\d{1,2}:\d{2})\W{0,2}\s*(.*)$")
def sec(t): return sum(int(x) * 60 ** i for i, x in enumerate(reversed(t.split(":"))))
def ts_lines(text): return [(sec(m.group(1)), m.group(2).strip()) for l in text.splitlines() if (m := TS.match(l.strip()))]
def comment_lines(vid):
    try: r = api("commentThreads", part="snippet", videoId=vid, order="relevance", maxResults=20, textFormat="plainText")
    except urllib.error.HTTPError: return []
    best = []
    for it in r["items"]:
        ls = ts_lines(it["snippet"]["topLevelComment"]["snippet"]["textDisplay"])
        if len(ls) > len(best): best = ls
    return best
def assign(v, lines):
    tr = v["tracks"]
    if len(lines) == len(tr): idx = list(range(len(tr)))
    else:
        idx, j = [], 0
        for t in tr:
            n = norm(t["name"] or "")
            h = next((x for x in range(j, len(lines)) if n and n in norm(lines[x][1])), None)
            if h is None: return False
            idx.append(h); j = h + 1
    for t, x in zip(tr, idx): t["start"] = lines[x][0]
    return True
known = {k.replace(" ", ""): k for k in d.get("known_songs", [])}
for v in d["videos"]:
    fix = TRACKS_FIX.get(v["id"])
    if not fix: continue
    old = {t["name"]: t for t in v["tracks"] if t.get("name")}
    new = []
    for item in fix:
        it = item if isinstance(item, dict) else {"name": item}
        t = dict(old.get(it["name"], {"name": it["name"], "song": None, "start": None}))
        t.update({k: x for k, x in it.items() if k != "name"})
        if it.get("kind") != "other" and not t.get("song"): t["song"] = known.get(it["name"].replace(" ", ""), it["name"])
        new.append(t)
    v["tracks"] = new
    print(f"已套用曲目修正 id={v['id']}: {[t['name'] for t in new]}")
ks = d.setdefault("known_songs", [])
for k in KNOWN_ADD:
    if k.replace(" ", "") not in {x.replace(" ", "") for x in ks}: ks.append(k); print("已補進已知曲目:", k)
for v in d["videos"]:
    for t in v["tracks"]:
        if t.get("name") in NON_SONG_NAMES: t["kind"] = "other"
failed, rep = [], []
for v in d["videos"]:
    if v.get("manual"): continue   # 你手動指定時長的影片，不被 API 覆蓋
    if v["youtube_id"] in info:
        v["duration"], desc, _ = info[v["youtube_id"]]
        v.pop("yt_title", None)   # 不保存 API 的影片標題(減少需定期刷新的 API 資料)
        if len(v["tracks"]) == 1: v["tracks"][0]["start"] = 0; continue
        dl = ts_lines(desc)
        if assign(v, dl): continue
        cl = comment_lines(v["youtube_id"])
        if cl and assign(v, cl): continue
        failed.append(v)
        rep.append(f"=== id={v['id']} {v['title']}\n曲目: {[t['name'] for t in v['tracks']]}\n說明欄時間戳: {dl}\n置頂留言時間戳: {cl}\n")
open("timestamps_report.txt", "w", encoding="utf-8").write("\n".join(rep))
d["loop"] = LOOP_SECONDS
d["short_warn_sec"] = SHORT_WARN_SECONDS
d["fetched_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")   # API 資料更新時間 (YouTube 政策：30 天內要刷新)
json.dump(d, open("data.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
tot = sum(v["duration"] or 0 for v in d["videos"])
print(f"\n已取得時長 {sum(1 for v in d['videos'] if v['duration'])}/{len(d['videos'])} 支，目前加總 {tot//3600}h{tot%3600//60:02d}m{tot%60:02d}s (預期約 11h40m)")
print("\n[近似比對，請確認有沒有配錯]")
for v, t, how in fuzzy: print(f"  id={v['id']} ({how}) 表:{v['title'][:30]}\n       YT:{t[:60]}")
print("\n[同一支影片有多個候選 -> 已自動選時長最長的(✔)；請確認是不是電台播的那一支]")
for v, cl, best in multi:
    print(f"  id={v['id']}  {v['title'][:40]}")
    for c in cl: print(f"     {'✔' if c is best else ' '} {info[c[0]][0]//60}:{info[c[0]][0]%60:02d}  {c[0]} | {c[1][:50]}" if c[0] in info else f"       ?  {c[0]} | {c[1][:50]}")
short = [v for v in d["videos"] if v.get("duration") and v["duration"] < SHORT_WARN_SECONDS and not v.get("manual")]
print(f"\n[時長不到 {SHORT_WARN_SECONDS} 秒 -> 可能抓到縮短版/預告，不是電台播的完整版]")
for v in short: print(f"  id={v['id']}  {v['duration']} 秒  https://youtu.be/{v['youtube_id']}  {v['title'][:40]}")
if short: print("  → 找到正確的影片 ID 後，在 overrides.json 寫入 {\"影片id\": \"YouTube影片ID\"} 再重跑；找不到就到網頁「補資料」取消勾選「只顯示缺資料的」，手動輸入時長。")
print("\n[仍找不到 -> 下列為頻道內搜尋的候選 (影片ID | 標題)，確認後填入 overrides.json]")
for v in unmatched:
    print(f"  id={v['id']}  {v['title'][:50]}")
    for vid, t in cands.get(v["id"], []): print(f"      {vid} | {t[:60]}")
print("\n[多曲影片曲目起點仍未填]")
for v in failed: print(f"  id={v['id']}  曲目{len(v['tracks'])}首  {v['title'][:40]}  (詳見 timestamps_report.txt)")
