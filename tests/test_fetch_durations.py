"""Exercise the production refresh script with isolated files and no network."""
import contextlib
import datetime as dt
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit


ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "fetch_durations.py"
UTC = dt.timezone.utc


class RefreshTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(contextlib.chdir(temp.name))
        self.path = Path("data.json")
        self.video = dict(id=1, title="Example", yt_title="Example", youtube_id="v1",
                          duration=60, tracks=[dict(name="Example", start=0)])
        self.data = dict(fetched_at="2026-11-19T11:56:03+00:00", videos=[self.video],
                         known_songs=["あかねさす頃"], loop=60)
        self.omit = set()
        self.duration = "PT1M"
        self.upload_durations = {}
        self.failure = None
        self.uploads = ["v1"]
        self.batches = []

    def response(self, url):
        parsed = urlsplit(url)
        endpoint = parsed.path.split("/")[-1]
        query = parse_qs(parsed.query)
        part = query["part"][0]
        if endpoint == self.failure or part == self.failure:
            raise HTTPError("mock", 403, "test failure", {}, None)
        if endpoint == "playlistItems":
            items = [dict(snippet=dict(resourceId=dict(videoId=k), title="Example" if k == "v1" else k))
                     for k in self.uploads]
        elif endpoint == "videos" and part == "snippet":
            items = [dict(snippet=dict(channelId="UCexample"))]
        elif endpoint == "videos":
            ids = query["id"][0].split(",")
            self.batches.append(ids)
            items = [dict(id=k, contentDetails=dict(duration=self.upload_durations.get(k, self.duration)),
                          snippet=dict(title="Example", description="")) for k in ids if k not in self.omit]
        elif endpoint == "commentThreads":
            items = []
        else:
            self.fail(f"Unexpected endpoint {endpoint}")
        return io.StringIO(json.dumps(dict(items=items)))

    def refresh(self):
        with patch.dict("os.environ", {"YT_API_KEY": "offline", "ZTMY_LANG": "en"}), \
             patch("sys.argv", [str(SCRIPT), "--nosearch"]), \
             patch("urllib.request.urlopen", side_effect=self.response), \
             contextlib.redirect_stdout(io.StringIO()):
            runpy.run_path(str(SCRIPT), run_name="__main__")

    def success(self):
        self.path.write_text(json.dumps(self.data), encoding="utf-8")
        start = dt.datetime.now(UTC).replace(microsecond=0)
        self.refresh()
        new = json.loads(self.path.read_text(encoding="utf-8"))
        stamp = dt.datetime.fromisoformat(new["fetched_at"])
        self.assertEqual(stamp.utcoffset(), dt.timedelta(0))
        self.assertLessEqual(start, stamp)
        self.assertLessEqual(stamp, dt.datetime.now(UTC))
        return new

    def rejected(self):
        self.path.write_text(json.dumps(self.data), encoding="utf-8")
        original = self.path.read_bytes()
        with self.assertRaises((SystemExit, HTTPError)):
            self.refresh()
        self.assertEqual(original, self.path.read_bytes())

    def test_unchanged_content_refreshes_only_timestamp(self):
        new = self.success()
        self.assertEqual(new, dict(self.data, fetched_at=new["fetched_at"]))

    def test_changed_duration_and_absent_timestamp(self):
        del self.data["fetched_at"]
        self.duration = "PT1M2S"
        self.assertEqual(self.success()["videos"][0]["duration"], 62)

    def test_manual_entries_and_duplicate_ids(self):
        self.data["videos"].extend([
            dict(self.video, id=2, manual=True, duration=70),
            dict(self.video, id=3, manual=True, youtube_id=None, duration=80),
        ])
        self.data["loop"] = 210
        self.assertEqual(self.success()["videos"], self.data["videos"])
        self.assertEqual(self.batches, [["v1"]])

    def test_incomplete_second_batch_even_with_cached_durations(self):
        self.data["videos"] = [dict(self.video, id=i, youtube_id=f"v{i:02}", manual=True)
                               for i in range(1, 52)]
        self.omit.add("v51")
        self.rejected()
        self.assertEqual(list(map(len, self.batches)), [50, 1])

    def test_bad_duration_even_with_manual_override(self):
        self.video["manual"] = True
        for self.duration in ["PT0S", "PT1Mjunk", "P", "P0D", None]:
            with self.subTest(duration=self.duration):
                self.rejected()

    def test_empty_uploads(self):
        self.uploads = []
        self.rejected()

    def test_unmatched_public_entry(self):
        self.video.update(title="Missing", youtube_id=None)
        self.rejected()

    def test_manual_entry_missing_duration(self):
        self.data["videos"].append(dict(self.video, id=2, manual=True, youtube_id=None, duration=None))
        self.rejected()

    def test_api_errors(self):
        for self.failure in ["snippet", "playlistItems", "contentDetails,snippet"]:
            with self.subTest(failure=self.failure):
                self.rejected()

    def test_comment_http_failure(self):
        self.video["tracks"].append(dict(name="Second", start=None))
        self.failure = "commentThreads"
        self.rejected()

    def test_premiere_retried_after_duration_becomes_available(self):
        seen = Path("seen_uploads.json")
        pending = Path("new_videos.json")
        seen.write_text('["v1", "old"]', encoding="utf-8")
        self.uploads.extend(["premiere", "ready"])
        self.duration = "PT1M2S"
        self.upload_durations = {"premiere": "P0D", "ready": "PT15S"}

        def rows():
            return [(i["youtube_id"], i["duration"])
                    for i in json.loads(pending.read_text(encoding="utf-8"))["items"]]

        refreshed = self.success()
        self.assertEqual(refreshed["videos"][0]["duration"], 62)
        self.assertNotEqual(refreshed["fetched_at"], self.data["fetched_at"])
        self.assertEqual(rows(), [("ready", 15)])
        self.assertEqual(json.loads(seen.read_text(encoding="utf-8")), ["old", "ready", "v1"])
        self.batches.clear()
        self.upload_durations["premiere"] = "PT1H2M3S"
        self.refresh()
        self.assertEqual(self.batches, [["v1"], ["premiere"]])
        self.assertEqual(rows(), [("ready", 15), ("premiere", 3723)])
        self.assertEqual(json.loads(seen.read_text(encoding="utf-8")), ["old", "premiere", "ready", "v1"])

    def test_invalid_new_durations_are_not_seen(self):
        seen = Path("seen_uploads.json")
        seen.write_text('["v1"]', encoding="utf-8")
        self.upload_durations = dict(a=None, b="PT", c="PT0S", d="PT1Mjunk", e="", f=15)
        self.uploads.extend(self.upload_durations)
        self.success()
        self.assertEqual(json.loads(seen.read_text(encoding="utf-8")), ["v1"])
        self.assertEqual(json.loads(Path("new_videos.json").read_text(encoding="utf-8"))["items"], [])

    def test_late_upload_failure_cannot_stamp_or_mark_seen(self):
        self.uploads.append("new")
        seen = Path("seen_uploads.json")
        seen.write_text('["v1"]', encoding="utf-8")
        for self.failure in ["contentDetails", None]:
            with self.subTest(failure=self.failure):
                self.omit.add("new")
                self.rejected()
                self.assertEqual(seen.read_text(encoding="utf-8"), '["v1"]')


if __name__ == "__main__":
    unittest.main()
