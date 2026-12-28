#!/usr/bin/env python3
"""Submit a finished Storybox Director episode package to the Admin Editorial Inbox.

Usage:
  STORYBOX_DIRECTOR_INBOX_TOKEN=... python3 scripts/submit_editorial_inbox.py \
    --title "The Red Paper Boat of Willow Creek" \
    --series "Pippa & Bramble" \
    --episode-code "S01E01" \
    --hook "Pippa folds a bright red paper boat and guides a lost hedgehog family home." \
    --runtime "10:12" \
    --thumbnail ./factory/output/ep01/thumbnail.jpg \
    --video-url "https://..."
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

DEFAULT_ENDPOINT = "https://storybox-studio.netlify.app/api/editorial-inbox"
MAX_THUMBNAIL_BYTES = 320_000


def load_thumbnail_data_url(path_str: str) -> str:
    if not path_str:
        return ""
    path = Path(path_str)
    if not path.is_file():
        raise FileNotFoundError(f"Thumbnail file not found: {path}")
    raw = path.read_bytes()
    ext = path.suffix.lower()
    mime = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }.get(ext)
    if not mime:
        raise ValueError("Thumbnail must be .jpg, .jpeg, .png, or .webp")
    if len(raw) > MAX_THUMBNAIL_BYTES:
        raise ValueError(
            f"Thumbnail is {len(raw)} bytes (max {MAX_THUMBNAIL_BYTES} bytes). "
            "Compress to a <=320KB JPEG/WebP before submitting."
        )
    encoded = base64.b64encode(raw).decode("ascii")
    return f"data:{mime};base64,{encoded}"


def file_sha256(path_str: str, label: str) -> str:
    path = Path(path_str)
    if not path.is_file():
        raise FileNotFoundError(f"{label} file not found: {path}")
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require_content_addressed_url(url: str, digest: str, label: str) -> None:
    parsed = urllib.parse.urlparse(url)
    if (
        parsed.scheme != "https"
        or not parsed.netloc
        or parsed.username
        or parsed.password
    ):
        raise ValueError(f"{label} URL must be a credential-free https:// URL.")
    if digest[:16] not in url.lower():
        raise ValueError(
            f"{label} URL must contain the first 16 characters of its SHA-256 digest ({digest[:16]})."
        )


def main() -> int:
    parser = argparse.ArgumentParser(description="Submit a Storybox Director episode to the Editorial Inbox.")
    parser.add_argument("--endpoint", default=os.environ.get("STORYBOX_EDITORIAL_INBOX_URL", DEFAULT_ENDPOINT))
    parser.add_argument("--id", default="", help="Optional stable episode id for upsert (e.g. ep01-red-paper-boat)")
    parser.add_argument(
        "--submission-id",
        default="",
        help="Stable run id for idempotent retries; use a new value for every revision",
    )
    parser.add_argument("--title", default="")
    parser.add_argument(
        "--check-feedback",
        default="",
        help="Read the latest status and revision note for one submitted id, then exit",
    )
    parser.add_argument("--series", default="Storybox Originals")
    parser.add_argument("--episode-code", default="")
    parser.add_argument("--hook", default="")
    parser.add_argument("--synopsis", default="")
    parser.add_argument(
        "--content-type",
        default=None,
        choices=[
            "story-film",
            "science-film",
            "language-play",
            "math-adventure",
            "nature-film",
            "song",
            "parent-guide",
            "lesson",
            "other",
        ],
    )
    parser.add_argument("--age-band", default="6-7")
    parser.add_argument("--learning-goal", default="")
    parser.add_argument("--quality-score", type=int)
    parser.add_argument("--quality-rubric", default="")
    parser.add_argument("--runtime", default="")
    parser.add_argument("--cost", default="")
    parser.add_argument("--director-note", default="")
    parser.add_argument("--thumbnail", default="", help="Local JPEG/PNG/WebP thumbnail path (<=320KB)")
    parser.add_argument("--art-model", default="", help="Model or artist responsible for thumbnail art")
    parser.add_argument("--art-prompt", default="", help="Exact prompt or art direction used")
    parser.add_argument("--art-source-record", default="", help="Manifest path or immutable provenance record")
    parser.add_argument(
        "--art-license",
        choices=["original-storybox", "licensed", "public-domain"],
        default="",
    )
    parser.add_argument("--art-settings", default="", help="Generation settings or human art process")
    parser.add_argument("--art-rights-record", default="", help="Rights or license record")
    parser.add_argument(
        "--scene-provenance-file",
        default="",
        help="Factory manifest or JSON provenance record for all film scene art",
    )
    parser.add_argument(
        "--scene-manifest-url",
        default="",
        help="Immutable HTTPS URL for the uploaded factory scene manifest",
    )
    parser.add_argument(
        "--deliverable-art-provenance-file",
        default="",
        help="JSON visual provenance for a finished lesson or parent-guide artifact",
    )
    parser.add_argument(
        "--learn-metadata-file",
        default="",
        help="JSON file with Learn publication fields (topic, transcript, parentGuide, offlineCompanion, standardsAlignments, sourceNotes)",
    )
    parser.add_argument("--confirm-no-child-photo", action="store_true")
    parser.add_argument("--confirm-no-living-artist-imitation", action="store_true")
    parser.add_argument("--confirm-no-franchise", action="store_true")
    parser.add_argument("--video-url", default="")
    parser.add_argument("--video-file", default="", help="Local final video used to bind the review URL")
    parser.add_argument("--deliverable-url", default="", help="Finished non-video artifact URL")
    parser.add_argument("--deliverable-file", default="", help="Local final artifact used to bind its URL")
    parser.add_argument("--captions-url", default="")
    parser.add_argument("--captions-file", default="", help="Local final caption file used to bind its URL")
    parser.add_argument("--session-url", default="")
    parser.add_argument("--youtube-title", default="")
    parser.add_argument("--youtube-description", default="")
    parser.add_argument("--chapters-file", default="", help="Optional text file with YouTube chapter timestamps")
    args = parser.parse_args()

    token = os.environ.get("STORYBOX_DIRECTOR_INBOX_TOKEN", "").strip()
    if not token:
        print("Error: STORYBOX_DIRECTOR_INBOX_TOKEN environment variable is required.", file=sys.stderr)
        return 1
    endpoint = urllib.parse.urlparse(args.endpoint)
    if endpoint.scheme != "https" or not endpoint.netloc or endpoint.username or endpoint.password:
        print("Error: --endpoint must be a credential-free https:// URL.", file=sys.stderr)
        return 1
    if args.check_feedback:
        query = urllib.parse.urlencode({"feedback": args.check_feedback})
        feedback_request = urllib.request.Request(
            f"{args.endpoint}?{query}",
            headers={"Authorization": f"Bearer {token}"},
            method="GET",
        )
        try:
            with urllib.request.urlopen(feedback_request, timeout=30) as resp:
                print(resp.read().decode("utf-8"))
                return 0
        except urllib.error.HTTPError as err:
            detail = err.read().decode("utf-8", errors="replace")
            print(f"HTTP {err.code}: {detail}", file=sys.stderr)
            return 1
    if not args.title.strip():
        print("Error: --title is required when submitting a delivery.", file=sys.stderr)
        return 1
    if args.submission_id and not args.id:
        print(
            "Error: --submission-id requires --id so retries target the same inbox item.",
            file=sys.stderr,
        )
        return 1
    if args.thumbnail and not (
        args.art_model
        and args.art_prompt
        and args.art_source_record
        and args.art_license
        and args.art_settings
        and args.art_rights_record
        and args.confirm_no_child_photo
        and args.confirm_no_living_artist_imitation
        and args.confirm_no_franchise
    ):
        print(
            "Error: --thumbnail requires complete provenance and all three explicit safety confirmations.",
            file=sys.stderr,
        )
        return 1
    media_integrity = {}
    try:
        for url, path, key, label in (
            (args.video_url, args.video_file, "videoSha256", "Video"),
            (args.captions_url, args.captions_file, "captionsSha256", "Captions"),
            (args.deliverable_url, args.deliverable_file, "deliverableSha256", "Deliverable"),
        ):
            if bool(url) != bool(path):
                raise ValueError(f"{label} URL and local file must be supplied together.")
            if url and path:
                digest = file_sha256(path, label)
                require_content_addressed_url(url, digest, label)
                media_integrity[key] = digest
    except (FileNotFoundError, ValueError) as err:
        print(f"Error: {err}", file=sys.stderr)
        return 1

    chapters_text = ""
    if args.chapters_file:
        chapters_text = Path(args.chapters_file).read_text(encoding="utf-8")
    scene_provenance = None
    if args.scene_provenance_file:
        try:
            scene_manifest_path = Path(args.scene_provenance_file)
            scene_manifest_bytes = scene_manifest_path.read_bytes()
            scene_record = json.loads(scene_manifest_bytes.decode("utf-8"))
            if not isinstance(scene_record, dict):
                raise ValueError("scene provenance JSON must be an object")
            if isinstance(scene_record.get("scene_provenance"), dict):
                if not args.scene_manifest_url:
                    raise ValueError(
                        "--scene-manifest-url is required with a factory manifest"
                    )
                manifest_video_hash = str(scene_record.get("video_sha256") or "").lower()
                submitted_video_hash = media_integrity.get("videoSha256", "")
                if (
                    len(manifest_video_hash) != 64
                    or manifest_video_hash != submitted_video_hash
                ):
                    raise ValueError(
                        "factory scene manifest does not match the submitted video"
                    )
                scene_hash = hashlib.sha256(scene_manifest_bytes).hexdigest()
                require_content_addressed_url(
                    args.scene_manifest_url, scene_hash, "Scene manifest"
                )
                scene_provenance = {
                    **scene_record["scene_provenance"],
                    "sourceRecord": args.scene_manifest_url,
                    "contentHash": scene_hash,
                }
            else:
                scene_provenance = scene_record
        except (OSError, json.JSONDecodeError) as err:
            print(f"Error: invalid scene provenance file: {err}", file=sys.stderr)
            return 1
        except ValueError as err:
            print(f"Error: {err}", file=sys.stderr)
            return 1
    deliverable_art_provenance = None
    if args.deliverable_art_provenance_file:
        try:
            deliverable_art_provenance = json.loads(
                Path(args.deliverable_art_provenance_file).read_text(encoding="utf-8")
            )
            if not isinstance(deliverable_art_provenance, dict):
                raise ValueError("deliverable art provenance JSON must be an object")
            deliverable_hash = media_integrity.get("deliverableSha256", "")
            if not deliverable_hash:
                raise ValueError(
                    "--deliverable-art-provenance-file requires a deliverable file and URL"
                )
            if (
                str(deliverable_art_provenance.get("contentHash") or "").lower()
                != deliverable_hash
            ):
                raise ValueError(
                    "deliverable art provenance does not match the submitted deliverable"
                )
        except (OSError, json.JSONDecodeError, ValueError) as err:
            print(f"Error: invalid deliverable art provenance file: {err}", file=sys.stderr)
            return 1

    payload = {
        "title": args.title,
        "seriesTitle": args.series,
        "ageBand": args.age_band,
        "source": "Storybox Director",
    }
    if args.content_type:
        payload["contentType"] = args.content_type
    if args.submission_id:
        payload["submissionId"] = args.submission_id
    if scene_provenance:
        payload["sceneProvenance"] = scene_provenance
    if deliverable_art_provenance:
        payload["deliverableArtProvenance"] = deliverable_art_provenance
    if args.learn_metadata_file:
        try:
            learn_meta = json.loads(
                Path(args.learn_metadata_file).read_text(encoding="utf-8")
            )
            if not isinstance(learn_meta, dict):
                raise ValueError("learn metadata JSON must be an object")
            for key in (
                "topic",
                "transcript",
                "parentGuide",
                "offlineCompanion",
                "standardsAlignments",
                "sourceNotes",
            ):
                if key in learn_meta:
                    payload[key] = learn_meta[key]
        except (OSError, json.JSONDecodeError, ValueError) as err:
            print(f"Error: invalid learn metadata file: {err}", file=sys.stderr)
            return 1
    optional_fields = {
        "episodeCode": args.episode_code,
        "hook": args.hook,
        "synopsis": args.synopsis,
        "learningGoal": args.learning_goal,
        "qualityRubric": args.quality_rubric,
        "runtimeLabel": args.runtime,
        "estimatedCostUsd": args.cost,
        "directorNote": args.director_note,
        "videoUrl": args.video_url,
        "deliverableUrl": args.deliverable_url,
        "captionsUrl": args.captions_url,
        "sessionUrl": args.session_url,
        "youtubeTitle": args.youtube_title,
        "youtubeDescription": args.youtube_description,
        "chaptersText": chapters_text,
    }
    payload.update({key: value for key, value in optional_fields.items() if value})
    if args.quality_score is not None:
        payload["qualityScore"] = args.quality_score
    if media_integrity:
        payload["mediaIntegrity"] = media_integrity
    if args.thumbnail:
        thumbnail_data_url = load_thumbnail_data_url(args.thumbnail)
        payload["thumbnailDataUrl"] = thumbnail_data_url
        payload["artProvenance"] = {
            "model": args.art_model,
            "prompt": args.art_prompt,
            "sourceRecord": args.art_source_record,
            "contentHash": hashlib.sha256(thumbnail_data_url.encode("utf-8")).hexdigest(),
            "license": args.art_license,
            "generationSettings": args.art_settings,
            "rightsRecord": args.art_rights_record,
            "containsChildPhoto": False,
            "livingArtistImitation": False,
            "thirdPartyFranchise": False,
        }
    if args.id:
        payload["id"] = args.id

    req = urllib.request.Request(
        args.endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = resp.read().decode("utf-8")
            print(body)
            return 0
    except urllib.error.HTTPError as err:
        detail = err.read().decode("utf-8", errors="replace")
        print(f"HTTP {err.code}: {detail}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
