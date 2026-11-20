"""xlsx -> data.json (一次性轉換；之後直接改 data.json 即可)"""
import re, json, sys, unicodedata
from openpyxl import load_workbook
SRC = sys.argv[1] if len(sys.argv) > 1 else "ZTMY_TV.xlsx"
wb = load_workbook(SRC)
ws, ws2 = wb.worksheets[0], wb.worksheets[1]
known = [r[0].strip() for r in ws2.iter_rows(min_row=2, min_col=2, max_col=2, values_only=True) if r[0]]
FIX = {"勉強しといてよ": "お勉強しといてよ"}

def clean(s):
    s = s.replace("\u200b", "").strip().lstrip("♪").strip()
    return s.replace("『", "").replace("』", "").strip()

def canon(name):
    if not name: return None
    n = re.split(r"\s*(?:\+|\(|（| 生弾き|\s*ver)", name)[0].strip()
    n = FIX.get(n, n)
    for k in known:
        if k.replace(' ', '') == n.replace(' ', ''): return k
    return n

def title_tracks(title):
    m = re.match(r"^(?:【[^】]*】)?((?:『[^』]*』)+)", title)
    if m: return [clean(x) for x in re.findall(r"『([^』]*)』", m.group(1))]
    return None

group_of = {}
for rng in ws.merged_cells.ranges:
    if rng.min_col == 2:
        for r in range(rng.min_row, rng.max_row + 1): group_of[r] = ws.cell(rng.min_row, 2).value
videos = []
for r in range(5, ws.max_row + 1):
    c, d = ws.cell(r, 3).value, ws.cell(r, 4).value
    if c:
        t = c.strip(); first = None
        if "__" in t: t, first = [x.strip() for x in t.split("__", 1)]
        videos.append({"id": len(videos) + 1, "title": t, "group": group_of.get(r), "youtube_id": None,
                       "duration": None, "tracks": [], "_raw": []})
        if first: videos[-1]["_raw"].append(first)
    if d is not None or (c is None and ws.cell(r, 4).value is None and False):
        videos[-1]["_raw"].append(d if d is not None else "")
    elif c is None and any(ws.cell(r, k).value is not None for k in (4,)): pass
for v in videos:
    raw = v.pop("_raw")
    names = [clean(x) for x in raw] if raw else (title_tracks(v["title"]) or [v["title"]])
    if not raw and not title_tracks(v["title"]): v["note"] = "非單曲影片/標題無『』，曲目暫以影片標題代替"
    v["tracks"] = [{"name": n or None, "song": None if v.get("note") else canon(n), "start": None} for n in names]
# 重新確認：D 欄空白但有『』(未知) 的列
json.dump({"anchor": {"video_id": next(v["id"] for v in videos if v["title"].startswith("Reせんとくん")),
                      "start": "2026-11-14T05:09:13+08:00"},
           "videos": videos, "known_songs": known}, open("data.json", "w", encoding="utf-8"),
          ensure_ascii=False, indent=1)
print(len(videos), "videos,", sum(len(v["tracks"]) for v in videos), "tracks,", len(known), "known songs")
