import base64
import json
import subprocess
import sys
import tempfile
import unittest
import wave
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
FACTORY_SCRIPT = REPO_ROOT / "scripts" / "build_youtube_episode.py"
SERIES_BIBLE = REPO_ROOT / "factory" / "series" / "pippa-and-bramble.json"
MATH_BIBLE = SERIES_BIBLE.with_name("pippa-and-bramble-math-proto.json")
MATH_EPISODE = "ep01b-stepping-stone-pattern"


class TestYouTubeEpisodeFactory(unittest.TestCase):
    def test_long_animation_plays_forward_then_settles_on_final_frame(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with tempfile.TemporaryDirectory() as tmpdir:
            source = Path(tmpdir) / "source.mp4"
            output = Path(tmpdir) / "output.mp4"
            subprocess.run(
                ["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "nullsrc=s=160x90:r=10:d=5",
                 "-vf", "geq=lum='30+3*N':cb=128:cr=128", "-c:v", "libx264", str(source)],
                check=True,
            )
            factory.normalize_beat_animation_segment(source, output, 10.0)
            self.assertAlmostEqual(factory.probe_duration(output), 10.0, delta=1 / 30)
            decoded = subprocess.run(
                ["ffmpeg", "-v", "error", "-i", str(output), "-vf", "scale=2:2",
                 "-pix_fmt", "gray", "-f", "rawvideo", "pipe:1"],
                capture_output=True, check=True,
            )
            values = decoded.stdout[::4]
            self.assertEqual(len(values), 300)
            self.assertGreater(values[210] - values[0], 100)
            self.assertTrue(all(b >= a - 2 for a, b in zip(values, values[1:])))
            self.assertLessEqual(max(values[220:]) - min(values[220:]), 2)
            self.assertEqual(sorted(p.name for p in Path(tmpdir).iterdir()), ["output.mp4", "source.mp4"])

    def test_interactive_screenplay_retries_with_word_shortfall(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        series = factory.load_series(MATH_BIBLE)
        episode = factory.find_episode(series, MATH_EPISODE)

        def response(words, pause=3.0):
            beats = [{"lines": [{"text": "word " * words}]} for _ in range(18)]
            beats[0].update(bridge_to_next=True, bridge_prompt="Move to the next beat.")
            if pause is not None:
                beats[0]["lines"][0]["pause_after"] = pause
            return {"choices": [{"message": {"content": json.dumps({"beats": beats})}}]}

        for first, second, expected_calls in ((38, 38, 1), (34, 38, 2), (34, 34, 2)):
            with self.subTest(first=first, second=second), tempfile.TemporaryDirectory() as tmpdir, \
                 mock.patch.object(factory, "http_json", side_effect=[response(first), response(second)]) as request:
                script_path = Path(tmpdir) / "script.json"
                if second == 34:
                    with self.assertRaisesRegex(RuntimeError, "at least 669 spoken words.*got 612"):
                        factory.generate_episode_script(series, episode, Path(tmpdir), 18, 0, interactive_pauses=True)
                    self.assertFalse(script_path.exists())
                else:
                    script = factory.generate_episode_script(series, episode, Path(tmpdir), 18, 0, interactive_pauses=True)
                    self.assertEqual(len(script["beats"]), 18)
                    self.assertFalse(script["beats"][0]["bridge_to_next"])
                    self.assertEqual(script["beats"][0]["bridge_prompt"], "")
                    self.assertTrue(script_path.is_file())
                self.assertEqual(request.call_count, expected_calls)
                first_messages = request.call_args_list[0].args[1]["messages"]
                self.assertIn("43-53 spoken words per beat", first_messages[0]["content"])
                if expected_calls == 2:
                    retry_messages = request.call_args_list[1].args[1]["messages"]
                    self.assertIn("57 short of the 669 minimum", retry_messages[-1]["content"])

        for second_pause in (3.0, None):
            with self.subTest(second_pause=second_pause), tempfile.TemporaryDirectory() as tmpdir, \
                 mock.patch.object(factory, "http_json", side_effect=[response(38, 1.9), response(38, second_pause)]) as request:
                if second_pause is None:
                    with self.assertRaisesRegex(RuntimeError, "at least one interactive line"):
                        factory.generate_episode_script(series, episode, Path(tmpdir), 18, 1, interactive_pauses=True)
                    self.assertFalse((Path(tmpdir) / "script.json").exists())
                else:
                    script = factory.generate_episode_script(series, episode, Path(tmpdir), 18, 1, interactive_pauses=True)
                    self.assertEqual(script["beats"][0]["lines"][0]["pause_after"], 3.0)
                    self.assertFalse(script["beats"][0]["bridge_to_next"])
                retry_messages = request.call_args_list[1].args[1]["messages"]
                self.assertIn('at least one interactive question line', retry_messages[-1]["content"])

    def test_short_screenplay_prompt_and_learn_cache(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        series = factory.load_series(MATH_BIBLE)
        episode = factory.find_episode(series, MATH_EPISODE)
        beats = [{"lines": [{"text": "word " * 12}]} for _ in range(18)]
        response = {"choices": [{"message": {"content": json.dumps({"beats": beats})}}]}
        with tempfile.TemporaryDirectory() as tmpdir, mock.patch.object(factory, "http_json", return_value=response) as request:
            path = Path(tmpdir)
            first = factory.generate_episode_script(series, episode, path, 18, 0, target_minutes=1.0)
            self.assertIn("12-22 spoken words per beat", request.call_args.args[1]["messages"][0]["content"])
            self.assertEqual(first, factory.generate_episode_script(series, episode, path, 18, 0, target_minutes=1.0))
            self.assertEqual(request.call_count, 1)
            changed = {**episode, "learn": {"topic": "shapes"}}
            refreshed = factory.generate_episode_script(series, changed, path, 18, 0, target_minutes=1.0)
            self.assertEqual(request.call_count, 2)
            self.assertNotEqual(first["_meta"]["bible_hash"], refreshed["_meta"]["bible_hash"])

    def test_screenplay_prompt_uses_series_age_cast_and_thumbnail_direction(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        beats = [{"lines": [{"text": "word " * 130}]}]
        response = {"choices": [{"message": {"content": json.dumps({"beats": beats})}}]}
        cases = [
            (SERIES_BIBLE, "ep01-red-paper-boat", "3-8", ["narrator", "pippa", "friend"]),
            (SERIES_BIBLE.with_name("otis-and-clover.json"), "ep01-acorn-cups-tea", "2-3", ["narrator", "otis", "clover"]),
        ]
        for bible, episode_id, age_band, speakers in cases:
            with self.subTest(bible=bible.name), tempfile.TemporaryDirectory() as tmpdir, \
                 mock.patch.object(factory, "http_json", return_value=response) as request:
                path = Path(tmpdir)
                series = factory.load_series(bible)
                episode = factory.find_episode(series, episode_id)
                first = factory.generate_episode_script(series, episode, path, 1, 0, target_minutes=1)
                prompt = request.call_args.args[1]["messages"][0]["content"]
                self.assertIn(f"children ages {age_band}.", prompt)
                self.assertIn(f'`"speaker"` in `{json.dumps(speakers)}`', prompt)
                self.assertIn(f"hero frame for {series['series_title']} using the Visual Bible", prompt)
                self.assertIn(series["visual_bible"], prompt)
                self.assertNotIn("Thumbnail art direction:", prompt)
                if bible != SERIES_BIBLE:
                    self.assertNotIn("Pippa", prompt)

                with_guidance = {**series, "thumbnail_guidance": "Keep the cups fully in view."}
                second = factory.generate_episode_script(with_guidance, episode, path, 1, 0, target_minutes=1)
                prompt = request.call_args.args[1]["messages"][0]["content"]
                self.assertIn("Thumbnail art direction: Keep the cups fully in view.", prompt)
                self.assertNotEqual(first["_meta"]["bible_hash"], second["_meta"]["bible_hash"])

                new_cast = {**with_guidance, "voices": {"teller": series["voices"]["narrator"]}}
                third = factory.generate_episode_script(new_cast, episode, path, 1, 0, target_minutes=1)
                prompt = request.call_args.args[1]["messages"][0]["content"]
                self.assertIn('`"speaker"` in `["teller"]`', prompt)
                self.assertIn('"speaker": "teller"', prompt)
                self.assertNotEqual(second["_meta"]["bible_hash"], third["_meta"]["bible_hash"])
                self.assertEqual(request.call_count, 3)

    def test_screenplay_prompt_defaults_to_legacy_speakers_without_voices(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        series = factory.load_series(SERIES_BIBLE)
        episode = factory.find_episode(series, "ep01-red-paper-boat")
        del series["voices"]
        beats = [{"lines": [{"speaker": "narrator", "text": "word " * 130}]}]
        response = {"choices": [{"message": {"content": json.dumps({"beats": beats})}}]}
        for label, bible in (("missing", series), ("empty", {**series, "voices": {}})):
            with self.subTest(voices=label), tempfile.TemporaryDirectory() as tmpdir, \
                 mock.patch.object(factory, "http_json", return_value=response) as request:
                factory.generate_episode_script(bible, episode, Path(tmpdir), 1, 0, target_minutes=1)
                prompt = request.call_args.args[1]["messages"][0]["content"]
                self.assertIn('`"speaker"` in `["narrator", "pippa", "friend"]`', prompt)
                self.assertIn('"speaker": "narrator"', prompt)

    def test_math_dry_run_includes_all_beat_animations_and_runtime_override(self):
        command = [sys.executable, str(FACTORY_SCRIPT), "--series", str(MATH_BIBLE), "--episode", MATH_EPISODE, "--dry-run"]
        proc = subprocess.run(command + ["--animate-all-beats", "--target-minutes", "5.25"], capture_output=True, text=True, check=True)
        plan = json.loads(proc.stdout)
        budget = plan["budget"]
        self.assertEqual(plan["target_minutes"], 5.25)
        self.assertEqual(budget["beat_animations"], 18)
        self.assertEqual(budget["bridges"], 0)
        self.assertAlmostEqual(budget["beat_animations_usd"], 1.80)
        self.assertAlmostEqual(
            budget["estimated_total_usd"],
            sum(budget[key] for key in ("script_usd", "art_usd", "tts_usd", "beat_animations_usd")),
        )
        invalid = subprocess.run(command + ["--target-minutes", "nan"], capture_output=True, text=True)
        self.assertEqual(invalid.returncode, 2)
        self.assertIn("positive, finite", invalid.stderr)

    def test_math_smoke_test_animates_each_beat_and_writes_review_assets(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            proc = subprocess.run(
                [
                    sys.executable, str(FACTORY_SCRIPT), "--series", str(MATH_BIBLE), "--episode", MATH_EPISODE,
                    "--smoke-test", "--animate-all-beats", "--interactive-pauses", "--foley", "--out", tmpdir,
                ],
                capture_output=True, text=True, check=True,
            )
            result = json.loads(proc.stdout)
            self.assertEqual(result["beat_count"], 4)
            self.assertEqual(result["beat_animation_count"], result["beat_count"])
            self.assertEqual(result["bridge_count"], 0)
            self.assertAlmostEqual(result["duration_sec"], 26.5, delta=0.15)
            video = Path(result["video_path"])
            self.assertEqual(len(list((video.parent / "render").glob("beat_*_anim.mp4"))), 4)
            self.assertFalse(list((video.parent / "render").glob("beat_*_wc.mp4")))
            self.assertIn("00:00:08,500 --> 00:00:12,000", Path(result["srt_path"]).read_text())
            self.assertTrue((video.parent / "audio" / "foley_master.wav").is_file())
            learn = json.loads(Path(result["learn_metadata_path"]).read_text())
            self.assertIn("How many stepping stones?", learn["transcript"])
            probe = subprocess.run(
                ["ffprobe", "-v", "error", "-show_entries", "stream=width,height",
                 "-of", "csv=p=0", result["contact_sheet_path"]],
                capture_output=True, text=True, check=True,
            )
            self.assertEqual(probe.stdout.strip(), "1320,196")

    def test_per_line_pauses_insert_silence_and_move_caption_cues(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with tempfile.TemporaryDirectory() as tmpdir:
            path = Path(tmpdir)
            line, combined, captions = (path / name for name in ("line.wav", "combined.wav", "captions.srt"))
            factory.write_silence_wav(line, 1.0)
            timings = [
                {"text": "How many?", "duration": 1.0, "pause_after": 3.0},
                {"text": "One.", "duration": 1.0},
                {"text": "Two.", "duration": 1.0},
            ]
            self.assertAlmostEqual(factory.concat_wavs_with_pauses([line] * 3, combined, timings), 6.45)
            self.assertEqual([line["pause_after"] for line in timings], [3.0, 0.45, 0.0])
            factory.write_srt(captions, [{"start": 0, "end": 6.45, "line_timings": timings}])
            self.assertIn("00:00:04,000 --> 00:00:05,000", captions.read_text())
            self.assertEqual(factory.concat_wavs_with_pauses([], combined, []), 0.0)
            for invalid in (-1, float("inf")):
                with self.assertRaises(ValueError):
                    factory.concat_wavs_with_pauses([line], combined, [{"pause_after": invalid}])

    def test_foley_is_soft_and_confined_to_beat_windows(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with tempfile.TemporaryDirectory() as tmpdir:
            out = Path(tmpdir) / "foley.wav"
            cues = factory.FOLEY_CUES
            duration = len(cues) + 2
            factory.synthesize_foley_wav(
                out, duration, [{"start": i, "end": i + 1, "foley": cue} for i, cue in enumerate(cues, 1)]
            )
            with wave.open(str(out)) as wav:
                rate = wav.getframerate()
                self.assertEqual(wav.getnframes(), duration * rate)
                self.assertEqual(wav.readframes(rate), bytes(rate * 4))
                for cue in cues:
                    self.assertEqual(any(wav.readframes(rate)), cue != "none")
                self.assertEqual(wav.readframes(rate), bytes(rate * 4))
            factory.synthesize_foley_wav(out, 1, [])
            with wave.open(str(out)) as wav:
                self.assertFalse(any(wav.readframes(wav.getnframes())))

    def test_contact_sheet_rejects_an_empty_plate_list(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with tempfile.TemporaryDirectory() as tmpdir:
            with self.assertRaisesRegex(ValueError, "at least one plate"):
                factory.render_contact_sheet([], Path(tmpdir) / "sheet.png")

    def test_beat_animation_submits_only_first_frame_and_focal_motion(self):
        sys.path.insert(0, str(REPO_ROOT / "scripts"))
        import build_youtube_episode as factory

        with tempfile.TemporaryDirectory() as tmpdir:
            plate = Path(tmpdir) / "plate.png"
            path = Path(tmpdir) / "animations" / "beat_01_anim.mp4"
            plate.write_bytes(b"plate")
            with mock.patch.object(factory, "bridge_frame_data_url", return_value="data:image/jpeg;base64,plate"), \
                 mock.patch.object(factory, "http_json", side_effect=[{"id": "job"}, {"status": "failed", "error": "test"}]) as request, \
                 mock.patch.object(factory.time, "sleep"):
                with self.assertRaisesRegex(RuntimeError, "Beat animation beat_01_anim.mp4 failed: test"):
                    factory.generate_beat_animation("Visual bible", {"motion_prompt": "A ripple widens."}, plate, path)
            payload = request.call_args_list[0].args[1]
            self.assertEqual(payload["duration"], 5)
            self.assertFalse(payload["generate_audio"])
            self.assertIn("A ripple widens.", payload["prompt"])
            self.assertEqual([frame["frame_type"] for frame in payload["frame_images"]], ["first_frame"])
            self.assertFalse(path.with_suffix(".pending.json").exists())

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
                with self.assertRaisesRegex(RuntimeError, "Bridge clip b01 failed: test"):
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
