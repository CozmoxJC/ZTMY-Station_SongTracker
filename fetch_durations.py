"""Fills in youtube_id, duration and track starts for every video in data.json using the YouTube Data API v3.
Usage:  set YT_API_KEY=your_key  then  python fetch_durations.py   (add --nosearch to skip searching and save quota)
Standard library only. Quota: about 20-30 units for the basics; about 100 units per unmatched video when searching (10,000 free per day).
Videos that cannot be found: put {"video id number": "YouTube video ID"} in overrides.json and run again."""
import os, re, json, datetime, sys, unicodedata, difflib, urllib.request, urllib.parse, urllib.error
from pathlib import Path
# Message language: --lang=en (default) | --lang=zh-TW | --lang=zh-CN | --lang=ja | --lang=ko, or set the ZTMY_LANG environment variable.
LANG = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--lang=")), os.environ.get("ZTMY_LANG", "en"))
MSG = {
    'en': {'new_found': 'New channel videos: {n} (pending, not added to the radio timeline)', 'new_base': 'First run: remembered {n} existing channel videos as the baseline (no alert)', 'new_row': 'New: {t}  https://youtu.be/{v}', 'need_key': 'Please set the YT_API_KEY environment variable', 'uploads': 'Public videos on the channel: {n}', 'search_fail': 'Search failed:', 'fix_applied': 'Applied track fix id={id}: {tracks}', 'known_added': 'Added to known songs:', 'report_item': '=== id={id} {title}\nTracks: {tracks}\nDescription timestamps: {dl}\nPinned-comment timestamps: {cl}\n', 'got': '\nDurations fetched: {n}/{m} videos, current sum {h}h{mi:02d}m{s:02d}s (expected about 11h40m)', 'fuzzy_h': '\n[Approximate matches - please check for wrong pairings]', 'fuzzy_row': '  id={id} ({how}) sheet:{a}\n       YT:{b}', 'contains': 'contains', 'similar': 'similar', 'unmatched_h': '\n[Still not found -> candidates from a channel search (video ID | title); confirm and put them in overrides.json]', 'unmatched_row': '  id={id}  {title}', 'failed_h': '\n[Multi-track videos whose track starts are still missing]', 'failed_row': '  id={id}  {n} tracks  {title}  (see timestamps_report.txt)'},
    'zh-TW': {'new_found': '頻道新影片 {n} 支（待確認，尚未加入電台時間軸）', 'new_base': '第一次執行：已把現有 {n} 支頻道影片記為基準（不提醒）', 'new_row': '新影片：{t}  https://youtu.be/{v}', 'need_key': '請先設定環境變數 YT_API_KEY', 'uploads': '頻道公開影片 {n} 支', 'search_fail': '搜尋失敗:', 'fix_applied': '已套用曲目修正 id={id}: {tracks}', 'known_added': '已補進已知曲目:', 'report_item': '=== id={id} {title}\n曲目: {tracks}\n說明欄時間戳: {dl}\n置頂留言時間戳: {cl}\n', 'got': '\n已取得時長 {n}/{m} 支，目前加總 {h}h{mi:02d}m{s:02d}s (預期約 11h40m)', 'fuzzy_h': '\n[近似比對，請確認有沒有配錯]', 'fuzzy_row': '  id={id} ({how}) 表:{a}\n       YT:{b}', 'contains': '包含', 'similar': '相似', 'unmatched_h': '\n[仍找不到 -> 下列為頻道內搜尋的候選 (影片ID | 標題)，確認後填入 overrides.json]', 'unmatched_row': '  id={id}  {title}', 'failed_h': '\n[多曲影片曲目起點仍未填]', 'failed_row': '  id={id}  曲目{n}首  {title}  (詳見 timestamps_report.txt)'},
    'zh-CN': {'new_found': '频道新视频 {n} 个（待确认，尚未加入电台时间轴）', 'new_base': '第一次运行：已把现有 {n} 个频道视频记为基准（不提醒）', 'new_row': '新视频：{t}  https://youtu.be/{v}', 'need_key': '请先设置环境变量 YT_API_KEY', 'uploads': '频道公开视频 {n} 个', 'search_fail': '搜索失败:', 'fix_applied': '已应用曲目修正 id={id}: {tracks}', 'known_added': '已补进已知曲目:', 'report_item': '=== id={id} {title}\n曲目: {tracks}\n说明栏时间戳: {dl}\n置顶评论时间戳: {cl}\n', 'got': '\n已获取时长 {n}/{m} 个，当前合计 {h}h{mi:02d}m{s:02d}s (预期约 11h40m)', 'fuzzy_h': '\n[近似匹配，请确认有没有配错]', 'fuzzy_row': '  id={id} ({how}) 表:{a}\n       YT:{b}', 'contains': '包含', 'similar': '相似', 'unmatched_h': '\n[仍然找不到 -> 以下是频道内搜索的候选 (视频ID | 标题)，确认后填入 overrides.json]', 'unmatched_row': '  id={id}  {title}', 'failed_h': '\n[多曲视频的曲目起点仍未填写]', 'failed_row': '  id={id}  {n}首曲目  {title}  (详见 timestamps_report.txt)'},
    'ja': {'new_found': 'チャンネルの新着動画 {n} 本（確認待ち、ラジオのタイムラインには未追加）', 'new_base': '初回実行：既存の {n} 本をベースラインとして記憶しました（通知なし）', 'new_row': '新着：{t}  https://youtu.be/{v}', 'need_key': '環境変数 YT_API_KEY を設定してください', 'uploads': 'チャンネルの公開動画：{n} 本', 'search_fail': '検索に失敗：', 'fix_applied': '曲リスト修正を適用 id={id}: {tracks}', 'known_added': '既知曲に追加：', 'report_item': '=== id={id} {title}\n曲: {tracks}\n概要欄のタイムスタンプ: {dl}\n固定コメントのタイムスタンプ: {cl}\n', 'got': '\n長さを取得 {n}/{m} 本、現在の合計 {h}h{mi:02d}m{s:02d}s（目安 約11h40m）', 'fuzzy_h': '\n[あいまい一致：組み合わせの誤りがないか確認してください]', 'fuzzy_row': '  id={id} ({how}) シート:{a}\n       YT:{b}', 'contains': '部分一致', 'similar': '類似', 'unmatched_h': '\n[見つからなかった動画 -> チャンネル内検索の候補（動画ID | タイトル）。確認して overrides.json に記入]', 'unmatched_row': '  id={id}  {title}', 'failed_h': '\n[曲の開始位置が未入力の複数曲動画]', 'failed_row': '  id={id}  {n}曲  {title}  (詳細は timestamps_report.txt)'},
    'ko': {'new_found': '채널 새 영상 {n}개 (확인 대기, 라디오 타임라인에 아직 추가되지 않음)', 'new_base': '첫 실행: 기존 채널 영상 {n}개를 기준으로 기억했습니다(알림 없음)', 'new_row': '새 영상: {t}  https://youtu.be/{v}', 'need_key': '환경 변수 YT_API_KEY를 먼저 설정하세요', 'uploads': '채널 공개 영상: {n}개', 'search_fail': '검색 실패:', 'fix_applied': '곡 목록 수정 적용 id={id}: {tracks}', 'known_added': '알려진 곡에 추가:', 'report_item': '=== id={id} {title}\n곡: {tracks}\n설명란 타임스탬프: {dl}\n고정 댓글 타임스탬프: {cl}\n', 'got': '\n길이 가져옴 {n}/{m}개, 현재 합계 {h}h{mi:02d}m{s:02d}s (예상 약 11h40m)', 'fuzzy_h': '\n[유사 일치: 잘못 짝지어진 것이 없는지 확인하세요]', 'fuzzy_row': '  id={id} ({how}) 시트:{a}\n       YT:{b}', 'contains': '포함', 'similar': '유사', 'unmatched_h': '\n[아직 찾지 못함 -> 채널 내 검색 후보 (영상 ID | 제목). 확인 후 overrides.json에 입력하세요]', 'unmatched_row': '  id={id}  {title}', 'failed_h': '\n[곡 시작 시각이 아직 비어 있는 여러 곡 영상]', 'failed_row': '  id={id}  {n}곡  {title}  (자세한 내용은 timestamps_report.txt)'},
}
def msg(key, **kw): return MSG.get(LANG, MSG["en"]).get(key, MSG["en"][key]).format(**kw)
KEY = os.environ.get("YT_API_KEY") or sys.exit(msg("need_key"))
STATION = "2zKW4oyYVZM"
LOOP_SECONDS = 42239   # Loop length in seconds (measured 11:43:59); change this number if it is measured again. Only used when data.json has no "loop".
# Hand-corrected track lists for some videos {video id: [track name, ...]}, applied on every run.
# A track can be written as {"name": "序", "kind": "other"}, meaning the segment is not a song (hidden in "Find a song" by default).
TRACKS_FIX = {   # keyed by the current data.json id (63 = the old #68 before the 2026-12-02 renumbering)
    63: [{"name": "序", "kind": "other"}, "ミラーチューン", "彷徨い酔い温度", "あいつら全員同窓会", {"name": "終", "kind": "other"}],
}
# Songs missing from the known-song list (added to known_songs; "Find a song" groups them under "In both")
KNOWN_ADD = ["あかねさす頃"]
# These names are not songs (kind: other) and are hidden in "Find a song" by default
NON_SONG_NAMES = ["チャリで、来た"]
def api(path, **p):
    p["key"] = KEY
    with urllib.request.urlopen(f"https://www.googleapis.com/youtube/v3/{path}?" + urllib.parse.urlencode(p)) as r:
        return json.load(r)
