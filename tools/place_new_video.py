"""Place a pending new video into the radio loop (data.json) from ONE observation.

Usage:  python tools/place_new_video.py YOUTUBE_ID --start 2026-11-23T01:23:45+08:00 [--elapsed 0] [--tol 45] [--dry]
  --start    the moment you saw the new video playing on the radio (ISO time; a trailing Z or +08:00 both work)
  --elapsed  how many seconds of the video had already played at that moment (default 0 = it had just started)
  --tol      accepted error in seconds (default 45: hand-pressed time + player delay)

How it works: the loop is a fixed order, so the start time of a video equals the anchor time plus the summed durations
of the videos before it. For every possible insertion point it predicts when the new video would start and keeps the one
closest to what you observed. It only writes data.json when the best point is within --tol AND clearly better than the
runner-up; otherwise it prints the candidates and changes nothing.
"""
import sys, re, json, datetime as dt
args = sys.argv[1:]
opt = lambda k, dflt=None: next((a.split("=", 1)[1] for a in args if a.startswith(k + "=")), dflt) if any(a.startswith(k + "=") for a in args) else (args[args.index(k) + 1] if k in args else dflt)
yid = next((a for a in args if not a.startswith("--") and (args.index(a) == 0)), None)
start, elapsed, tol, dry = opt("--start"), float(opt("--elapsed", 0)), float(opt("--tol", 45)), "--dry" in args
if not yid or not start: sys.exit(__doc__)
iso = lambda s: dt.datetime.fromisoformat(s.replace("Z", "+00:00")).timestamp()
obs = iso(start) - elapsed
d = json.load(open("data.json", encoding="utf-8"))
pend = json.load(open("new_videos.json", encoding="utf-8")) if __import__("os").path.exists("new_videos.json") else {"items": []}
nv = next((i for i in pend["items"] if i["youtube_id"] == yid), None) or sys.exit(f"{yid} is not in new_videos.json")
dur, vids, L = nv["duration"], d["videos"], d["loop"]
if any(v.get("youtube_id") == yid for v in vids): sys.exit("already in the loop")
a_id, a_ms = d["anchor"]["video_id"], iso(d["anchor"]["start"])
if d["anchor"].get("basis") == "broadcast": a_ms += 15000   # the observation is what a player showed, about 15 s behind the broadcast
cands = []
for k in range(1, len(vids) + 1):                                   # insert before index k (k = len -> at the end); k = 0 equals the end circularly
    order = [None if i == k else vids[i if i < k else i - 1] for i in range(len(vids) + 1)]
    off, t = {}, 0
    for v in order:
        off["new" if v is None else v["id"]] = t; t += dur if v is None else (v.get("radio_duration") or v["duration"] or 0)
    L2 = t
    pred = (off["new"] - off[a_id]) % L2                           # where the new video starts, counted from the anchor video's start
    seen = (obs - a_ms) % L2
    err = min((pred - seen) % L2, (seen - pred) % L2)
    cands.append((err, k, L2))
cands.sort()
name = lambda k: f"#{vids[k - 1]['id']} {vids[k - 1]['title'][:28]}" if k > 0 else "(loop start)"
nxt = lambda k: f"#{vids[k]['id']} {vids[k]['title'][:28]}" if k < len(vids) else "(loop end)"
for err, k, _ in cands[:3]: print(f"error {err:7.1f}s   between  {name(k)}  and  {nxt(k)}")
best, second = cands[0], cands[1]
if best[0] > tol: sys.exit(f"Best error {best[0]:.0f}s is above --tol {tol:.0f}s; nothing changed (wrong time, or this video is not what you saw?).")
if second[0] - best[0] < 20: sys.exit("Two insertion points fit almost equally well; nothing changed. Observe again at a different moment.")
if dry: sys.exit("dry run: nothing written")
k = best[1]
g = re.search(r"『(.+?)』", nv["title"])   # 『song』 in the title is usually the song name; marked as a guess until confirmed
track = {"name": g.group(1), "song": g.group(1), "start": 0, "guess": True} if g else {"name": None, "song": None, "start": 0}   # None = shown as "(unknown)"
new = {"id": max(v["id"] for v in vids) + 1, "title": nv["title"], "group": None, "youtube_id": yid, "duration": dur,
       "tracks": [track], "yt_title": nv["title"]}
where = f"between {name(k)} and {nxt(k)}"   # labels must be computed before the insert
if any(v.get("key") for v in vids):   # the video's permanent number, never used twice
    new["key"] = max([d.get("last_key") or 0] + [v.get("key") or 0 for v in vids + d.get("retired_videos", [])]) + 1
vids.insert(k, new); d["loop"] = L + dur
json.dump(d, open("data.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
pend["items"] = [i for i in pend["items"] if i["youtube_id"] != yid]
json.dump(pend, open("new_videos.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"Placed as #{new['id']} {where}; loop {L} -> {d['loop']} s. Track name: {track['name'] or 'unknown'}{' (guessed from the title)' if track.get('guess') else ''}; confirm it in the edit mode.")
