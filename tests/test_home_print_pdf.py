import copy
import hashlib
import io
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import pypdfium2 as pdfium
from PIL import Image
from pypdf import PdfReader

import server
from storybox_pdf import image_provider, proof_content
from storybox_pdf.home_print_pdf import PDF_FILENAME, PDF_TITLE, build_home_print_pdf
from storybox_pdf.image_provider import (
    ALLOWED_SYNTHETIC_SCENES, SCENE_IDS, SceneImage, SyntheticFixtureImageProvider, detect_image_mime,
)
from storybox_pdf.proof_content import ADULT_REVIEW, DEDICATION, FINE_PRINT, ORIGINALITY, TEXT_CREDIT, proof_story


APPROVE = "/api/staff/home-print-pdf/approve"
EXPORT = "/api/staff/home-print-pdf/export"
UNSAFE_IDS = ("https://example.invalid/a.png", "http://example.invalid/a.png", "file:///etc/passwd",
              "data:image/png;base64,iVBORw0KGgo=", "iVBORw0KGgo=", "../s1-morning-kitchen",
              "s1-morning-kitchen/../../asset", "..\\asset", "/etc/passwd", "not-a-scene", None, [])


def colophon(data):
    return " ".join(PdfReader(io.BytesIO(data)).pages[9].extract_text().split())