norm = lambda s: re.sub(r"[\W_]+", "", unicodedata.normalize("NFKC", s).lower())
ratio = lambda a, b: difflib.SequenceMatcher(None, a, b).ratio()
def load_json(p, default):
    try: return json.loads(Path(p).read_text(encoding="utf-8"))
    except FileNotFoundError: return default

d = json.loads(Path("data.json").read_text(encoding="utf-8"))
ov = load_json("overrides.json", {})

ch = api("videos", part="snippet", id=STATION)["items"][0]["snippet"]["channelId"]
uploads, tok, pub = [], None, {}
while True:
    r = api("playlistItems", part="snippet", playlistId="UU" + ch[2:], maxResults=50, **({"pageToken": tok} if tok else {}))
    uploads += [(i["snippet"]["resourceId"]["videoId"], i["snippet"]["title"]) for i in r["items"]]
    pub.update({i["snippet"]["resourceId"]["videoId"]: i["snippet"].get("publishedAt") for i in r["items"]})
    tok = r.get("nextPageToken")
    if not tok: break
print(msg("uploads", n=len(uploads)))
if not uploads:
    sys.exit("Empty channel upload list, data.json was not refreshed.")
un = [(norm(t), vid, t) for vid, t in uploads]
unmatched, fuzzy = [], []
for v in d["videos"]:
    if str(v["id"]) in ov: v["youtube_id"] = ov[str(v["id"])]; continue
    if v.get("manual"): continue
    k = norm(v["title"]); hit = None; how = None
    hit = next((u for u in un if u[0] == k), None)
    if not hit:
        cont = [u for u in un if len(k) >= 4 and (k in u[0] or (len(u[0]) >= 6 and u[0] in k))]
        if cont: hit, how = min(cont, key=lambda u: abs(len(u[0]) - len(k))), "contains"
        else:
            best = max(un, key=lambda u: ratio(k, u[0]))
            if ratio(k, best[0]) >= 0.8: hit, how = best, "similar"
    if hit:
        v["youtube_id"] = hit[1]
        if how: fuzzy.append((v, hit[2], how))
    elif not v.get("youtube_id"): unmatched.append(v)

