import os
import unittest
from unittest.mock import patch

os.environ.setdefault("GEMINI_API_KEY", "")

import server


class StoryboxServerTests(unittest.TestCase):
    def setUp(self):
        server.app.config["TESTING"] = True
        server.request_times.clear()
        self.client = server.app.test_client()
        self.story = {
            "title": "Cloud Friends",
            "chapters": [{"title": "Hello", "text": "A cloud waved."}],
        }

    def test_pages_load(self):
        for path in ("/", "/privacy", "/terms"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            response.close()

    def test_homepage_watercolor_assets_serve(self):
        import json
        from pathlib import Path

        manifest_path = Path(server.BASE_DIR) / "docs" / "art-provenance.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest["status"], "internal_concept_preview_only")
        self.assertFalse(manifest["public_launch_cleared"])
        self.assertEqual(len(manifest["assets"]), 6)

        not_public = self.client.get("/art/provenance.json")
        self.assertEqual(not_public.status_code, 404)
        not_public.close()

        for entry in manifest["assets"]:
            path = "/" + entry["file"].removeprefix("static/")
            with self.subTest(path=path):
                self.assertTrue(entry["model"])
                self.assertTrue(entry["scene_id"])
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertGreater(len(response.data), 1000)
                response.close()

    def test_security_headers_are_present(self):
        response = self.client.get("/")
        self.assertEqual(response.headers["X-Frame-Options"], "DENY")
        self.assertIn("default-src 'self'", response.headers["Content-Security-Policy"])
        response.close()

    def test_story_requires_age(self):
        response = self.client.post(
            "/api/generate-story",
            json={"interests": "friendly dinosaurs", "minutes": 5, "parent_confirmed": True},
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"], "Choose an age range.")

    def test_story_requires_interests(self):
        response = self.client.post(
            "/api/generate-story",
            json={"age": "4-5", "minutes": 5, "parent_confirmed": True},
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"], "Add at least one interest or story idea.")

    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch.object(server, "GEMINI_API_KEY", "")
    @patch.object(server, "demo_story")
    def test_generation_requires_boolean_parent_confirmation(self, demo_story):
        story_request = {"age": "4-5", "interests": "clouds", "minutes": 5}
        for confirmation in ({}, *({"parent_confirmed": value} for value in (False, None, 1, "true"))):
            with self.subTest(confirmation=confirmation):
                response = self.client.post("/api/generate-story", json={**story_request, **confirmation})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.get_json()["error"], "Confirm that you are the parent or guardian before creating a story."
                )
        demo_story.assert_not_called()

    def test_generation_rejects_non_object_json(self):
        for body in ('[]', '[1]', '"clouds"', '1', 'true', 'null'):
            with self.subTest(body=body):
                response = self.client.post("/api/generate-story", data=body, content_type="application/json")
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.get_json()["error"], "Send a JSON object to create a story.")

    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch.object(server, "GEMINI_API_KEY", "")
    def test_demo_story_without_api_key(self):
        response = self.client.post(
            "/api/generate-story",
            json={
                "nickname": "Pip",
                "age": "4-5",
                "interests": "clouds",
                "lesson": "asking for help",
                "minutes": 5,
                "parent_confirmed": True,
            },
        )
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertIn("Pip", payload["title"])
        self.assertEqual(len(payload["chapters"]), 3)

    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_story")
    def test_story_uses_openrouter(self, openrouter_story):
        openrouter_story.return_value = {
            "title": "Cloud Friends",
            "summary": "A gentle story.",
            "estimated_minutes": 3,
            "parent_note": "Review before sharing.",
            "chapters": [{"title": "Hello", "text": "A cloud waved."}],
        }
        response = self.client.post(
            "/api/generate-story",
            json={"age": "4-5", "interests": "clouds", "minutes": 3, "parent_confirmed": True},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["title"], "Cloud Friends")
        openrouter_story.assert_called_once()

    def test_narration_rejects_unknown_voice(self):
        response = self.client.post(
            "/api/narrate",
            json={
                "title": "Test",
                "voice": "Unknown",
                "chapters": [{"title": "One", "text": "Hello."}],
            },
        )
        self.assertEqual(response.status_code, 400)

    def approve_story(self):
        response = self.client.post("/api/approve-story", json={**self.story, "parent_confirmed": True})
        self.assertEqual(response.status_code, 200)
        result = response.get_json()
        self.assertIsInstance(result["approved_at"], int)
        self.assertTrue(result["approval_token"])
        return result["approval_token"]

    def test_approval_requires_boolean_parent_confirmation(self):
        for confirmation in ({}, *({"parent_confirmed": value} for value in (False, None, 1, "true"))):
            with self.subTest(confirmation=confirmation):
                response = self.client.post("/api/approve-story", json={**self.story, **confirmation})
                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.get_json(),
                    {"error": "Confirm that you are the parent or guardian before approving a story."},
                )

    @patch.object(server, "RATE_LIMIT_MAX", 1)
    def test_approval_is_rate_limited(self):
        self.approve_story()
        response = self.client.post("/api/approve-story", json={**self.story, "parent_confirmed": True})
        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.get_json(), {"error": "You have reached the hourly approval limit. Try again later."})

    def test_approval_rejects_invalid_chapters(self):
        for chapters in (None, [], ["not a chapter"], [{"title": "Empty", "text": " "}], [
            {"title": "Long", "text": "a" * 11000},
        ] * 3):
            with self.subTest(chapters_type=type(chapters), count=len(chapters or [])):
                response = self.client.post(
                    "/api/approve-story", json={**self.story, "chapters": chapters, "parent_confirmed": True}
                )
                self.assertEqual(response.status_code, 400)
                self.assertNotIn("approval_token", response.get_json())

    @patch.object(server, "piper_audio")
    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch.object(server, "GEMINI_API_KEY", "")
    def test_narration_rejects_missing_or_empty_approval(self, piper_audio):
        for fields in ({}, {"approval_token": ""}):
            with self.subTest(fields=fields):
                response = self.client.post("/api/narrate", json={**self.story, "voice": "Kore", **fields})
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.get_json()["error"], "Approve the story before creating audio.")
        piper_audio.assert_not_called()

    def test_narration_rejects_non_string_approval(self):
        for token in (True, 123, [], {"token": "invalid"}):
            with self.subTest(token=token):
                response = self.client.post(
                    "/api/narrate", json={**self.story, "voice": "Kore", "approval_token": token}
                )
                self.assertEqual(response.status_code, 403)
                self.assertEqual(
                    response.get_json()["error"],
                    "Story approval is invalid or expired. Please approve the story again.",
                )

    def test_narration_rejects_forged_approval(self):
        payload, signature = self.approve_story().split(".")
        forged_signature = ("A" if signature[0] != "A" else "B") + signature[1:]
        for token in ("not-a-token", f"{payload}.{forged_signature}"):
            with self.subTest(token_type=token == "not-a-token"):
                response = self.client.post(
                    "/api/narrate", json={**self.story, "voice": "Kore", "approval_token": token}
                )
                self.assertEqual(response.status_code, 403)
                self.assertEqual(
                    response.get_json()["error"],
                    "Story approval is invalid or expired. Please approve the story again.",
                )

    def test_narration_rejects_modified_story(self):
        token = self.approve_story()
        changes = {
            "story title": {"title": "Moon Friends"},
            "chapter title": {"chapters": [{"title": "Goodbye", "text": "A cloud waved."}]},
            "chapter text": {"chapters": [{"title": "Hello", "text": "A cloud laughed."}]},
            "whitespace": {"title": "Cloud  Friends"},
        }
        for field, change in changes.items():
            with self.subTest(field=field):
                response = self.client.post(
                    "/api/narrate", json={**self.story, **change, "voice": "Kore", "approval_token": token}
                )
                self.assertEqual(response.status_code, 403)

    def test_narration_rejects_reordered_chapters(self):
        self.story["chapters"].append({"title": "Goodbye", "text": "The cloud floated home."})
        token = self.approve_story()
        response = self.client.post(
            "/api/narrate",
            json={**self.story, "chapters": self.story["chapters"][::-1], "voice": "Kore", "approval_token": token},
        )
        self.assertEqual(response.status_code, 403)
        self.assertEqual(
            response.get_json()["error"], "Story approval is invalid or expired. Please approve the story again."
        )

    @patch.object(server, "APPROVAL_TOKEN_TTL", 60)
    def test_narration_rejects_expired_approval(self):
        with patch.object(server.time, "time", return_value=100):
            token = self.approve_story()
        with patch.object(server.time, "time", return_value=161):
            response = self.client.post(
                "/api/narrate", json={**self.story, "voice": "Kore", "approval_token": token}
            )
        self.assertEqual(response.status_code, 403)

    @patch.object(server, "piper_audio", return_value=b"mock WAV")
    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch.object(server, "GEMINI_API_KEY", "")
    def test_narration_accepts_approved_story(self, piper_audio):
        token = self.approve_story()
        response = self.client.post(
            "/api/narrate", json={**self.story, "voice": "Kore", "approval_token": token}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "audio/wav")
        self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="cloud-friends.wav"')
        self.assertEqual(response.data, b"mock WAV")
        piper_audio.assert_called_once_with("Hello. A cloud waved.")

    def test_netlify_preview_build_enforces_safeguards(self):
        import importlib.util
        import tempfile
        from pathlib import Path

        script_path = Path(__file__).resolve().parents[1] / "scripts" / "build_netlify_preview.py"
        spec = importlib.util.spec_from_file_location("build_netlify_preview", script_path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)

        with tempfile.TemporaryDirectory() as tmp:
            out = module.build_preview(Path(tmp) / "netlify-dist")
            self.assertTrue((out / "index.html").is_file())
            self.assertTrue((out / "netlify-preview.js").is_file())
            self.assertTrue((out / "netlify-preview.css").is_file())
            for excluded in ("art", "privacy.html", "terms.html", "app.js"):
                self.assertFalse((out / excluded).exists())
            html = (out / "index.html").read_text(encoding="utf-8")
            js = (out / "netlify-preview.js").read_text(encoding="utf-8")
            for forbidden in ("/art/", "app.js", "/api/", "/privacy", "/terms", "us.tonies.com", "Official product"):
                self.assertNotIn(forbidden, html)
            self.assertIn('aria-current', js)
            self.assertNotIn("fetch(", js)


if __name__ == "__main__":
    unittest.main()
