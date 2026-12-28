import base64
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
FACTORY_SCRIPT = REPO_ROOT / "scripts" / "build_youtube_episode.py"
SERIES_BIBLE = REPO_ROOT / "factory" / "series" / "pippa-and-bramble.json"


class TestYouTubeEpisodeFactory(unittest.TestCase):
    def test_openrouter_factory_requests_require_zdr_and_keep_credentials_on_the_api_origin(self):
        from scripts import build_youtube_episode as factory

        with mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "test-key"}), mock.patch.object(
            factory, "OR_BASE", "https://openrouter.ai/api/v1"
        ), mock.patch.object(factory.urllib.request, "urlopen") as urlopen:
            urlopen.return_value.__enter__.return_value.read.return_value = b'{"ok": true}'
            url = f"{factory.OR_BASE}/chat/completions"
            self.assertEqual(factory.http_json(url, {"model": "test"}), {"ok": True})
            request = urlopen.call_args.args[0]
            self.assertEqual(json.loads(request.data)["provider"],
                             {"data_collection": "deny", "zdr": True, "allow_fallbacks": False})
            self.assertEqual(request.unredirected_hdrs["Authorization"], "Bearer test-key")
            self.assertNotIn("Authorization", request.headers)
            self.assertEqual(factory.http_json(f"{factory.OR_BASE}/videos/test"), {"ok": True})
            self.assertIsNone(urlopen.call_args.args[0].data)
            with self.assertRaisesRegex(RuntimeError, "Invalid OpenRouter API URL"):
                factory.http_json("https://other.example/videos/test")
            self.assertEqual(urlopen.call_count, 2)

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
            self.assertTrue(meta["chapters"][0].startswith("00:00 "))
            # Every emitted chapter must be at least 10 seconds after the previous chapter
            chapter_secs = []
            for ch in meta["chapters"]:
                mm, ss = ch.split(" ", 1)[0].split(":")
                chapter_secs.append(int(mm) * 60 + int(ss))
            for a, b in zip(chapter_secs, chapter_secs[1:]):
                self.assertGreaterEqual(b - a, 10)

    def test_apostrophe_title_and_phone_srt_chunking_and_admin_gate(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        # 1. Admin gate strictly allows kllyjsn@gmail.com only
        self.assertEqual(factory.require_factory_admin("KLLYJSN@gmail.com"), "kllyjsn@gmail.com")
        with self.assertRaises(PermissionError):
            factory.require_factory_admin("other-parent@example.com")
        with self.assertRaises(PermissionError):
            factory.require_factory_admin("")

        # 2. Phone-friendly SRT chunking splits 50-word beat into <=11-word cues
        long_text = " ".join(f"word{i}" for i in range(48))
        chunks = factory.split_caption_chunks(long_text)
        self.assertGreaterEqual(len(chunks), 5)
        for chunk in chunks:
            self.assertLessEqual(len(chunk.split()), 11)

        # 3. Title card with apostrophe ("The Lantern Owl's Lost Star") renders cleanly
        with tempfile.TemporaryDirectory() as tmpdir:
            card_mp4 = Path(tmpdir) / "lantern_title.mp4"
            factory.render_card_video(card_mp4, "The Lantern Owl's Lost Star", "Pippa & Bramble · Storybox Studio", 1.5)
            self.assertTrue(card_mp4.exists())
            self.assertGreater(card_mp4.stat().st_size, 1000)

    def test_bridge_upload_uses_compact_jpegs_without_changing_plates(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with tempfile.TemporaryDirectory() as tmpdir:
            first, last = (Path(tmpdir) / name for name in ("first.png", "last.png"))
            for plate, color in ((first, "red"), (last, "blue")):
                subprocess.run(
                    ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", f"color=c={color}:s=1920x1080",
                     "-frames:v", "1", "-threads", "1", str(plate)],
                    check=True,
                )
            original_plates = [first.read_bytes(), last.read_bytes()]
            with mock.patch.object(factory, "http_json", side_effect=[{"id": "job"}, {"status": "failed", "error": "test"}]) as request, \
                 mock.patch.object(factory.time, "sleep"):
                with self.assertRaisesRegex(RuntimeError, r"^Bridge clip b01 failed\.$"):
                    factory.generate_bridge_clip("Visual bible", {"id": "b01"}, {}, first, last, Path(tmpdir) / "bridge.mp4")

            payload = request.call_args_list[0].args[1]
            self.assertLess(len(json.dumps(payload).encode("utf-8")), 8_000_000)
            frames = payload["frame_images"]
            self.assertEqual([frame["frame_type"] for frame in frames], ["first_frame", "last_frame"])
            urls = [frame["image_url"]["url"] for frame in frames]
            self.assertNotEqual(urls[0], urls[1])
            for url in urls:
                self.assertTrue(url.startswith("data:image/jpeg;base64,"))
                jpeg = base64.b64decode(url.split(",", 1)[1], validate=True)
                probe = subprocess.run(
                    ["ffprobe", "-v", "error", "-show_entries", "stream=codec_name,width,height", "-of", "json", "pipe:0"],
                    input=jpeg, capture_output=True, check=True,
                )
                self.assertEqual(json.loads(probe.stdout)["streams"], [{"codec_name": "mjpeg", "width": 1280, "height": 720}])
            self.assertEqual([first.read_bytes(), last.read_bytes()], original_plates)

    def test_bridge_frame_encoding_rejects_empty_output_and_propagates_ffmpeg_errors(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with mock.patch.object(factory.subprocess, "run", return_value=mock.Mock(stdout=b"")):
            with self.assertRaisesRegex(ValueError, "produced no JPEG"):
                factory.bridge_frame_data_url(b"")
        error = subprocess.CalledProcessError(1, "ffmpeg")
        with mock.patch.object(factory.subprocess, "run", side_effect=error):
            with self.assertRaises(subprocess.CalledProcessError):
                factory.bridge_frame_data_url(b"not a PNG")


if __name__ == "__main__":
    unittest.main()