cands = {}
if "--nosearch" not in sys.argv:
    for v in unmatched[:20]:
        q = re.split(r"[(（]", v["title"])[0].strip()[:60]
        try:
            r = api("search", part="snippet", channelId=ch, q=q, type="video", maxResults=3)
            cands[v["id"]] = [(i["id"]["videoId"], i["snippet"]["title"]) for i in r["items"]]
        except urllib.error.HTTPError as e:
            print(msg("search_fail"), e); break

def duration_seconds(item):
    details = item.get("contentDetails")
    value = details.get("duration") if isinstance(details, dict) else None
    if not isinstance(value, str):
        return None
    match = re.fullmatch(r"PT(?:([0-9]+)H)?(?:([0-9]+)M)?(?:([0-9]+)S)?", value)
    if not match:
        return None
    try:
        h, mi, s = (int(x or 0) for x in match.groups())
    except ValueError:
        return None
    return h * 3600 + mi * 60 + s or None

ids = sorted({v["youtube_id"] for v in d["videos"] if v.get("youtube_id")})
incomplete = not ids or any(not v.get("youtube_id") and not v.get("manual") for v in d["videos"])
info = {}
for i in range(0, len(ids), 50):
    for it in api("videos", part="contentDetails,snippet", id=",".join(ids[i:i+50]))["items"]:
        duration = duration_seconds(it)
        if duration is None or not it["snippet"]["title"].strip():
            continue
        info[it["id"]] = (duration, it["snippet"]["description"], it["snippet"]["title"])
