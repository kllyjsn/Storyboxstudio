import hashlib
import io
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from scripts import submit_editorial_inbox


class EditorialMediaUploadTests(unittest.TestCase):
    def submit(self, path, body=None, mode="--upload-media"):
        if body is not None:
            path.write_bytes(body)
        digest = hashlib.sha256(body or b"").hexdigest()
        args = [
            "submit_editorial_inbox.py", mode, "--id", "episode", "--title", "Episode",
            "--captions-file", str(path), "--captions-url", f"https://example.test/{digest[:16]}",
        ]
        with (
            patch.object(sys, "argv", args),
            patch.dict(os.environ, {"STORYBOX_DIRECTOR_INBOX_TOKEN": "local-test-token"}),
            patch.object(submit_editorial_inbox.urllib.request, "urlopen", side_effect=lambda *a, **kw: io.BytesIO(b"{}")) as send,
            redirect_stdout(io.StringIO()),
            redirect_stderr(io.StringIO()) as errors,
        ):
            result = submit_editorial_inbox.main()
        return result, [call.args[0] for call in send.call_args_list], errors.getvalue()

    def test_invalid_files_fail_before_sending_any_request(self):
        with tempfile.TemporaryDirectory() as directory:
            for name, body in [("wrong.vtt", b"caption"), ("missing.srt", None), ("empty.srt", b"")]:
                for mode in ["--upload-media", "--media-only"]:
                    with self.subTest(filename=name, mode=mode):
                        result, requests, error = self.submit(Path(directory) / name, body, mode)
                        self.assertEqual(result, 1)
                        self.assertEqual(requests, [])
                        self.assertIn("--captions-file must be a non-empty SRT file", error)

    def test_valid_file_preserves_metadata_then_media_order(self):
        with tempfile.TemporaryDirectory() as directory:
            result, requests, error = self.submit(Path(directory) / "episode.srt", b"caption")
        self.assertEqual(result, 0, error)
        self.assertEqual([request.get_method() for request in requests], ["POST", "PUT"])
        self.assertEqual(urlsplit(requests[0].full_url).query, "")
        self.assertEqual(parse_qs(urlsplit(requests[1].full_url).query), {"media": ["captions"], "id": ["episode"]})
