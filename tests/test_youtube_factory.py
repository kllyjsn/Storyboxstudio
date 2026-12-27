import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
FACTORY_SCRIPT = REPO_ROOT / "scripts" / "build_youtube_episode.py"
SERIES_BIBLE = REPO_ROOT / "factory" / "series" / "pippa-and-bramble.json"


class TestYouTubeEpisodeFactory(unittest.TestCase):
    def test_series_bible_has_five_original_episodes_and_cast(self):
        bible = json.loads(SERIES_BIBLE.read_text(encoding="utf-8"))
        self.assertEqual(bible["series_id"], "pippa-and-bramble")
        self.assertTrue(bible["made_for_kids"])
        self.assertGreaterEqual(len(bible["visual_bible"]), 100)
        self.assertIn("narrator", bible["voices"])
        self.assertIn("pippa", bible["voices"])
        self.assertIn("friend", bible["voices"])
        self.assertEqual(len(bible["episodes"]), 5)
        for ep in bible["episodes"]:
            self.assertEqual(len(ep["acts"]), 4)
            self.assertTrue(ep["id"])
            self.assertTrue(ep["title"])

    def test_dry_run_outputs_budget_and_1080p_spec(self):
        proc = subprocess.run(
            [
                sys.executable,
                str(FACTORY_SCRIPT),
                "--series",
                str(SERIES_BIBLE),
                "--episode",
                "ep01-red-paper-boat",
                "--dry-run",
            ],
            capture_output=True,
            text=True,
            check=True,
        )
        plan = json.loads(proc.stdout)
        self.assertEqual(plan["mode"], "dry-run")
        self.assertEqual(plan["output_spec"]["resolution"], "1920x1080")
        self.assertEqual(plan["output_spec"]["fps"], 30)
        self.assertEqual(plan["output_spec"]["loudness"], "-14 LUFS")
        self.assertEqual(plan["budget"]["beats"], 28)
        self.assertEqual(plan["budget"]["bridges"], 10)
        self.assertGreater(plan["budget"]["estimated_total_usd"], 1.5)
        self.assertLess(plan["budget"]["estimated_total_usd"], 3.5)

    def test_smoke_test_renders_1080p_mp4_srt_thumbnail_and_chapters(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            proc = subprocess.run(
                [
                    sys.executable,
                    str(FACTORY_SCRIPT),
                    "--series",
                    str(SERIES_BIBLE),
                    "--episode",
                    "ep01-red-paper-boat",
                    "--smoke-test",
                    "--out",
                    tmpdir,
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            result = json.loads(proc.stdout)
            self.assertEqual(result["mode"], "smoke-test")
            mp4_path = Path(result["video_path"])
            srt_path = Path(result["srt_path"])
            meta_path = Path(result["metadata_path"])
            thumb_path = Path(result["thumbnail_path"])

            self.assertTrue(mp4_path.exists())
            self.assertTrue(srt_path.exists())
            self.assertTrue(meta_path.exists())
            self.assertTrue(thumb_path.exists())

            # Verify 1080p H.264 video + AAC audio with ffprobe
            probe = subprocess.run(
                [
                    "ffprobe",
                    "-v",
                    "error",
                    "-show_streams",
                    "-show_format",
                    "-of",
                    "json",
                    str(mp4_path),
                ],
                capture_output=True,
                text=True,
                check=True,
            )
            info = json.loads(probe.stdout)
            vstreams = [s for s in info["streams"] if s["codec_type"] == "video"]
            astreams = [s for s in info["streams"] if s["codec_type"] == "audio"]
            self.assertEqual(len(vstreams), 1)
            self.assertEqual(len(astreams), 1)
            self.assertEqual(vstreams[0]["width"], 1920)
            self.assertEqual(vstreams[0]["height"], 1080)
            self.assertEqual(vstreams[0]["codec_name"], "h264")
            self.assertEqual(astreams[0]["codec_name"], "aac")
            self.assertGreater(float(info["format"]["duration"]), 15.0)

            # Verify SRT captions and YouTube metadata chapters
            srt_text = srt_path.read_text(encoding="utf-8")
            self.assertIn("-->", srt_text)
            self.assertIn("Scene 1 of The Red Paper Boat of Willow Creek.", srt_text)

            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            self.assertTrue(meta["made_for_kids"])
            self.assertTrue(any(c.startswith("00:00 ") for c in meta["chapters"]))
            self.assertGreaterEqual(len(meta["chapters"]), 5)


if __name__ == "__main__":
    unittest.main()