# Cached durations can mask an omitted item in a successful API response.
missing_ids = set(ids) - info.keys()
if missing_ids:
    sys.exit(f"Missing or invalid YouTube details for {len(missing_ids)}/{len(ids)} IDs, data.json was not refreshed.")
TS = re.compile(r"^\W{0,2}((?:\d+:)?\d{1,2}:\d{2})\W{0,2}\s*(.*)$")
def sec(t): return sum(int(x) * 60 ** i for i, x in enumerate(reversed(t.split(":"))))
def ts_lines(text): return [(sec(m.group(1)), m.group(2).strip()) for l in text.splitlines() if (m := TS.match(l.strip()))]
def comment_lines(vid):
    try: r = api("commentThreads", part="snippet", videoId=vid, order="relevance", maxResults=20, textFormat="plainText")
    except urllib.error.HTTPError:
        return None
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
    print(msg("fix_applied", id=v["id"], tracks=[x["name"] for x in new]))
ks = d.setdefault("known_songs", [])
for k in KNOWN_ADD:
    if k.replace(" ", "") not in {x.replace(" ", "") for x in ks}: ks.append(k); print(msg("known_added"), k)
for v in d["videos"]:
    for t in v["tracks"]:
        if t.get("name") in NON_SONG_NAMES: t["kind"] = "other"
failed, rep = [], []
for v in d["videos"]:
    if v.get("youtube_id") in info:
        dur, desc, v["yt_title"] = info[v["youtube_id"]]
        # Keep hand-corrected durations (manual videos, e.g. the radio plays a longer cut than YouTube lists)
        if not (v.get("manual") and v.get("duration")): v["duration"] = dur
        if len(v["tracks"]) == 1: v["tracks"][0]["start"] = 0; continue
        # Never overwrite track starts that are already filled in (they may be hand-corrected)
        if all(t.get("start") is not None for t in v["tracks"]): continue
        dl = ts_lines(desc)
        if assign(v, dl): continue
        cl = comment_lines(v["youtube_id"])
        if cl is None:
            incomplete = True
        if cl and assign(v, cl): continue
        failed.append(v)
        rep.append(msg("report_item", id=v["id"], title=v["title"], tracks=[x["name"] for x in v["tracks"]], dl=dl, cl=cl))
