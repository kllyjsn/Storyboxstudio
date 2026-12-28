import copy
import os
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import server
from moderation import POLICY


class StoryboxServerTests(unittest.TestCase):
    def setUp(self):
        for patcher in (patch.dict(server.app.config, {"TESTING": True}), patch.dict(os.environ, {}, clear=True)):
            patcher.start()
            self.addCleanup(patcher.stop)
        server.request_times.clear()
        self.client = server.app.test_client()
        self.story = {
            "title": "Cloud Friends",
            "chapters": [{"title": "Hello", "text": "A cloud waved."}],
        }
        self.story_request = {"age": "4-5", "interests": "clouds", "minutes": 3, "parent_confirmed": True}

    def assert_rejection(self, response, code, status):
        self.assertEqual(response.status_code, status)
        self.assertEqual(response.get_json(), {"code": f"moderation_{code}", "error": POLICY[code]})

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
        illustrations = [entry for entry in manifest["assets"] if entry.get("scene_id") not in (None, "TRAILER-60S")]
        self.assertEqual(len(illustrations), 6)

        not_public = self.client.get("/art/provenance.json")
        self.assertEqual(not_public.status_code, 404)
        not_public.close()

        for entry in illustrations:
            path = "/" + entry["file"].removeprefix("static/")
            with self.subTest(path=path):
                self.assertTrue(entry["model"])
                self.assertTrue(entry["scene_id"])
                response = self.client.get(path)
                self.assertEqual(response.status_code, 200)
                self.assertGreater(len(response.data), 1000)
                response.close()

        trailer, = [entry for entry in manifest["assets"] if entry.get("scene_id") == "TRAILER-60S"]
        for asset, mime in (("file", "video/mp4"), ("poster", "image/jpeg"), ("captions", "text/vtt")):
            path = "/" + trailer[asset].removeprefix("static/")
            with self.subTest(path=path), self.client.get(path) as response:
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.mimetype, mime)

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
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_demo_story_without_api_key(self, provider):
        response = self.client.post(
            "/api/generate-story",
            json={
                "nickname": "Pip",
                "age": "4-5",
                "interests": "clouds",
                "lesson": "asking for help",
                "learning_focus": "nature-wonder",
                "minutes": 5,
                "parent_confirmed": True,
            },
        )
        self.assertEqual(response.status_code, 200)
        payload = response.get_json()
        self.assertIn("Pip", payload["title"])
        self.assertEqual(payload["learning_focus"], "nature-wonder")
        self.assertTrue(payload["learning_guide"]["wonder_questions"])
        self.assertEqual(len(payload["chapters"]), 3)
        self.assertEqual([call.kwargs["stage"] for call in provider.call_args_list], ["story_input", "story_output"])

    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_story")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_story_uses_openrouter(self, provider, openrouter_story):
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
        self.assertIn("clouds", provider.call_args_list[0].args[0])
        for field in ("Cloud Friends", "Hello", "A cloud waved.", "A gentle story.", "Review before sharing."):
            self.assertIn(field, provider.call_args_list[1].args[0])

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

    @patch("moderation.run_moderation_provider", return_value=True)
    def approve_story(self, _provider):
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
        for _ in range(23):
            self.approve_story()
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

    @patch.object(server, "openrouter_audio")
    @patch.object(server, "OPENROUTER_API_KEY", "")
    def test_narration_rejects_missing_or_empty_approval(self, openrouter_audio):
        for fields in ({}, {"approval_token": ""}):
            with self.subTest(fields=fields):
                response = self.client.post("/api/narrate", json={**self.story, "voice": "Kore", **fields})
                self.assertEqual(response.status_code, 403)
                self.assertEqual(response.get_json()["error"], "Approve the story before creating audio.")
        openrouter_audio.assert_not_called()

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

    @patch.object(server, "openrouter_audio", return_value=b"mock WAV")
    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_narration_accepts_approved_story(self, provider, openrouter_audio):
        token = self.approve_story()
        response = self.client.post(
            "/api/narrate", json={**self.story, "voice": "Kore", "approval_token": token}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "audio/wav")
        self.assertEqual(response.headers["Content-Disposition"], 'attachment; filename="cloud-friends.wav"')
        self.assertEqual(response.data, b"mock WAV")
        openrouter_audio.assert_called_once_with("Hello. A cloud waved.", "Kore")
        provider.assert_called_once_with("Cloud Friends\n\nHello\n\nA cloud waved.", stage="narration_transcript")

    @patch.object(server, "openrouter_audio", return_value=b"mock WAV")
    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_narration_filters_single_chapter_when_chapter_index_provided(self, provider, openrouter_audio):
        two_chapter_story = {
            "title": "The Lantern Boat",
            "chapters": [
                {"title": "Chapter 1", "text": "First chapter text."},
                {"title": "Chapter 2", "text": "Second chapter text."},
            ],
        }
        approval = self.client.post("/api/approve-story", json={**two_chapter_story, "parent_confirmed": True})
        token = approval.get_json()["approval_token"]

        bad = self.client.post(
            "/api/narrate", json={**two_chapter_story, "voice": "Kore", "approval_token": token, "chapter_index": 2}
        )
        self.assertEqual(bad.status_code, 400)

        good = self.client.post(
            "/api/narrate", json={**two_chapter_story, "voice": "Kore", "approval_token": token, "chapter_index": 1}
        )
        self.assertEqual(good.status_code, 200)
        openrouter_audio.assert_called_once_with("Chapter 2. Second chapter text.", "Kore")
        self.assertIn("First chapter text.", provider.call_args.args[0])

    @patch("moderation.run_moderation_provider")
    @patch.object(server, "openrouter_story")
    def test_story_input_prefilter_blocks_pii_and_unsafe_topics(self, generate, provider):
        for field, value in (
            ("nickname", "name@example.com"), ("interests", "(415) 555-0123"),
            ("characters", "Maplewood Elementary School"), ("lesson", "123 Main Street"),
            ("mood", "keep it secret from your parents"), ("interests", "a pistol"),
            ("interests", "clouds " + "a" * 240 + " 123-45-6789"),
        ):
            with self.subTest(field=field, value=value):
                self.assert_rejection(
                    self.client.post("/api/generate-story", json={**self.story_request, field: value}), "blocked", 422
                )
        generate.assert_not_called()
        provider.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_address_filter_distinguishes_story_counts_from_street_addresses(self, provider):
        response = self.client.post("/api/generate-story", json={
            **self.story_request, "interests": "3 friends find a quiet place",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(provider.call_count, 2)
        provider.reset_mock()
        for address in (
            "123 Maple Street", "45 Oak Ave", "742 Evergreen Terrace", "12 Willow Place",
            "42 Martin Luther King Jr Boulevard", "1600 North Martin Luther King Drive",
            "12 willow place", "123 maple way",
        ):
            with self.subTest(address=address):
                self.assert_rejection(self.client.post("/api/generate-story", json={
                    **self.story_request, "interests": address,
                }), "blocked", 422)
        provider.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_school_filter_distinguishes_subjects_from_named_schools(self, provider):
        response = self.client.post("/api/generate-story", json={
            **self.story_request, "interests": "learning elementary math with a dragon",
        })
        self.assertEqual(response.status_code, 200)
        self.assertEqual(provider.call_count, 2)
        provider.reset_mock()
        for school in (
            "Oakwood Elementary School", "Lincoln Middle School", "St. Mary Academy", "Oakwood Elementary",
            "Lincoln Elementary in Boston", "She attends Lincoln Elementary with Sam",
            "Lincoln Elementary's playground", "goes to maple elementary",
        ):
            with self.subTest(school=school):
                self.assert_rejection(self.client.post("/api/generate-story", json={
                    **self.story_request, "interests": school,
                }), "blocked", 422)
        provider.assert_not_called()

    @patch("moderation.run_moderation_provider")
    def test_story_prefilter_blocks_urls_school_identifiers_and_phone_formats(self, provider):
        for interests in (
            "https://example.com/kid", "www.mychildsite.com", "myblog.net/mia",
            "goes to sunnyside school", "sunnyside school", "attends PS 118", "P.S. 42",
            "student ID 4482913", "school ID: A4482913", "student number 4482913", "school #4482913",
            "555-0134", "+44 7700 900123", "020 7946 0958", "07700 900123", "(020) 7946 0958",
        ):
            with self.subTest(interests=interests):
                response = self.client.post("/api/generate-story", json={**self.story_request, "interests": interests})
                self.assert_rejection(response, "blocked", 422)
                self.assertTrue(response.get_json()["error"].startswith("We can’t include that in a children’s story."))
                server.request_times.clear()
        provider.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_story_prefilter_allows_storybook_language(self, provider):
        story_ideas = (
            "The 3 bears went on their way home", "Forest School", "a dragon on its way to school",
            "3 friends find a quiet place", "learning elementary math", "starting a new school",
            "Mia loved her new school.", "Sunday school", "Today there was no school", "a wizard school",
        )
        for interests in story_ideas:
            with self.subTest(interests=interests):
                response = self.client.post("/api/generate-story", json={**self.story_request, "interests": interests})
                self.assertEqual(response.status_code, 200)
        self.assertEqual(provider.call_count, 2 * len(story_ideas))

    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_story")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_story_output_prefilter_blocks_every_story_field(self, provider, generate):
        for field in ("title", "chapter title", "chapter text"):
            story = copy.deepcopy(self.story)
            if field == "title":
                story["title"] = "Maplewood Elementary School"
            else:
                story["chapters"][0][field.split()[-1]] = "123 Main Street"
            generate.return_value = story
            with self.subTest(field=field):
                self.assert_rejection(self.client.post("/api/generate-story", json=self.story_request), "blocked", 422)
        self.assertEqual([call.kwargs["stage"] for call in provider.call_args_list], ["story_input"] * 3)

    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_audio")
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_narration_prefilter_blocks_every_field_even_with_approval(self, provider, audio):
        for story in (
            {**self.story, "title": "Maplewood Elementary School"},
            {**self.story, "chapters": [{"title": "123 Main Street", "text": "A cloud waved."}]},
            {**self.story, "chapters": [{"title": "Hello", "text": "Never tell your grown-up."}]},
        ):
            self.story = story
            legacy_token = server.issue_approval_token(server.story_digest(story["title"], story["chapters"]), int(server.time.time()))
            result = self.client.post("/api/narrate", json={**story, "voice": "Kore", "approval_token": legacy_token})
            self.assert_rejection(result, "blocked", 422)
        provider.assert_not_called()
        audio.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_audio")
    @patch.object(server, "openrouter_story")
    @patch("moderation.run_moderation_provider")
    def test_external_refusal_for_story_input_output_and_narration(self, provider, generate, audio):
        generate.return_value = self.story
        provider.return_value = False
        self.assert_rejection(self.client.post("/api/generate-story", json=self.story_request), "blocked", 422)
        generate.assert_not_called()
        provider.side_effect = [True, False]
        self.assert_rejection(self.client.post("/api/generate-story", json=self.story_request), "blocked", 422)
        provider.side_effect = None
        result = self.client.post("/api/narrate", json={
            **self.story, "voice": "Kore", "approval_token": self.approve_story(),
        })
        self.assert_rejection(result, "blocked", 422)
        audio.assert_not_called()

    @patch("moderation.run_moderation_provider")
    def test_approval_moderates_parent_edits_before_signing(self, provider):
        for edit in (
            {"title": "123 Maple Street"},
            {"chapters": [{"title": "Oakwood Elementary School", "text": "A cloud waved."}]},
            {"chapters": [{"title": "Hello", "text": "Never tell your grown-up."}]},
        ):
            with self.subTest(edit=edit):
                response = self.client.post("/api/approve-story", json={
                    **self.story, **edit, "parent_confirmed": True,
                })
                self.assert_rejection(response, "blocked", 422)
        provider.assert_not_called()
        edited = {**self.story, "title": "New Moon Friends", "parent_confirmed": True}
        provider.side_effect = [False, server.requests.Timeout(), True]
        self.assert_rejection(self.client.post("/api/approve-story", json=edited), "blocked", 422)
        self.assert_rejection(self.client.post("/api/approve-story", json=edited), "unavailable", 503)
        approved = self.client.post("/api/approve-story", json=edited)
        self.assertEqual(approved.status_code, 200)
        self.assertTrue(approved.get_json()["approval_token"])
        provider.assert_called_with("New Moon Friends\n\nHello\n\nA cloud waved.", stage="story_approval")

    @patch.dict(os.environ, {"MODERATION_URL": "https://moderation.example/check"})
    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_audio")
    @patch.object(server, "openrouter_story")
    @patch("moderation.requests.post")
    def test_moderation_provider_fails_closed_for_missing_key_timeout_http_and_bad_json(self, post, generate, audio):
        narration = {**self.story, "voice": "Kore", "approval_token": self.approve_story()}
        for key, failure in (
            ("", None), ("fake", server.requests.Timeout("must not be echoed")),
            ("fake", Mock(status_code=302)), ("fake", Mock(status_code=503)),
            ("fake", Mock(status_code=200, **{"json.side_effect": ValueError("must not be echoed")})),
            ("fake", Mock(status_code=200, **{"json.return_value": {"allowed": "yes"}})),
        ):
            with self.subTest(key_configured=bool(key), failure=failure):
                server.request_times.clear()
                post.reset_mock()
                post.side_effect = [failure, failure]
                with patch.dict(os.environ, {"MODERATION_API_KEY": key}):
                    self.assert_rejection(self.client.post("/api/generate-story", json=self.story_request), "unavailable", 503)
                    self.assert_rejection(self.client.post("/api/narrate", json=narration), "unavailable", 503)
                if not key:
                    post.assert_not_called()
        generate.assert_not_called()
        audio.assert_not_called()

    @patch.dict(os.environ, {"MODERATION_URL": "https://moderation.example/check", "MODERATION_API_KEY": "moderation-test-key"})
    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_story")
    @patch("moderation.requests.post")
    def test_output_moderation_failure_withholds_story(self, post, generate):
        generate.return_value = self.story
        post.side_effect = [
            Mock(status_code=200, **{"json.return_value": {"allowed": True}}),
            server.requests.Timeout("private outage detail"),
        ]
        self.assert_rejection(self.client.post("/api/generate-story", json=self.story_request), "unavailable", 503)
        generate.assert_called_once()
        url, = post.call_args.args
        self.assertEqual(url, "https://moderation.example/check")
        self.assertEqual(post.call_args.kwargs["headers"], {"Authorization": "Bearer moderation-test-key"})
        self.assertFalse(post.call_args.kwargs["allow_redirects"])

    @patch.dict(os.environ, {"MODERATION_URL": "https://moderation.example/check", "MODERATION_API_KEY": "moderation-test-key"})
    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch.object(server, "openrouter_story")
    @patch("moderation.monotonic", side_effect=[10, 15, 20, 25.01])
    @patch("moderation.requests.post")
    def test_late_successful_moderation_verdict_withholds_story(self, post, _clock, generate):
        generate.return_value = self.story
        on_time = Mock(status_code=200, **{"json.return_value": {"allowed": True}})
        late = Mock(status_code=200, **{"json.return_value": {"allowed": True}})
        post.side_effect = [on_time, late]
        self.assert_rejection(self.client.post("/api/generate-story", json=self.story_request), "unavailable", 503)
        generate.assert_called_once()
        on_time.json.assert_called_once()
        late.json.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "fake-openrouter-key")
    @patch("server.requests.post")
    def test_openrouter_zdr_and_header_only_api_keys(self, post):
        post.side_effect = [
            Mock(status_code=200, **{"json.return_value": {"choices": [{"message": {"content": "{}"}}]}}),
            Mock(status_code=200, content=b"audio"),
        ]
        server.openrouter_story("prompt")
        server.openrouter_audio("transcript", "Kore")
        for call in post.call_args_list:
            self.assertNotIn("?", call.args[0])
            self.assertNotIn("params", call.kwargs)
            self.assertEqual(call.kwargs["headers"]["Authorization"], "Bearer fake-openrouter-key")
            self.assertEqual(call.kwargs["json"]["provider"], {
                "data_collection": "deny", "zdr": True, "allow_fallbacks": False,
            })
            self.assertFalse(call.kwargs["allow_redirects"])

    @patch.object(server, "OPENROUTER_API_KEY", "test-key")
    @patch("moderation.run_moderation_provider", return_value=True)
    @patch("server.requests.post")
    def test_upstream_error_body_does_not_enter_logs_or_responses(self, post, _provider):
        private_detail = "private prompt private story Bearer fake-token sk-fake-key AIzaFake key=fake"
        post.return_value = Mock(status_code=403, **{"json.return_value": {"error": private_detail}})
        with self.assertLogs(server.app.logger, level="WARNING") as logs:
            story = self.client.post("/api/generate-story", json=self.story_request)
            audio = self.client.post("/api/narrate", json={
                **self.story, "voice": "Kore", "approval_token": self.approve_story(),
            })
        self.assertEqual(story.status_code, 502)
        self.assertEqual(audio.status_code, 503)
        self.assertEqual(logs.output, [
            "WARNING:server:OpenRouter story request failed: 403",
            "WARNING:server:OpenRouter audio request failed: 403",
        ])
        self.assertNotIn(private_detail, str(story.get_json()) + str(audio.get_json()))
        post.return_value.json.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "")
    @patch.object(server, "openrouter_audio")
    def test_legacy_paths_are_removed_and_no_key_disables_audio(self, audio):
        for name in ("GEMINI_API_KEY", "gemini_generate", "piper_audio", "ensure_piper_voice"):
            self.assertFalse(hasattr(server, name))
        requirements = (Path(server.BASE_DIR) / "requirements.txt").read_text()
        self.assertNotRegex(requirements.lower(), "piper|lessac")
        self.assertFalse(self.client.get("/api/health").get_json()["ai"])
        config = self.client.get("/api/config").get_json()
        self.assertFalse(config["audioEnabled"])
        self.assertEqual(config["voices"], [])
        result = self.client.post("/api/narrate", json={
            **self.story, "voice": "Kore", "approval_token": self.approve_story(),
        })
        self.assertEqual(result.status_code, 503)
        self.assertEqual(result.get_json(), {"error": POLICY["audioUnavailable"]})
        audio.assert_not_called()

    @patch.object(server, "OPENROUTER_API_KEY", "openrouter-test-key")
    @patch("moderation.requests.post")
    def test_config_advertises_ai_and_audio_only_with_valid_moderation_config(self, post):
        for url, key in (
            ("", ""), ("https://moderation.example/check", ""), ("", "moderation-test-key"),
            ("http://moderation.example/check", "moderation-test-key"),
            ("https://moderation.example/check?key=fake", "moderation-test-key"),
            ("https://[broken", "moderation-test-key"), ("https://moderation.example:bad", "moderation-test-key"),
        ):
            with self.subTest(url=url), patch.dict(os.environ, {"MODERATION_URL": url, "MODERATION_API_KEY": key}):
                config = self.client.get("/api/config").get_json()
                self.assertFalse(config["aiEnabled"])
                self.assertFalse(config["audioEnabled"])
                self.assertEqual(config["voices"], [])
        with patch.dict(os.environ, {
            "MODERATION_URL": "https://moderation.example/check", "MODERATION_API_KEY": "moderation-test-key",
        }):
            config = self.client.get("/api/config").get_json()
            self.assertTrue(config["aiEnabled"])
            self.assertTrue(config["audioEnabled"])
            self.assertTrue(config["voices"])
        post.assert_not_called()

    def test_production_and_unspecified_environments_require_shared_secret(self):
        for mode in ("", "production", "staging"):
            for secret in ("", "short", " " * 32):
                with self.subTest(mode=mode, secret=secret), patch.dict(
                    os.environ, {"STORYBOX_ENV": mode, "APPROVAL_SECRET": secret}
                ), patch.dict(server.app.config, {"TESTING": False}):
                    server.request_times.clear()
                    for route, body in (
                        ("approve-story", {"parent_confirmed": True}),
                        ("narrate", {"voice": "Kore"}),
                    ):
                        result = self.client.post(f"/api/{route}", json={**self.story, **body})
                        self.assertEqual(result.status_code, 503)
                        self.assertEqual(result.get_json(), {"error": POLICY["approvalUnavailable"]})
        with patch.dict(os.environ, {"STORYBOX_ENV": "production", "APPROVAL_SECRET": "ä" * 16}):
            self.assertTrue(self.approve_story())
        with patch.dict(os.environ, {"STORYBOX_ENV": "development"}):
            self.assertTrue(self.approve_story())
        with patch.dict(os.environ, {"STORYBOX_ENV": "development", "NETLIFY": "true"}):
            self.assertEqual(self.client.post("/api/approve-story", json={**self.story, "parent_confirmed": True}).status_code, 503)

    @patch.object(server, "RATE_LIMIT_MAX", 1)
    @patch("moderation.run_moderation_provider", return_value=True)
    def test_forwarded_ips_count_only_with_configured_proxy_hops(self, _provider):
        body = {**self.story, "parent_confirmed": True}
        def approve(forwarded):
            return self.client.post("/api/approve-story", json=body, headers={"X-Forwarded-For": forwarded})
        self.assertEqual(approve("192.0.2.1").status_code, 200)
        for _ in range(23):
            self.assertEqual(approve("192.0.2.1").status_code, 200)
        self.assertEqual(approve("192.0.2.2").status_code, 429)
        server.request_times.clear()
        with patch.dict(os.environ, {"TRUSTED_PROXY_HOPS": "2"}):
            self.assertEqual(approve("192.0.2.1, 198.51.100.1, 203.0.113.1").status_code, 200)
            for _ in range(23):
                self.assertEqual(approve("192.0.2.1, 198.51.100.1, 203.0.113.1").status_code, 200)
            self.assertEqual(approve("192.0.2.2, 198.51.100.1, 203.0.113.1").status_code, 429)
            self.assertEqual(approve("198.51.100.2, 203.0.113.1").status_code, 200)
            self.assertEqual(approve("malformed, 203.0.113.1").status_code, 200)
            for _ in range(23):
                self.assertEqual(approve("malformed, 203.0.113.1").status_code, 200)
            self.assertEqual(approve("203.0.113.1").status_code, 429)

    def test_parent_review_badge(self):
        with self.client.get("/") as response:
            self.assertIn(b"Parent review required", response.data)
            self.assertNotIn(b"Parent reviewed", response.data)


if __name__ == "__main__":
    unittest.main()