class SyntheticProviderTests(unittest.TestCase):
    def test_provider_rejects_non_allowlisted_values(self):
        for value in UNSAFE_IDS:
            with self.subTest(value=value), self.assertRaises(ValueError):
                SyntheticFixtureImageProvider().get_scene_image(value)

    def test_magic_signatures_and_corruption(self):
        for extension, mime in (("PNG", "image/png"), ("JPEG", "image/jpeg"), ("WEBP", "image/webp")):
            data = io.BytesIO()
            Image.new("RGB", (2, 2), "#a78965").save(data, extension)
            self.assertEqual(detect_image_mime(data.getvalue()), mime)
        for raw in (b"not an image", b"\x89PNG\r\n\x1a\ncorrupt"):
            with self.subTest(raw=raw), TemporaryDirectory() as directory:
                path = Path(directory) / "fixture.png"
                path.write_bytes(raw)
                with patch.object(image_provider, "FIXTURE_DIR", path.parent), patch.object(
                    image_provider, "ALLOWED_SYNTHETIC_SCENES", {SCENE_IDS[0]: path}
                ), self.assertRaises(ValueError):
                    SyntheticFixtureImageProvider().get_scene_image(SCENE_IDS[0])

    def test_jpeg_in_png_is_read_without_changing_raw_metadata(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.png"
            Image.new("RGB", (9, 7), "#a78965").save(path, format="JPEG")
            raw = path.read_bytes()
            # APP11 stand-in to check round-trip read never rewrites provenance bytes.
            marker = b"JP\0\x01\0\0\0\x01jumb-test"
            raw = raw[:2] + b"\xff\xeb" + (len(marker) + 2).to_bytes(2, "big") + marker + raw[2:]
            path.write_bytes(raw)
            with patch.object(image_provider, "FIXTURE_DIR", path.parent), patch.object(
                image_provider, "ALLOWED_SYNTHETIC_SCENES", {SCENE_IDS[0]: path}
            ):
                scene = SyntheticFixtureImageProvider().get_scene_image(SCENE_IDS[0])
            self.assertEqual(scene.source_mime, "image/jpeg")
            self.assertEqual(scene.source_size, (9, 7))
            self.assertEqual(scene.image.size, (18, 14))
            self.assertEqual(scene.image.mode, "RGB")
            self.assertTrue(scene.image.info["icc_profile"])
            self.assertEqual(hashlib.sha256(path.read_bytes()).digest(), hashlib.sha256(raw).digest())

    def test_real_fixtures_are_read_only(self):
        for scene_id, path in ALLOWED_SYNTHETIC_SCENES.items():
            with self.subTest(scene_id=scene_id):
                before = hashlib.sha256(path.read_bytes()).digest()
                SyntheticFixtureImageProvider().get_scene_image(scene_id)
                self.assertEqual(hashlib.sha256(path.read_bytes()).digest(), before)


class HomePrintPdfTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data, cls.manifest = build_home_print_pdf(**proof_story(), image_provider=SyntheticFixtureImageProvider())
        cls.pdf = PdfReader(io.BytesIO(cls.data))

    def test_page_geometry_and_ink(self):
        self.assertEqual(len(self.pdf.pages), 10)
        self.assertEqual(self.pdf.metadata.title, PDF_TITLE)
        intent = self.pdf.trailer["/Root"]["/OutputIntents"][0]
        self.assertEqual(intent["/OutputConditionIdentifier"], "sRGB IEC61966-2.1")
        self.assertEqual(intent["/DestOutputProfile"]["/N"], 3)
        image_boxes = {
            1: (117, 198, 576, 324), 4: (189, 72, 432, 324), 5: (54, 36, 702, 394.875),
            6: (54, 36, 702, 394.875), 7: (189, 72, 432, 324), 8: (54, 36, 702, 394.875),
            9: (225, 72, 360, 270),
        }
        self.assertEqual([p["layout"] for p in self.manifest["pages"][3:9]], list("BAABAC"))
        approved_ink = {(43, 36, 32), (110, 90, 78)}
        used_fonts = set()
        for index, page in enumerate(self.pdf.pages, start=1):
            with self.subTest(page=index):
                self.assertEqual(tuple(page.mediabox), (0, 0, 792, 612))
                stream = page.get_contents()
                self.assertNotRegex(stream.get_data(), rb"(?:\b0 0 0 [rR][gG]|\b0 [gG])(?:\s|$)")
                operations = stream.operations
                self.assertNotIn(b"re", {operator for _, operator in operations})
                for operands, operator in operations:
                    if operator in (b"rg", b"RG"):
                        self.assertIn(tuple(round(float(c) * 255) for c in operands), approved_ink)
                    if operator == b"Tf":
                        font = page["/Resources"]["/Font"][operands[0]]
                        name = str(font["/BaseFont"])
                        self.assertRegex(name, r"^/[A-Z]{6}\+Newsreader")
                        self.assertIn("/FontFile2", font["/FontDescriptor"])
                        used_fonts.add(name)
                if index in image_boxes:
                    x, y, w, h = image_boxes[index]
                    manifest_page = self.manifest["pages"][index - 1]
                    self.assertEqual(manifest_page["box_pt_top_left"], (x, y, w, h))
                    self.assertTrue(min(manifest_page["upscaled_effective_ppi"]) >= 300)
                    transform = [list(operands) for operands, operator in operations if operator == b"cm"]
                    self.assertIn([w, 0, 0, h, x, 612-y-h], transform)
                    image, = page["/Resources"]["/XObject"].values()
                    image = image.get_object()
                    self.assertEqual(image["/ColorSpace"][0], "/ICCBased")
                    self.assertEqual(image["/BitsPerComponent"], 8)
                    self.assertEqual("/SMask" in image, index in (4, 7, 9))
                if 4 <= index <= 9:
                    self.assertIn(17, [operands[1] for operands, operator in operations if operator == b"Tf"])
                    lines = page.extract_text().splitlines()
                    self.assertLessEqual(len(lines), 5 if index == 9 else 4)
                    self.assertTrue(all(len(line) <= 52 for line in lines))
                    self.assertTrue(len(lines) == 1 or len(lines[-1].split()) >= 2)
        self.assertEqual(len(used_fonts), 2)

    def test_manifest_distinguishes_native_and_interpolated_ppi(self):
        dimensions = {
            "Cover": ((1536, 864), 192.0, 384.0),
            "A": ((1536, 864), 157.54, 315.08),
            "B": ((1152, 864), 192.0, 384.0),
            "C": ((1152, 864), 230.4, 460.8),
        }
        for page in self.manifest["pages"]:
            if page["layout"] in dimensions:
                with self.subTest(page=page["page"]):
                    source_size, native, interpolated = dimensions[page["layout"]]
                    self.assertEqual(page["source_pixels"], source_size)
                    self.assertEqual(page["placed_pixels"], tuple(axis * 2 for axis in source_size))
                    self.assertEqual(page["native_ppi"], [native, native])
                    self.assertEqual(page["upscaled_effective_ppi"], [interpolated, interpolated])
                    self.assertEqual(
                        page["upscale_note"],
                        "Local offline 2x Pillow LANCZOS interpolation only (not watercolor-safe press upscale)",
                    )
            else:
                self.assertNotIn("native_ppi", page)
                self.assertNotIn("upscaled_effective_ppi", page)

    def test_300_dpi_renders_leave_the_entire_edge_band_white(self):
        edge = 113
        document = pdfium.PdfDocument(self.data)
        self.addCleanup(document.close)
        for index in range(len(document)):
            with self.subTest(page=index + 1):
                with closing(document[index]) as page, closing(page.render(scale=300 / 72)) as bitmap:
                    frame = bitmap.to_pil().convert("RGB")
                    w, h = frame.size
                    for box in ((0, 0, w, edge), (0, h-edge, w, h), (0, 0, edge, h), (w-edge, 0, w, h)):
                        self.assertEqual(frame.crop(box).getextrema(), ((255, 255),) * 3)

    def test_unapproved_local_proof_never_includes_adult_review(self):
        self.assertFalse(self.manifest["parent_approved"])
        copy_text = colophon(self.data)
        self.assertNotIn(ADULT_REVIEW, copy_text)
        for expected in ("AI-generated", "offline procedural watercolor fixtures", ORIGINALITY, TEXT_CREDIT, FINE_PRINT):
            self.assertIn(expected, copy_text)
        for prohibited in ("AI-assisted", "C2PA", "SynthID", "commercial print", "Gemini", "{child_name}"):
            self.assertNotIn(prohibited, copy_text)
        self.assertIn(DEDICATION, self.pdf.pages[2].extract_text())

    def test_incorrect_aspect_and_low_resolution_stop_the_build(self):
        for size, message in (((100, 100), "aspect ratio"), ((160, 90), "ppi floor")):
            provider = SyntheticFixtureImageProvider()
            scene = SceneImage(Image.new("RGB", size), size, "image/png", "test")
            with self.subTest(size=size), patch.object(provider, "get_scene_image", return_value=scene):
                with self.assertRaisesRegex(ValueError, message):
                    build_home_print_pdf(**proof_story(), image_provider=provider)


class StaffHomePrintApiTests(unittest.TestCase):
    def setUp(self):
        server.request_times.clear()
        self.addCleanup(server.request_times.clear)
        self.addCleanup(patch.stopall)
        patch.object(server, "STAFF_PROOF_TOKEN", b"test-staff-credential").start()
        patch.object(server, "RATE_LIMIT_MAX", 100).start()
        self.network = patch.object(server.requests, "post", side_effect=AssertionError("Offline proof called network")).start()
        self.client = server.app.test_client()
        self.story = {**proof_story(), "parent_confirmed": True}
        self.headers = {"X-Storybox-Staff-Token": "test-staff-credential"}

    def post(self, path, **overrides):
        return self.client.post(path, json={**self.story, **overrides}, headers=self.headers)

    def approve(self):
        response = self.post(APPROVE)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        return response.get_json()["approval_token"]

    def test_routes_fail_closed_without_staff_authorization_or_configuration(self):
        for path in (APPROVE, EXPORT):
            for headers in ({}, {"X-Storybox-Staff-Token": "wrong"}):
                with self.subTest(path=path, headers=headers):
                    self.assertEqual(self.client.post(path, json=self.story, headers=headers).status_code, 403)
            with patch.object(server, "STAFF_PROOF_TOKEN", b""):
                self.assertEqual(self.post(path).status_code, 403)
        self.assertEqual(self.client.get(EXPORT).status_code, 404)
        for public_path in ("/data/synthetic_fixtures/s1-morning-kitchen.png", "/synthetic_fixtures/s1-morning-kitchen.png"):
            self.assertEqual(self.client.get(public_path).status_code, 404)

    def test_both_routes_require_strict_boolean_parent_confirmation(self):
        for path in (APPROVE, EXPORT):
            for value in (False, None, "true", 1):
                self.assertEqual(self.post(path, parent_confirmed=value).status_code, 400)
            payload = {key: value for key, value in self.story.items() if key != "parent_confirmed"}
            self.assertEqual(self.client.post(path, json=payload, headers=self.headers).status_code, 400)

    def test_unapproved_invalid_and_forged_tokens_are_rejected(self):
        payload, signature = self.approve().split(".")
        forged = f"{payload}.{'A' if signature[0] != 'A' else 'B'}{signature[1:]}"
        self.assertEqual(self.post(EXPORT).status_code, 403)
        for token in ("", None, True, "not-a-token", forged):
            self.assertEqual(self.post(EXPORT, approval_token=token).status_code, 403)
        narration = self.client.post("/api/approve-story", json=self.story).get_json()["approval_token"]
        self.assertEqual(self.post(EXPORT, approval_token=narration).status_code, 403)

    def test_approval_is_bound_to_exact_ordered_payload(self):
        token = self.approve()
        chapters = copy.deepcopy(self.story["chapters"])
        chapters[0]["text"] += " "
        for edit in (
            {"title": "Pippa and Bramble"}, {"chapters": chapters}, {"chapters": chapters[::-1]},
            {"scene_ids": [*SCENE_IDS[:1], SCENE_IDS[2], SCENE_IDS[1], *SCENE_IDS[3:]]},
        ):
            with self.subTest(edit=edit):
                self.assertEqual(self.post(EXPORT, approval_token=token, **edit).status_code, 403)

    def test_approval_rejects_changed_raw_fixture_bytes(self):
        with TemporaryDirectory() as directory:
            fixture_dir = Path(directory)
            fixtures = {scene_id: fixture_dir / path.name for scene_id, path in ALLOWED_SYNTHETIC_SCENES.items()}
            for scene_id, path in fixtures.items():
                path.write_bytes(ALLOWED_SYNTHETIC_SCENES[scene_id].read_bytes())

            with patch.object(image_provider, "FIXTURE_DIR", fixture_dir), patch.object(
                image_provider, "ALLOWED_SYNTHETIC_SCENES", fixtures
            ), patch.object(server, "build_home_print_pdf") as render:
                token = self.approve()
                fixture = fixtures[SCENE_IDS[0]]
                fixture.write_bytes(fixture.read_bytes() + b"changed raw source bytes")
                self.assertEqual(self.post(EXPORT, approval_token=token).status_code, 403)
                render.assert_not_called()

    def test_approval_rejects_changed_colophon_copy(self):
        token = self.approve()
        with patch.object(server, "build_home_print_pdf") as render:
            for field in ("TEXT_CREDIT", "PICTURE_CREDIT", "ADULT_REVIEW", "FINE_PRINT"):
                with self.subTest(field=field), patch.object(proof_content, field, "Changed disclosure copy."):
                    self.assertEqual(self.post(EXPORT, approval_token=token).status_code, 403)
            render.assert_not_called()

    def test_unavailable_raw_fixture_fails_closed(self):
        token = self.approve()
        with patch.object(SyntheticFixtureImageProvider, "fixture_sha256", side_effect=FileNotFoundError), patch.object(
            server.app.logger, "exception"
        ):
            for path in (APPROVE, EXPORT):
                with self.subTest(path=path):
                    self.assertEqual(self.post(path, approval_token=token).status_code, 500)

    def test_expired_at_boundary_is_rejected(self):
        with patch.object(server, "APPROVAL_TOKEN_TTL", 60), patch.object(server.time, "time", return_value=100):
            token = self.approve()
        with patch.object(server.time, "time", return_value=160):
            self.assertEqual(self.post(EXPORT, approval_token=token).status_code, 403)

    def test_rate_limit_applies_across_both_routes_and_forwarded_ips(self):
        with patch.object(server, "RATE_LIMIT_MAX", 1):
            token = self.approve()
            self.assertEqual(self.post(APPROVE).status_code, 429)
            self.headers["X-Forwarded-For"] = "203.0.113.1"
            self.assertEqual(self.post(EXPORT, approval_token=token).status_code, 429)

    def test_both_routes_reject_non_allowlisted_scenes_and_uploads(self):
        for path in (APPROVE, EXPORT):
            for value in UNSAFE_IDS:
                with self.subTest(path=path, value=value):
                    self.assertEqual(self.post(path, scene_ids=[value, *SCENE_IDS[1:]]).status_code, 400)
            for edit in ({"image_url": "https://example.invalid/a.png"}, {"image_base64": "iVBORw0KGgo="},
                         {"chapters": []}, {"scene_ids": []}, {"dedication": "A real name"}):
                self.assertEqual(self.post(path, **edit).status_code, 400)
        self.assertEqual(self.post(APPROVE, scene_ids=list(reversed(SCENE_IDS))).status_code, 400)

    def test_approval_cannot_override_offline_safety_block(self):
        chapters = copy.deepcopy(self.story["chapters"])
        chapters[0]["text"] = "An unvetted edit."
        self.assertEqual(self.post(APPROVE, chapters=chapters).status_code, 422)
        token = self.approve()
        with patch.object(server, "check_story_safety", return_value=False), patch.object(
            server, "build_home_print_pdf"
        ) as render:
            self.assertEqual(self.post(EXPORT, approval_token=token).status_code, 422)
            render.assert_not_called()

    def test_approved_proof_has_adult_review_and_attachment_headers(self):
        response = self.post(EXPORT, approval_token=self.approve())
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "application/pdf")
        self.assertEqual(response.headers["Content-Disposition"], f'attachment; filename="{PDF_FILENAME}"')
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        self.assertIn(ADULT_REVIEW, colophon(response.data))
        self.network.assert_not_called()

    def test_fixture_failure_never_returns_partial_pdf(self):
        token = self.approve()
        with patch.object(server, "build_home_print_pdf", side_effect=ValueError("bad fixture")), patch.object(
            server.app.logger, "exception"
        ):
            response = self.post(EXPORT, approval_token=token)
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.get_json()["error"], "The local proof could not be rendered.")
