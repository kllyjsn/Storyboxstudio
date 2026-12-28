import importlib.util
import io
import json
import tempfile
import threading
import unittest
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import server

REPO_ROOT = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location(
    "build_youtube_episode", REPO_ROOT / "scripts" / "build_youtube_episode.py"
)
factory = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(factory)

ZDR = {"data_collection": "deny", "zdr": True, "allow_fallbacks": False}
TOKEN = "Bearer sk-containment-test"
EVIL_URLS = (
    "https://evil.example/poll",
    "http://openrouter.ai/api/v1/videos/1",
    "https://openrouter.ai.evil.example/x",
    "https://openrouter.ai@evil.example/x",
    "https://evil.example@openrouter.ai/x",
    "https://openrouter.ai:8443/x",
    "https://cdn.openrouter.ai/x",
    "file:///etc/passwd",
)


class FlaskIllustrationHoldTests(unittest.TestCase):
    def test_flask_config_and_image_endpoints_stay_closed_with_a_key(self):
        client = server.app.test_client()
        with mock.patch.object(server, "OPENROUTER_API_KEY", "test-key"):
            self.assertIs(client.get("/api/config").get_json()["illustrationsEnabled"], False)
            for path in ("/api/illustrate-chapter", "/api/character-portrait"):
                self.assertIn(client.post(path, json={}).status_code, (404, 405))


class FactoryBearerTokenTests(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "sk-containment-test"})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_only_the_openrouter_origin_receives_the_token(self):
        for url in ("https://openrouter.ai/api/v1/videos/1", "https://openrouter.ai:443/x"):
            self.assertEqual(factory.openrouter_request(url).get_header("Authorization"), TOKEN, url)
        for url in EVIL_URLS:
            self.assertFalse(factory.openrouter_request(url).has_header("Authorization"), url)

    def test_json_calls_to_other_origins_are_refused_before_any_request(self):
        with mock.patch.object(urllib.request, "urlopen") as urlopen:
            for url in EVIL_URLS:
                with self.assertRaisesRegex(RuntimeError, "non-allowlisted"):
                    factory.http_json(url)
            urlopen.assert_not_called()

    def test_redirects_never_carry_the_token(self):
        seen = []

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                seen.append((self.path, self.headers.get("Authorization")))
                if self.path == "/start":
                    self.send_response(302)
                    self.send_header("Location", f"http://localhost:{self.server.server_port}/elsewhere")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(b"{}")

            def log_message(self, *args):
                pass

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)
        base = f"http://127.0.0.1:{httpd.server_port}"
        with mock.patch.object(factory, "OR_BASE", base), mock.patch.dict("os.environ", {"no_proxy": "*"}):
            factory.http_json(f"{base}/start")
        self.assertEqual(seen, [("/start", TOKEN), ("/elsewhere", None)])


class FactoryProviderCallTests(unittest.TestCase):
    def setUp(self):
        patcher = mock.patch.dict("os.environ", {"OPENROUTER_API_KEY": "sk-containment-test"})
        patcher.start()
        self.addCleanup(patcher.stop)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.requests = []

    def fake_urlopen(self, responses):
        def urlopen(req, timeout=None):
            self.requests.append(req)
            body = responses.pop(0)
            return io.BytesIO(body if isinstance(body, bytes) else json.dumps(body).encode())

        return mock.patch.object(urllib.request, "urlopen", urlopen)

    def sent_providers(self):
        return [json.loads(req.data)["provider"] for req in self.requests if req.data]

    def run_bridge(self, responses):
        first, last = self.tmp / "a.png", self.tmp / "b.png"
        first.write_bytes(b"first")
        last.write_bytes(b"last")
        with self.fake_urlopen(responses), mock.patch.object(factory.time, "sleep"), mock.patch.object(
            factory, "bridge_frame_data_url", return_value="data:image/png;base64,"
        ), mock.patch.object(factory, "probe_duration", return_value=5.0):
            factory.generate_bridge_clip("bible", {"id": "b1"}, {}, first, last, self.tmp / "out.mp4")

    def test_video_download_from_another_origin_is_fetched_without_the_token(self):
        self.run_bridge(
            [
                {"id": "job1", "polling_url": "/api/v1/videos/job1"},
                {"status": "completed", "unsigned_urls": ["https://cdn.example/clip.mp4"]},
                b"video",
            ]
        )
        submit, poll, download = self.requests
        self.assertEqual(submit.get_header("Authorization"), TOKEN)
        self.assertEqual(poll.get_header("Authorization"), TOKEN)
        self.assertFalse(download.has_header("Authorization"))
        self.assertEqual(self.sent_providers(), [ZDR])

    def test_hostile_polling_url_fails_closed(self):
        with self.assertRaisesRegex(RuntimeError, "non-allowlisted"):
            self.run_bridge([{"id": "job1", "polling_url": "https://evil.example/poll"}])
        self.assertEqual(len(self.requests), 1)

    def test_non_https_download_url_is_refused(self):
        with self.assertRaisesRegex(RuntimeError, "non-HTTPS"):
            self.run_bridge(
                [
                    {"id": "job1", "polling_url": "/api/v1/videos/job1"},
                    {"status": "completed", "unsigned_urls": ["file:///etc/passwd"]},
                ]
            )
        self.assertEqual(len(self.requests), 2)

    def test_speech_call_sends_zdr_flags(self):
        def fake_ffmpeg(cmd, **kwargs):
            Path(cmd[-1]).write_bytes(b"wav")

        with self.fake_urlopen([b"wav"]), mock.patch.object(factory.subprocess, "run", fake_ffmpeg):
            factory.synthesize_tts_line("Hello", {}, self.tmp / "line.wav")
        self.assertEqual(self.sent_providers(), [ZDR])
        self.assertEqual(self.requests[0].get_header("Authorization"), TOKEN)

    def test_every_openrouter_post_declares_the_zdr_provider(self):
        source = (REPO_ROOT / "scripts" / "build_youtube_episode.py").read_text(encoding="utf-8")
        self.assertEqual(factory.OR_PROVIDER, ZDR)
        posts = sum(source.count(f'f"{{OR_BASE}}/{path}"') for path in ("chat/completions", "images", "audio/speech"))
        posts += source.count('f"{OR_BASE}/videos",')
        self.assertEqual(posts, 4)
        self.assertEqual(source.count('"provider": OR_PROVIDER'), posts)


if __name__ == "__main__":
    unittest.main()