Path("timestamps_report.txt").write_text("\n".join(rep), encoding="utf-8")
# Only set the loop length if missing; never overwrite a value calibrated in the web app.
d.setdefault("loop", LOOP_SECONDS)

# ---- Detect new channel uploads -------------------------------------------------------------
# Only writes new_videos.json / seen_uploads.json. Nothing is shown or sent for them: the observer page uses new_videos.json
# to name candidates (matching length) when it hears a new video on the radio, since most uploads (ads, Shorts) never air. It NEVER touches the radio timeline in data.json:
# where a new video sits in the loop is unknown, so it stays "pending" until tools/place_new_video.py places it.
def save_if_changed(p, obj):
    txt = json.dumps(obj, ensure_ascii=False, indent=1) + "\n"
    try: old = Path(p).read_text(encoding="utf-8")
    except FileNotFoundError: old = None
    if old != txt: Path(p).write_text(txt, encoding="utf-8")
seen = load_json("seen_uploads.json", None)
pend = load_json("new_videos.json", {"items": []})
ignore = set(load_json("ignored_videos.json", []))
known = {v.get("youtube_id") for v in d["videos"]} | {STATION}
items = [i for i in pend["items"] if i["youtube_id"] not in known and i["youtube_id"] not in ignore]
added = [] if seen is None else [vid for vid, _ in uploads if vid not in seen and vid not in known and vid not in ignore and vid not in {i["youtube_id"] for i in items}]
deferred = set()
titles = dict(uploads); new_rows = []
for k in range(0, len(added), 50):
    batch = added[k:k + 50]
    details = api("videos", part="contentDetails", id=",".join(batch))["items"]
    if set(batch) - {it["id"] for it in details}:
        sys.exit("Incomplete new upload details, data.json was not refreshed.")
    for it in details:
        duration = duration_seconds(it)
        if duration is None:
            # Keep premieres unseen until a later refresh returns a usable duration.
            deferred.add(it["id"])
            continue
        new_rows.append({"youtube_id": it["id"], "title": titles.get(it["id"], ""), "published": pub.get(it["id"]), "duration": duration})
items += new_rows
if seen is None: print(msg("new_base", n=len(uploads)))
elif new_rows:
    print(msg("new_found", n=len(new_rows)))
    for r in new_rows: print(msg("new_row", t=r["title"], v=r["youtube_id"]))
tot = round(sum(v["duration"] or 0 for v in d["videos"]))   # hand-calibrated durations can have decimals; the summary prints whole seconds
print(msg("got", n=sum(1 for v in d["videos"] if v["duration"]), m=len(d["videos"]), h=tot // 3600, mi=tot % 3600 // 60, s=tot % 60))
print(msg("fuzzy_h"))
for v, yt, how in fuzzy: print(msg("fuzzy_row", id=v["id"], how=msg(how), a=v["title"][:30], b=yt[:60]))
print(msg("unmatched_h"))
for v in unmatched:
    print(msg("unmatched_row", id=v["id"], title=v["title"][:50]))
    for vid, ytt in cands.get(v["id"], []): print(f"      {vid} | {ytt[:60]}")
print(msg("failed_h"))
for v in failed: print(msg("failed_row", id=v["id"], n=len(v["tracks"]), title=v["title"][:40]))

# Publish the UTC timestamp only after all API requests and validation have finished.
if incomplete or any(not v.get("duration") or v["duration"] < 0 for v in d["videos"]):
    sys.exit("Incomplete refresh, data.json was not updated.")
save_if_changed("new_videos.json", {"items": items})
save_if_changed("seen_uploads.json", sorted(({u[0] for u in uploads} - deferred) | set(seen or [])))
d["fetched_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
with open("data.json", "w", encoding="utf-8") as out:
    json.dump(d, out, ensure_ascii=False, indent=1)
