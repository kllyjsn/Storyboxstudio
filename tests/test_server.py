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

    def test_pages_load(self):
        for path in ("/", "/privacy", "/terms"):
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            response.close()

    def test_security_headers_are_present(self):
        response = self.client.get("/")
        self.assertEqual(response.headers["X-Frame-Options"], "DENY")
        self.assertIn("default-src 'self'", response.headers["Content-Security-Policy"])
        response.close()

    def test_story_requires_age(self):
        response = self.client.post(
            "/api/generate-story",
            json={"interests": "friendly dinosaurs", "minutes": 5},
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["error"], "Choose an age range.")

    def test_story_requires_interests(self):
        response = self.client.post(
            "/api/generate-story",
            json={"age": "4-5", "minutes": 5},
        )
        self.assertEqual(response.status_code, 400)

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
            json={"age": "4-5", "interests": "clouds", "minutes": 3},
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


if __name__ == "__main__":
    unittest.main()
