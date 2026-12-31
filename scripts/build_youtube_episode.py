#!/usr/bin/env python3
"""Storybox Studio YouTube Episode Factory.

Produces broadcast-ready 10-minute 1080p 30fps watercolor animated episodes
for Storybox Studio's original YouTube channel (100% original series IP).

Pipeline stages (all checkpointed and resumable):
  1. Script & Shot List JSON (28-32 visual beats across 4 acts + speaker tags)
  2. Character-anchored 16:9 watercolor plates (1920x1080) + 1280x720 thumbnail
  3. Non-looping 5s Mischief 2 first_frame -> last_frame scene bridges
  4. Multi-voice Gemini TTS + mood-matched procedural Cinema Audio (-14 LUFS)
  5. Headless 1080p 30fps H.264 MP4 FFmpeg render + SRT captions + YouTube chapters

Usage:
  python3 scripts/build_youtube_episode.py --list
  python3 scripts/build_youtube_episode.py --episode ep01-red-paper-boat --dry-run
  python3 scripts/build_youtube_episode.py --episode ep01-red-paper-boat --smoke-test --out /tmp/sb-smoke
  python3 scripts/build_youtube_episode.py --episode ep01-red-paper-boat --out ./factory/output
"""

from __future__ import annotations

import argparse
import base64
import concurrent.futures
import hashlib
import json
import math
import os
import random
import re
import shutil
import struct
import subprocess
import sys
import time
import urllib.parse
import urllib.request
import wave
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SERIES = REPO_ROOT / "factory" / "series" / "pippa-and-bramble.json"
OR_BASE = "https://openrouter.ai/api/v1"

SCRIPT_MODEL = os.environ.get("STORYBOX_FACTORY_SCRIPT_MODEL", "google/gemini-3.8-flash")
IMAGE_MODEL = os.environ.get("STORYBOX_FACTORY_IMAGE_MODEL", "google/gemini-nano-banana-3")
TTS_MODEL = os.environ.get("STORYBOX_FACTORY_TTS_MODEL", "google/gemini-3.8-flash-lite-tts")
VIDEO_MODEL = os.environ.get("STORYBOX_FACTORY_VIDEO_MODEL", "google/veo-3.1-fast")
FACTORY_ADMIN_EMAIL = "kllyjsn@gmail.com"
OR_PROVIDER = {"data_collection": "deny", "zdr": True, "allow_fallbacks": False}


def content_digest(*parts: str) -> str:
    h = hashlib.sha256()
    for part in parts:
        h.update(str(part).encode("utf-8"))
        h.update(b"\x00")
    return h.hexdigest()[:16]


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require_factory_admin(operator_email: str) -> str:
    normalized = (operator_email or "").strip().lower()
    if normalized != FACTORY_ADMIN_EMAIL:
        raise PermissionError(
            f"YouTube Episode Factory production runs are restricted to admin {FACTORY_ADMIN_EMAIL} only."
        )
    return normalized

VIDEO_WIDTH = 1920
VIDEO_HEIGHT = 1080
VIDEO_FPS = 30
_IS_VEO_MODEL = "veo" in VIDEO_MODEL.lower()
BRIDGE_DURATION_SEC = 8.0 if _IS_VEO_MODEL else 5.0
VIDEO_RESOLUTION = "1080p" if _IS_VEO_MODEL else "768p"
TITLE_CARD_SEC = 4.0
END_CARD_SEC = 8.0
AUDIO_SAMPLE_RATE = 48000

# Planning unit cost estimates (USD) for dry-run budgeting
EST_COST_SCRIPT_USD = 0.03
EST_COST_PER_IMAGE_USD = 0.035
EST_COST_PER_BRIDGE_USD = (
    0.40 if "veo-3.1-lite" in VIDEO_MODEL.lower() else (0.80 if _IS_VEO_MODEL else 0.10)
)
EST_COST_PER_TTS_BEAT_USD = 0.015

MOOD_PROFILES: dict[str, dict[str, Any]] = {
    "meadow": {
        "tempo_bpm": 74,
        "scale_hz": [261.63, 293.66, 329.63, 392.00, 440.00, 523.25],
        "chords": [[196.00, 261.63, 329.63], [174.61, 220.00, 261.63], [196.00, 246.94, 293.66], [196.00, 261.63, 329.63]],
    },
    "adventure": {
        "tempo_bpm": 84,
        "scale_hz": [293.66, 329.63, 369.99, 440.00, 493.88, 587.33],
        "chords": [[220.00, 293.66, 369.99], [196.00, 246.94, 293.66], [220.00, 277.18, 329.63], [220.00, 293.66, 369.99]],
    },
    "lullaby": {
        "tempo_bpm": 62,
        "scale_hz": [220.00, 261.63, 293.66, 329.63, 392.00, 440.00],
        "chords": [[174.61, 220.00, 261.63], [164.81, 196.00, 261.63], [146.83, 220.00, 261.63], [174.61, 220.00, 261.63]],
    },
    "winter": {
        "tempo_bpm": 68,
        "scale_hz": [246.94, 293.66, 329.63, 369.99, 440.00, 493.88],
        "chords": [[196.00, 246.94, 293.66], [164.81, 246.94, 329.63], [185.00, 220.00, 293.66], [196.00, 246.94, 293.66]],
    },
}


def find_font(bold: bool = False) -> str:
    candidates = (
        [
            "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
        ]
        if bold
        else [
            "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
        ]
    )
    for path in candidates:
        if os.path.exists(path):
            return path
    return ""


def escape_drawtext(text: str) -> str:
    return (
        str(text)
        .replace("\\", "\\\\")
        .replace(":", "\\:")
        .replace("'", "\\'")
        .replace("%", "\\%")
    )


def or_headers() -> dict[str, str]:
    api_key = os.environ.get("OPENROUTER_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("OPENROUTER_API_KEY environment variable is required for non-dry-run factory builds.")
    return {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
        "HTTP-Referer": "https://storybox-studio.netlify.app",
        "X-Title": "Storybox Studio YouTube Factory",
    }


def url_origin(url: str) -> str:
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return ""
    netloc = parts.netloc.lower()
    if parts.scheme == "https":
        netloc = netloc.removesuffix(":443")
    return f"{parts.scheme}://{netloc}"


def is_allowed_openrouter_url(url: str) -> bool:
    return url_origin(url) == url_origin(OR_BASE)


def is_allowed_download_url(url: str) -> bool:
    return url.lower().startswith("https://") or is_allowed_openrouter_url(url)


class _CheckedRedirectHandler(urllib.request.HTTPRedirectHandler):
    def __init__(self, is_allowed):
        self.is_allowed = is_allowed

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        downgrade = req.type == "https" and urllib.parse.urlsplit(newurl).scheme != "https"
        if downgrade or not self.is_allowed(newurl):
            fp.close()
            raise RuntimeError(f"Refusing redirect to URL origin: {url_origin(newurl)!r}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


API_OPENER = urllib.request.build_opener(_CheckedRedirectHandler(is_allowed_openrouter_url))
DOWNLOAD_OPENER = urllib.request.build_opener(_CheckedRedirectHandler(is_allowed_download_url))


def openrouter_request(url: str, data: bytes | None = None, method: str = "GET") -> urllib.request.Request:
    headers = or_headers()
    authorization = headers.pop("Authorization")
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    if is_allowed_openrouter_url(url):
        # Unredirected headers are never forwarded to a redirect target.
        req.add_unredirected_header("Authorization", authorization)
    return req


def http_json(url: str, payload: dict[str, Any] | None = None, method: str | None = None, timeout: int = 90) -> dict[str, Any]:
    if not is_allowed_openrouter_url(url):
        raise RuntimeError(f"Refusing to call non-allowlisted OpenRouter URL origin: {url_origin(url)!r}")
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = openrouter_request(url, data=data, method=method or ("POST" if data is not None else "GET"))
    with API_OPENER.open(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def probe_duration(path: Path) -> float:
    res = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return float(res.stdout.strip())


def load_series(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def find_episode(series: dict[str, Any], episode_id: str) -> dict[str, Any]:
    for ep in series.get("episodes", []):
        if ep.get("id") == episode_id:
            return ep
    available = ", ".join(ep.get("id", "?") for ep in series.get("episodes", []))
    raise SystemExit(f"Episode '{episode_id}' not found. Available: {available}")


def episode_target_minutes(series: dict[str, Any], episode: dict[str, Any], override: float | None = None) -> float:
    minutes = float(override if override is not None else episode.get("target_minutes", series.get("target_minutes", 10)))
    if not math.isfinite(minutes) or minutes <= 0:
        raise ValueError("Target minutes must be a positive, finite number.")
    return minutes


def estimate_episode_budget(series: dict[str, Any], beats: int, bridges: int, animate_all_beats: bool = False) -> dict[str, Any]:
    images = beats + 1  # beats + 1280x720 thumbnail
    art_usd = round(images * EST_COST_PER_IMAGE_USD, 2)
    bridge_usd = round(bridges * EST_COST_PER_BRIDGE_USD, 2)
    tts_usd = round(beats * EST_COST_PER_TTS_BEAT_USD, 2)
    animation_usd = round(beats * EST_COST_PER_BRIDGE_USD, 2) if animate_all_beats else 0.0
    total_usd = round(EST_COST_SCRIPT_USD + art_usd + bridge_usd + animation_usd + tts_usd, 2)
    return {
        "beats": beats,
        "images_including_thumbnail": images,
        "bridges": bridges,
        "script_usd": EST_COST_SCRIPT_USD,
        "art_usd": art_usd,
        "bridges_usd": bridge_usd,
        **({"beat_animations": beats, "beat_animations_usd": animation_usd} if animate_all_beats else {}),
        "tts_usd": tts_usd,
        "cinema_score_usd": 0.0,
        "ffmpeg_render_usd": 0.0,
        "estimated_total_usd": total_usd,
    }


def extract_json_object(raw: str) -> dict[str, Any]:
    cleaned = raw.strip()
    fence = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, flags=re.DOTALL)
    if fence:
        cleaned = fence.group(1)
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("Model response did not contain a JSON object.")
    return json.loads(cleaned[start : end + 1])


FOLEY_CUES = ("stream_splash", "leaves_rustle", "footsteps", "stones_clink", "crickets_twilight", "none")


def generate_episode_script(
    series: dict[str, Any], episode: dict[str, Any], out_dir: Path, target_beats: int, target_bridges: int,
    *, target_minutes: float | None = None, animate_all_beats: bool = False,
    interactive_pauses: bool = False, foley: bool = False,
) -> dict[str, Any]:
    script_path = out_dir / "script.json"
    target_minutes = episode_target_minutes(series, episode, target_minutes)
    extras = []
    if animate_all_beats:
        extras.append('- Every beat must have a "motion_prompt": describe one clear, gentle focal micro-action over five seconds. Keep a locked camera and watercolor continuity; avoid cuts, fast action, morphing, and new objects appearing.')
    if interactive_pauses:
        pause_count = max(1, round(target_minutes * 60 / 45) - 1)
        extras.append(
            f'- Weave {pause_count} short participatory look-and-count or See-Think-Wonder early-math moments, about every 45 seconds. '
            'Give each a warm question as its own line with "pause_after": 3.0, followed by a gentle count-along or answer in the same beat. '
            'Keep the same countable objects clearly visible and unchanged throughout the beat, including during the pause. '
            'Do not mark beats with counting pauses for scene bridges. '
            'Make the last act a quiet wind-down; place the final question before the bedtime close.'
        )
    if foley:
        extras.append(f'- Each beat must have "foley": one of {json.dumps(FOLEY_CUES)}, matching the focal action or background; choose "none" for quiet.')
    extra_requirements = "\n".join(extras)
    motion_field = '\n      "motion_prompt": "string",' if animate_all_beats else ""
    foley_field = '\n      "foley": "none",' if foley else ""
    pause_field = ', "pause_after": 3.0' if interactive_pauses else ""
    bible_hash = content_digest(
        SCRIPT_MODEL,
        str(target_minutes),
        series.get("visual_bible", ""),
        episode.get("title", ""),
        episode.get("premise", ""),
        json.dumps(episode.get("acts", []), sort_keys=True),
        json.dumps(episode.get("learn") or {}, sort_keys=True),
        *extras,
    )
    if script_path.exists():
        cached = json.loads(script_path.read_text(encoding="utf-8"))
        meta = cached.get("_meta") or {}
        if (
            meta.get("target_beats") == target_beats
            and meta.get("target_bridges") == target_bridges
            and meta.get("target_minutes") == target_minutes
            and meta.get("bible_hash") == bible_hash
        ):
            return cached

    acts = episode.get("acts", [])
    spoken_minutes = max(1.0, target_minutes - 0.35) if interactive_pauses else target_minutes
    min_words = int(spoken_minutes * 130)
    target_words_high = int(target_minutes * 150)
    words_per_beat_low = max(12, math.ceil(min_words / max(1, target_beats)))
    words_per_beat_high = max(words_per_beat_low + 10, math.ceil(target_words_high / max(1, target_beats)))
    if interactive_pauses:
        words_per_beat_low += 5
        words_per_beat_high += 5
    prompt = f"""You are the showrunner for "{series['series_title']}", a calm, warm, wholesome original watercolor bedtime animated series for children ages 3-8.

Create a complete {target_minutes:g}-minute episode screenplay in strict JSON for Episode {episode['episode_number']}: "{episode['title']}".
Premise: {episode['premise']}
Four Acts: {json.dumps(acts)}
Visual Bible (keep consistent in every scene): {series['visual_bible']}

Requirements:
{extra_requirements}
- Return exactly {target_beats} sequential visual beats evenly distributed across the 4 acts. Aim for {words_per_beat_low}-{words_per_beat_high} spoken words per beat and at least {min_words:,} spoken words total. Count only words inside lines[].text, not visual directions or metadata. Use full narration sentences even on beats with short questions.
- Mark exactly {target_bridges} beats (never the final beat) with `"bridge_to_next": true`, focusing on act transitions and emotional turning points where an animated first_frame->last_frame transition shines.
- Each beat has `"lines"`: an array of 1-3 short spoken items with `"speaker"` in `["narrator", "pippa", "friend"]` and `"text"` (warm, rhythmic, read-aloud prose, zero sound-effect brackets, strictly child-safe).
- `"mood"` must be one of `["meadow", "adventure", "lullaby", "winter"]`, easing into `"lullaby"` for Act 4.
- `"camera_move"` must be one of `["push_in", "detail_cut", "pull_back", "pan_right", "pan_left"]`.
- `"visual_prompt"`: vivid 16:9 watercolor scene description (2-3 sentences, no text/letters/watermarks).
- `"bridge_prompt"`: when `"bridge_to_next"` is true, a 1-sentence smooth non-looping 5-second transition from this beat into the next beat; otherwise `""`.
- Create wholly original characters, locations, dialogue, and imagery. Never reference, imitate, or name any existing franchise, studio, book, film, or protected character.

Return ONLY valid JSON with this exact shape:
{{
  "youtube_title": "string (max 80 chars, warm family-friendly title)",
  "youtube_description": "string (2 short welcoming paragraphs for parents)",
  "youtube_tags": ["string"],
  "thumbnail_prompt": "string (high-clarity iconic 16:9 watercolor hero frame of Pippa & Bramble for thumbnail, zero text)",
  "beats": [
    {{
      "id": "b01",
      "act": 1,
      "chapter_title": "string",
      "mood": "adventure",
      "camera_move": "push_in",
      "bridge_to_next": false,
      "visual_prompt": "string",
      "bridge_prompt": "",{motion_field}{foley_field}
      "lines": [{{"speaker": "narrator", "text": "string"{pause_field}}}]
    }}
  ]
}}"""

    messages = [{"role": "user", "content": prompt}]
    for _ in range(2):
        resp = http_json(
            f"{OR_BASE}/chat/completions",
            {
                "model": SCRIPT_MODEL,
                "provider": OR_PROVIDER,
                "temperature": 0.7,
                "max_tokens": 12000,
                "response_format": {"type": "json_object"},
                "messages": messages,
            },
            timeout=120,
        )
        content = resp["choices"][0]["message"]["content"]
        script = extract_json_object(content)
        beats = script.get("beats", [])
        if len(beats) != target_beats:
            raise RuntimeError(f"Expected exactly {target_beats} beats, got {len(beats)}")
        word_count = sum(
            len(str(line.get("text") or "").split())
            for beat in beats
            for line in beat.get("lines", [])
        )
        pause_beats = [
            beat for beat in beats
            if any(float(line.get("pause_after") or 0) >= 2.0 for line in beat.get("lines", []))
        ] if interactive_pauses else []
        problems = []
        if word_count < min_words:
            problems.append(
                f"The draft has {word_count} spoken words, {min_words - word_count} short of the {min_words} minimum. "
                "Expand the spoken narration with calm, specific story details, not filler."
            )
        if interactive_pauses and not pause_beats:
            problems.append('Include at least one interactive question line with "pause_after": 3.0 (minimum 2.0 seconds).')
        if not problems:
            break
        messages = [
            *messages,
            {"role": "assistant", "content": content},
            {"role": "user", "content": (
                " ".join(problems) + " " +
                f"Return the complete revised JSON with the same {target_beats} beats and all original requirements."
            )},
        ]
    else:
        if word_count < min_words:
            raise RuntimeError(
                f"Expected at least {min_words} spoken words for a {target_minutes:g}-minute episode, got {word_count}"
            )
        raise RuntimeError('Expected at least one interactive line with "pause_after" of 2.0 seconds or more.')
    for beat in [*pause_beats, beats[-1]]:
        beat["bridge_to_next"] = False
        beat["bridge_prompt"] = ""
    script["_meta"] = {
        "script_model": SCRIPT_MODEL,
        "target_minutes": target_minutes,
        "target_beats": target_beats,
        "target_bridges": target_bridges,
        "bible_hash": bible_hash,
    }
    if script_path.exists():
        backup_path = out_dir / f"script.backup.{int(time.time())}.json"
        shutil.copy2(script_path, backup_path)
    script_path.write_text(json.dumps(script, indent=2), encoding="utf-8")
    return script


def generate_watercolor_plate(visual_bible: str, prompt: str, out_png: Path, width: int = VIDEO_WIDTH, height: int = VIDEO_HEIGHT) -> float:
    full_prompt = (
        f"Create a warm, hand-painted cold-press watercolor children's picture-book film frame in 16:9 widescreen. "
        f"{visual_bible} Scene: {prompt}"
    )
    sig = content_digest(IMAGE_MODEL, f"{width}x{height}", full_prompt)
    hash_path = out_png.with_suffix(".sha256")
    provenance_path = out_png.with_suffix(".provenance.json")
    provenance = {
        "model": IMAGE_MODEL,
        "prompt": full_prompt,
        "aspect_ratio": "16:9",
        "resolution": f"{width}x{height}",
        "content_hash": sig,
    }
    if out_png.exists() and out_png.stat().st_size > 20000 and hash_path.exists() and hash_path.read_text(encoding="utf-8").strip() == sig:
        if not provenance_path.exists():
            provenance_path.write_text(
                json.dumps({**provenance, "generated_at_utc": "unknown (restored from cached artifact)"}, indent=2),
                encoding="utf-8",
            )
        return 0.0
    out_png.parent.mkdir(parents=True, exist_ok=True)
    data = http_json(
        f"{OR_BASE}/images",
        {
            "model": IMAGE_MODEL,
            "provider": OR_PROVIDER,
            "prompt": full_prompt,
            "aspect_ratio": "16:9",
            "response_format": "b64_json",
        },
        timeout=120,
    )
    raw_bytes = base64.b64decode(data["data"][0]["b64_json"])
    raw_path = out_png.with_suffix(".raw.bin")
    raw_path.write_bytes(raw_bytes)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(raw_path),
            "-vf",
            f"scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}",
            str(out_png),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    raw_path.unlink(missing_ok=True)
    hash_path.write_text(sig, encoding="utf-8")
    provenance_path.write_text(
        json.dumps(
            {
                **provenance,
                "generated_at_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    return EST_COST_PER_IMAGE_USD


def bridge_frame_data_url(png_bytes: bytes) -> str:
    jpeg = subprocess.run(
        [
            "ffmpeg", "-v", "error", "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0",
            "-vf", "scale=1280:720", "-frames:v", "1", "-c:v", "mjpeg", "-q:v", "3",
            "-threads", "1", "-f", "image2pipe", "pipe:1",
        ],
        input=png_bytes,
        stdout=subprocess.PIPE,
        check=True,
    ).stdout
    if not jpeg:
        raise ValueError("FFmpeg produced no JPEG for the bridge frame.")
    return f"data:image/jpeg;base64,{base64.b64encode(jpeg).decode('ascii')}"


def generate_bridge_clip(
    visual_bible: str,
    beat: dict[str, Any],
    next_beat: dict[str, Any],
    first_png: Path,
    last_png: Path,
    out_mp4: Path,
) -> float:
    dur_sec = int(round(BRIDGE_DURATION_SEC))
    prompt = (
        f"Gentle 2D hand-painted cold-press watercolor picture-book film transition. {visual_bible} "
        f"Transition smoothly over {dur_sec} seconds without looping or cutting from {beat.get('chapter_title', 'this scene')} "
        f"into {next_beat.get('chapter_title', 'the next scene')}. "
        f"{beat.get('bridge_prompt') or 'Fluid continuous camera glide and gentle character motion landing seamlessly on the exact next scene composition.'} "
        "Strictly wholesome and child-safe. No text, letters, logos, or watermarks."
    )
    return generate_motion_clip(prompt, first_png, out_mp4, f"Bridge clip {beat.get('id', out_mp4.name)}", last_png=last_png)


def generate_beat_animation(visual_bible: str, beat: dict[str, Any], first_png: Path, out_mp4: Path) -> float:
    dur_sec = int(round(BRIDGE_DURATION_SEC))
    dur_label = "five" if dur_sec == 5 else str(dur_sec)
    prompt = (
        f"Gentle 2D cold-press watercolor picture-book animation. {visual_bible} "
        f"Use the first frame as the exact composition. Animate only one gentle focal action over {dur_label} seconds: "
        f"{beat.get('motion_prompt') or 'Let a focal detail in the existing scene move softly.'} "
        "Ease into and out of the motion. Keep the camera fixed and preserve all characters, "
        "objects, colors and counts. No cuts, zoom, flashes, or text. Wholesome and child-safe."
    )
    return generate_motion_clip(prompt, first_png, out_mp4, f"Beat animation {out_mp4.name}")


def generate_motion_clip(prompt: str, first_png: Path, out_mp4: Path, label: str, last_png: Path | None = None) -> float:
    frames = {"first_frame": first_png.read_bytes()}
    if last_png is not None:
        frames["last_frame"] = last_png.read_bytes()
    frame_hashes = {f"{role}_sha256": hashlib.sha256(data).hexdigest() for role, data in frames.items()}
    sig = content_digest(VIDEO_MODEL, str(int(BRIDGE_DURATION_SEC)), prompt, *frame_hashes.values())
    meta_path = out_mp4.with_suffix(".json")
    pending_path = out_mp4.with_suffix(".pending.json")
    if out_mp4.exists() and meta_path.exists() and out_mp4.stat().st_size > 80000:
        cached_meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if cached_meta.get("content_hash") == sig:
            cached_meta.update(
                {
                    "model": VIDEO_MODEL,
                    "prompt": prompt,
                    "duration_s": round(probe_duration(out_mp4), 2),
                    **frame_hashes,
                }
            )
            meta_path.write_text(json.dumps(cached_meta, indent=2), encoding="utf-8")
            return float(cached_meta.get("cost_usd", 0.0))

    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    poll_url = ""
    if pending_path.exists():
        pending = json.loads(pending_path.read_text(encoding="utf-8"))
        if pending.get("content_hash") == sig and pending.get("polling_url"):
            poll_url = str(pending["polling_url"])

    if not poll_url:
        job = http_json(
            f"{OR_BASE}/videos",
            {
                "model": VIDEO_MODEL,
                "provider": OR_PROVIDER,
                "prompt": prompt,
                "duration": int(BRIDGE_DURATION_SEC),
                "resolution": VIDEO_RESOLUTION,
                "aspect_ratio": "16:9",
                "generate_audio": False,
                "frame_images": [
                    {"type": "image_url", "image_url": {"url": bridge_frame_data_url(data)}, "frame_type": role}
                    for role, data in frames.items()
                ],
            },
            timeout=90,
        )
        poll_url = job.get("polling_url") or f"{OR_BASE}/videos/{job['id']}"
        if poll_url.startswith("/"):
            poll_url = f"https://openrouter.ai{poll_url}"
        pending_path.write_text(
            json.dumps({"job_id": job.get("id", ""), "polling_url": poll_url, "content_hash": sig}),
            encoding="utf-8",
        )

    for _ in range(90):
        time.sleep(5)
        st = http_json(poll_url, timeout=45)
        status = st.get("status")
        if status == "completed":
            video_url = st["unsigned_urls"][0]
            if not is_allowed_download_url(video_url):
                raise RuntimeError(f"Refusing non-HTTPS bridge download URL: {url_origin(video_url)!r}")
            req = openrouter_request(video_url)
            with DOWNLOAD_OPENER.open(req, timeout=120) as vr:
                out_mp4.write_bytes(vr.read())
            cost = float((st.get("usage") or {}).get("cost") or EST_COST_PER_BRIDGE_USD)
            meta_path.write_text(
                json.dumps(
                    {
                        "model": VIDEO_MODEL,
                        "prompt": prompt,
                        "cost_usd": round(cost, 4),
                        "duration_s": round(probe_duration(out_mp4), 2),
                        "content_hash": sig,
                        **frame_hashes,
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
            pending_path.unlink(missing_ok=True)
            return cost
        if status in ("failed", "cancelled", "expired"):
            pending_path.unlink(missing_ok=True)
            raise RuntimeError(f"{label} {status}: {st.get('error')}")
    raise RuntimeError(f"{label} timed out while polling.")


def synthesize_tts_line(text: str, voice_cfg: dict[str, str], out_wav: Path) -> None:
    sig = content_digest(TTS_MODEL, voice_cfg.get("voice", "Charon"), voice_cfg.get("instructions", ""), text)
    hash_path = out_wav.with_suffix(".sha256")
    if out_wav.exists() and out_wav.stat().st_size > 4000 and hash_path.exists() and hash_path.read_text(encoding="utf-8").strip() == sig:
        return
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    req = openrouter_request(
        f"{OR_BASE}/audio/speech",
        data=json.dumps(
            {
                "model": TTS_MODEL,
                "provider": OR_PROVIDER,
                "input": text,
                "voice": voice_cfg.get("voice", "Charon"),
                "response_format": "wav",
                "instructions": voice_cfg.get("instructions", "Warm, gentle children's storyteller."),
            }
        ).encode("utf-8"),
        method="POST",
    )
    with API_OPENER.open(req, timeout=90) as resp:
        raw_wav = out_wav.with_suffix(".raw.wav")
        raw_wav.write_bytes(resp.read())
    # Normalize every line to 48kHz stereo PCM so concatenation is seamless
    subprocess.run(
        ["ffmpeg", "-y", "-i", str(raw_wav), "-ar", str(AUDIO_SAMPLE_RATE), "-ac", "2", "-c:a", "pcm_s16le", str(out_wav)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    raw_wav.unlink(missing_ok=True)
    hash_path.write_text(sig, encoding="utf-8")


def write_silence_wav(out_wav: Path, duration_sec: float) -> None:
    frames = max(1, int(round(duration_sec * AUDIO_SAMPLE_RATE)))
    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(AUDIO_SAMPLE_RATE)
        wf.writeframes(b"\x00\x00\x00\x00" * frames)


def concat_wavs(wav_paths: list[Path], out_wav: Path, pause_sec: float = 0.0) -> float:
    return concat_wavs_with_pauses(
        wav_paths, out_wav,
        [{"pause_after": pause_sec}] * max(0, len(wav_paths) - 1) + [{"pause_after": 0.0}] if wav_paths else [],
    )


def concat_wavs_with_pauses(
    wav_paths: list[Path], out_wav: Path, line_timings: list[dict[str, Any]],
) -> float:
    if len(wav_paths) != len(line_timings):
        raise ValueError("Each narration WAV needs one line timing.")
    for idx, line in enumerate(line_timings):
        pause = float(line.get("pause_after", 0.45 if idx < len(wav_paths) - 1 else 0.0))
        if not math.isfinite(pause) or pause < 0:
            raise ValueError("Narration pauses must be finite and non-negative.")
        line["pause_after"] = pause
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_wav), "wb") as out_wf:
        out_wf.setnchannels(2)
        out_wf.setsampwidth(2)
        out_wf.setframerate(AUDIO_SAMPLE_RATE)
        for idx, p in enumerate(wav_paths):
            with wave.open(str(p), "rb") as in_wf:
                out_wf.writeframes(in_wf.readframes(in_wf.getnframes()))
            out_wf.writeframes(b"\x00\x00\x00\x00" * round(line_timings[idx]["pause_after"] * AUDIO_SAMPLE_RATE))
    return probe_duration(out_wav) if wav_paths else 0.0


def synthesize_cinema_score_wav(
    out_wav: Path,
    total_duration_sec: float,
    beat_timings: list[dict[str, Any]],
) -> None:
    """Pure-Python procedural acoustic Cinema Audio bed (48kHz stereo WAV, $0 cost).

    Shifts harmony/tempo per beat mood and places subtle warm chimes at scene changes.
    """
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    sr = 24000  # Fast synthesis at 24kHz, resampled to 48kHz during FFmpeg mix
    total_samples = max(sr, int(math.ceil(total_duration_sec * sr)))
    buf_l = [0.0] * total_samples
    buf_r = [0.0] * total_samples

    def add_tone(start_s: float, dur_s: float, hz: float, amp: float, pan: float = 0.0, warm_tri: bool = False) -> None:
        i0 = max(0, int(start_s * sr))
        n = max(1, int(dur_s * sr))
        i1 = min(total_samples, i0 + n)
        if i1 <= i0:
            return
        atk = max(1, int(min(0.08, dur_s * 0.2) * sr))
        rel = max(1, int(min(0.35, dur_s * 0.45) * sr))
        gain_l = amp * (0.5 - pan * 0.25)
        gain_r = amp * (0.5 + pan * 0.25)
        w = 2.0 * math.pi * hz / sr
        for idx in range(i0, i1):
            k = idx - i0
            env = 1.0
            if k < atk:
                env = k / atk
            elif k > (i1 - i0) - rel:
                env = max(0.0, ((i1 - i0) - k) / rel)
            phase = w * k
            sample = math.sin(phase)
            if warm_tri:
                sample = 0.72 * sample + 0.22 * math.sin(2.0 * phase) + 0.06 * math.sin(3.0 * phase)
            val = sample * env
            buf_l[idx] += val * gain_l
            buf_r[idx] += val * gain_r

    # Build mood timeline across the episode
    spans = beat_timings if beat_timings else [{"start": 0.0, "end": total_duration_sec, "mood": "meadow"}]
    pattern = [0, 2, 4, 2, 3, 5, 4, 1]
    cursor = 0.0
    bar_idx = 0
    while cursor < total_duration_sec - 0.5:
        active_mood = "lullaby"
        for sp in spans:
            if sp["start"] <= cursor < sp["end"]:
                active_mood = sp.get("mood", "meadow")
                break
        profile = MOOD_PROFILES.get(active_mood, MOOD_PROFILES["meadow"])
        beat_s = 60.0 / profile["tempo_bpm"]
        bar_s = beat_s * 4.0
        chord = profile["chords"][bar_idx % len(profile["chords"])]
        for ci, hz in enumerate(chord):
            add_tone(cursor, min(bar_s * 1.06, total_duration_sec - cursor), hz, 0.085, pan=(ci - 1) * 0.35, warm_tri=False)
        for step in range(8):
            t_note = cursor + step * (beat_s / 2.0)
            if t_note >= total_duration_sec - 0.25:
                break
            note_hz = profile["scale_hz"][(pattern[step] + (bar_idx % 3)) % len(profile["scale_hz"])]
            vel = 0.095 if step % 4 == 0 else 0.055
            add_tone(t_note, beat_s * 1.3, note_hz, vel, pan=0.25 if step % 2 == 0 else -0.25, warm_tri=True)
        cursor += bar_s
        bar_idx += 1

    # Gentle transition chimes at beat changes
    for idx, sp in enumerate(beat_timings):
        if idx == 0:
            continue
        profile = MOOD_PROFILES.get(sp.get("mood", "meadow"), MOOD_PROFILES["meadow"])
        chime_hz = profile["scale_hz"][-1] * 2.0
        add_tone(sp["start"], 1.15, chime_hz, 0.06, pan=0.0, warm_tri=False)

    # Fade in/out and write 16-bit PCM WAV
    fade_in = int(min(1.8, total_duration_sec * 0.15) * sr)
    fade_out = int(min(2.5, total_duration_sec * 0.2) * sr)
    pcm = bytearray(total_samples * 4)
    for i in range(total_samples):
        env = 1.0
        if i < fade_in:
            env = i / max(1, fade_in)
        elif i >= total_samples - fade_out:
            env = max(0.0, (total_samples - i) / max(1, fade_out))
        sl = max(-32767, min(32767, int(buf_l[i] * env * 32767)))
        sr_val = max(-32767, min(32767, int(buf_r[i] * env * 32767)))
        struct.pack_into("<hh", pcm, i * 4, sl, sr_val)

    with wave.open(str(out_wav), "wb") as wf:
        wf.setnchannels(2)
        wf.setsampwidth(2)
        wf.setframerate(sr)
        wf.writeframes(pcm)


def synthesize_foley_wav(out_wav: Path, total_duration_sec: float, beat_timings: list[dict[str, Any]]) -> None:
    cues = {
        # (spacing, length, noise smoothing, pitch, gain)
        "stream_splash": (2.7, 0.95, 0.09, 160, 3900),
        "leaves_rustle": (3.7, 1.15, 0.24, 0, 3200),
        "footsteps": (1.10, 0.29, 0.035, 95, 3500),
        "stones_clink": (2.3, 0.24, 0.15, 560, 1500),
        "crickets_twilight": (3.4, 0.54, 0.25, 1840, 720),
    }
    rate = AUDIO_SAMPLE_RATE
    frames = max(0, round(total_duration_sec * rate))
    rng = random.Random(0)
    cursor = 0
    out_wav.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(out_wav), "wb") as out:
        out.setparams((2, 2, rate, 0, "NONE", "not compressed"))

        def silence(count: int) -> None:
            for pos in range(0, count, rate):
                out.writeframesraw(bytes(4 * min(rate, count - pos)))

        for beat in beat_timings:
            cue = beat.get("foley")
            if cue not in cues:
                continue
            spacing, length, smoothing, pitch, gain = cues[cue]
            event = max(cursor, round((float(beat["start"]) + 0.25) * rate))
            stop = min(frames, round(float(beat["end"]) * rate))
            while event < stop:
                count = min(round(length * rate), stop - event)
                silence(event - cursor)
                data = bytearray(count * 4)
                noise = 0.0
                for i in range(count):
                    t = i / rate
                    noise += smoothing * (rng.uniform(-1, 1) - noise)
                    env = min(1.0, i / (rate * 0.04)) * (1.0 - i / count) ** 2
                    tone = math.sin(math.tau * pitch * t) if pitch else 0.0
                    if cue == "crickets_twilight":
                        env *= math.sin(math.pi * 6 * t) ** 2
                    sample = int(gain * env * (noise + 0.28 * tone))
                    struct.pack_into("<hh", data, i * 4, sample, int(sample * 0.88))
                out.writeframesraw(data)
                cursor = event + count
                event += round(spacing * rate)
        silence(frames - cursor)


def mix_and_master_audio(
    narration_wav: Path, score_wav: Path, out_wav: Path, intro_sec: float, foley_wav: Path | None = None,
) -> float:
    """Mix narration (delayed by intro_sec) over ducked Cinema Audio and master to -14 LUFS."""
    delay_ms = int(round(intro_sec * 1000))
    foley_filter = f"[2:a]aresample={AUDIO_SAMPLE_RATE},volume=0.10[foley];" if foley_wav else ""
    foley_mix = "[foley]" if foley_wav else ""
    filter_complex = (
        f"[0:a]aresample={AUDIO_SAMPLE_RATE},adelay={delay_ms}|{delay_ms},volume=1.0[narr];"
        f"[1:a]aresample={AUDIO_SAMPLE_RATE},volume=0.30[score];"
        f"{foley_filter}[narr][score]{foley_mix}amix=inputs={3 if foley_wav else 2}:duration=longest:dropout_transition=2:normalize=0,"
        "loudnorm=I=-14:TP=-1.5:LRA=11[out]"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(narration_wav),
            "-i",
            str(score_wav),
            *(["-i", str(foley_wav)] if foley_wav else []),
            "-filter_complex",
            filter_complex,
            "-map",
            "[out]",
            "-ar",
            str(AUDIO_SAMPLE_RATE),
            "-ac",
            "2",
            "-c:a",
            "pcm_s16le",
            str(out_wav),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return probe_duration(out_wav)


def render_card_video(out_mp4: Path, title: str, subtitle: str, duration_sec: float, backdrop_png: Path | None = None) -> None:
    font_bold = find_font(bold=True)
    font_reg = find_font(bold=False)
    font_b = f":fontfile={font_bold}" if font_bold else ""
    font_r = f":fontfile={font_reg}" if font_reg else ""
    title_txt = out_mp4.with_suffix(".title.txt")
    subtitle_txt = out_mp4.with_suffix(".subtitle.txt")
    title_txt.write_text(str(title), encoding="utf-8")
    subtitle_txt.write_text(str(subtitle), encoding="utf-8")
    title_tf = escape_drawtext(str(title_txt.resolve()))
    subtitle_tf = escape_drawtext(str(subtitle_txt.resolve()))
    fade_out_st = max(0.2, duration_sec - 0.7)

    if backdrop_png and backdrop_png.exists():
        vf = (
            f"scale={VIDEO_WIDTH}:{VIDEO_HEIGHT}:force_original_aspect_ratio=increase,crop={VIDEO_WIDTH}:{VIDEO_HEIGHT},"
            "gblur=sigma=14,eq=brightness=-0.18:saturation=0.85,"
            f"drawbox=x=0:y=0:w=iw:h=ih:color=#181d26@0.52:t=fill,"
            f"drawtext=textfile='{title_tf}':expansion=none{font_b}:fontcolor=#fff8ec:fontsize=74:x=(w-text_w)/2:y=(h-text_h)/2-36,"
            f"drawtext=textfile='{subtitle_tf}':expansion=none{font_r}:fontcolor=#e7d7bf:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2+54,"
            f"fade=t=in:st=0:d=0.65,fade=t=out:st={fade_out_st:.2f}:d=0.65"
        )
        cmd = [
            "ffmpeg",
            "-y",
            "-loop",
            "1",
            "-i",
            str(backdrop_png),
            "-t",
            f"{duration_sec:.2f}",
            "-r",
            str(VIDEO_FPS),
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "19",
            str(out_mp4),
        ]
    else:
        vf = (
            f"drawtext=textfile='{title_tf}':expansion=none{font_b}:fontcolor=#2d241e:fontsize=74:x=(w-text_w)/2:y=(h-text_h)/2-36,"
            f"drawtext=textfile='{subtitle_tf}':expansion=none{font_r}:fontcolor=#6b5848:fontsize=34:x=(w-text_w)/2:y=(h-text_h)/2+54,"
            f"fade=t=in:st=0:d=0.65,fade=t=out:st={fade_out_st:.2f}:d=0.65"
        )
        cmd = [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            f"color=c=#f6efe3:s={VIDEO_WIDTH}x{VIDEO_HEIGHT}:r={VIDEO_FPS}:d={duration_sec:.2f}",
            "-vf",
            vf,
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "19",
            str(out_mp4),
        ]
    try:
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    finally:
        title_txt.unlink(missing_ok=True)
        subtitle_txt.unlink(missing_ok=True)


def render_watercolor_beat_segment(png_path: Path, out_mp4: Path, duration_sec: float, camera_move: str, settle_for_bridge: bool) -> None:
    """Render a smooth 1080p 30fps Ken Burns segment for a watercolor beat."""
    frames = max(15, int(round(duration_sec * VIDEO_FPS)))
    if settle_for_bridge:
        # Gentle push-in that eases back to zoom=1.0 on the final frame so the Mischief 2 bridge is seamless
        z_expr = f"1+0.06*sin(PI*on/{frames})"
        x_expr = "iw/2-(iw/zoom/2)"
        y_expr = "ih/2-(ih/zoom/2)"
    elif camera_move == "pull_back":
        z_expr = f"max(1.0,1.10-0.08*(on/{frames}))"
        x_expr = "iw/2-(iw/zoom/2)"
        y_expr = "ih/2-(ih/zoom/2)"
    elif camera_move == "detail_cut":
        z_expr = f"min(1.16,1.06+0.08*(on/{frames}))"
        x_expr = "iw*0.46-(iw/zoom/2)"
        y_expr = "ih*0.46-(ih/zoom/2)"
    elif camera_move == "pan_right":
        z_expr = "1.08"
        x_expr = f"(iw-iw/zoom)*(0.2+0.6*(on/{frames}))"
        y_expr = "ih/2-(ih/zoom/2)"
    elif camera_move == "pan_left":
        z_expr = "1.08"
        x_expr = f"(iw-iw/zoom)*(0.8-0.6*(on/{frames}))"
        y_expr = "ih/2-(ih/zoom/2)"
    else:
        z_expr = f"min(1.10,1.01+0.09*(on/{frames}))"
        x_expr = "iw/2-(iw/zoom/2)"
        y_expr = "ih/2-(ih/zoom/2)"

    vf = (
        f"scale={VIDEO_WIDTH}:{VIDEO_HEIGHT}:force_original_aspect_ratio=increase,crop={VIDEO_WIDTH}:{VIDEO_HEIGHT},"
        f"zoompan=z='{z_expr}':x='{x_expr}':y='{y_expr}':d={frames}:s={VIDEO_WIDTH}x{VIDEO_HEIGHT}:fps={VIDEO_FPS}"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(png_path),
            "-vf",
            vf,
            "-t",
            f"{duration_sec:.3f}",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "19",
            str(out_mp4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def normalize_bridge_segment(bridge_mp4: Path, out_mp4: Path, target_duration_sec: float) -> None:
    """Normalize a 768p Mischief 2 bridge clip to 1080p 30fps without looping."""
    actual = max(0.5, probe_duration(bridge_mp4))
    pts_scale = target_duration_sec / actual
    vf = (
        f"setpts={pts_scale:.4f}*PTS,"
        f"scale={VIDEO_WIDTH}:{VIDEO_HEIGHT}:force_original_aspect_ratio=increase,crop={VIDEO_WIDTH}:{VIDEO_HEIGHT},"
        f"fps={VIDEO_FPS}"
    )
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-i",
            str(bridge_mp4),
            "-an",
            "-vf",
            vf,
            "-t",
            f"{target_duration_sec:.3f}",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-pix_fmt",
            "yuv420p",
            "-crf",
            "19",
            str(out_mp4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def normalize_beat_animation_segment(anim_mp4: Path, out_mp4: Path, target_duration_sec: float) -> None:
    actual = probe_duration(anim_mp4)
    if not math.isfinite(actual) or actual <= 0 or not math.isfinite(target_duration_sec) or target_duration_sec <= 0:
        raise ValueError("Animation source and target durations must be positive and finite.")
    size_filter = (
        f"scale={VIDEO_WIDTH}:{VIDEO_HEIGHT}:force_original_aspect_ratio=increase,"
        f"crop={VIDEO_WIDTH}:{VIDEO_HEIGHT},setsar=1"
    )
    cmd = ["ffmpeg", "-y", "-loglevel", "error", "-filter_threads", "2", "-filter_complex_threads", "2"]
    target_frames = max(1, round(target_duration_sec * VIDEO_FPS))
    target_args = [
        "-frames:v", str(target_frames), "-an", "-c:v", "libx264",
        "-preset", "fast", "-pix_fmt", "yuv420p", "-crf", "19", str(out_mp4),
    ]
    stretch = min(target_duration_sec, actual * 1.45) if target_duration_sec > actual * 1.5 else target_duration_sec
    forward_frames = min(target_frames, max(1, round(stretch * VIDEO_FPS)))
    forward = (
        f"setpts={max(1, stretch / actual):.9f}*(PTS-STARTPTS),fps={VIDEO_FPS},{size_filter},format=yuv420p,"
        f"tpad=stop_mode=clone:stop={forward_frames},trim=end_frame={forward_frames}"
    )
    settle_frames = target_frames - forward_frames
    if not settle_frames:
        subprocess.run(cmd + ["-i", str(anim_mp4), "-vf", forward] + target_args, check=True)
        return

    zoom = f"1+0.025*(1-cos(PI*on/{max(1, settle_frames - 1)}))"
    graph = (
        f"[0:v]{forward},split[motion][tail];"
        f"[tail]trim=start_frame={forward_frames - 1},setpts=PTS-STARTPTS,"
        f"zoompan=z='{zoom}':x='iw/2-iw/(2*zoom)':y='ih/2-ih/(2*zoom)'"
        f":d={settle_frames}:s={VIDEO_WIDTH}x{VIDEO_HEIGHT}:fps={VIDEO_FPS}[settle];"
        f"[motion][settle]concat=n=2:v=1:a=0,settb=1/{VIDEO_FPS},setpts=N,"
        f"tpad=stop_mode=clone:stop=1,fps={VIDEO_FPS}[out]"
    )
    subprocess.run(
        cmd + ["-i", str(anim_mp4), "-filter_complex", graph, "-map", "[out]"] + target_args,
        check=True,
    )


def render_contact_sheet(plates: list[Path], out_png: Path) -> None:
    if not plates:
        raise ValueError("A contact sheet needs at least one plate.")
    columns = min(4, len(plates))
    rows = math.ceil(len(plates) / columns)
    subprocess.run(
        [
            "ffmpeg", "-y", "-loglevel", "error", "-filter_threads", "2",
            "-f", "image2pipe", "-c:v", "png", "-i", "pipe:0", "-frames:v", "1",
            "-vf", f"scale=320:180,tile={columns}x{rows}:margin=8:padding=8:color=white",
            "-threads", "1", str(out_png),
        ],
        input=b"".join(plate.read_bytes() for plate in plates),
        check=True,
    )


def format_srt_time(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hrs, rem = divmod(ms_total, 3600000)
    mins, rem = divmod(rem, 60000)
    secs, ms = divmod(rem, 1000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def format_yt_chapter_time(seconds: float) -> str:
    sec_total = max(0, int(round(seconds)))
    mins, secs = divmod(sec_total, 60)
    return f"{mins:02d}:{secs:02d}"


def split_caption_chunks(text: str, max_words: int = 11, max_chars: int = 76) -> list[str]:
    words = text.split()
    if not words:
        return []
    chunks: list[str] = []
    current: list[str] = []
    for word in words:
        candidate = " ".join(current + [word])
        if current and (len(current) >= max_words or len(candidate) > max_chars):
            chunks.append(" ".join(current))
            current = [word]
        else:
            current.append(word)
    if current:
        chunks.append(" ".join(current))
    return chunks


def write_srt(out_srt: Path, beat_timings: list[dict[str, Any]]) -> None:
    entries = []
    idx = 1
    for bt in beat_timings:
        line_timings = bt.get("line_timings") or []
        if line_timings:
            cursor = float(bt["start"])
            for lt in line_timings:
                line_text = str(lt.get("text") or "").strip()
                line_dur = max(0.001, float(lt.get("duration") or 0.001))
                pause_after = max(0.0, float(lt.get("pause_after") or 0.0))
                if not line_text:
                    cursor += line_dur + pause_after
                    continue
                chunks = split_caption_chunks(line_text)
                total_weight = sum(max(1, len(c)) for c in chunks)
                line_end = min(float(bt["end"]), cursor + line_dur)
                sub_cursor = cursor
                for ci, chunk in enumerate(chunks):
                    frac = max(1, len(chunk)) / total_weight
                    end = line_end if ci == len(chunks) - 1 else min(line_end, sub_cursor + line_dur * frac)
                    entries.append(f"{idx}\n{format_srt_time(sub_cursor)} --> {format_srt_time(end)}\n{chunk}\n")
                    sub_cursor = end
                    idx += 1
                cursor = line_end + pause_after
            continue

        text = " ".join(line["text"].strip() for line in bt.get("lines", []) if line.get("text")).strip()
        if not text:
            continue
        chunks = split_caption_chunks(text)
        total_weight = sum(max(1, len(c)) for c in chunks)
        start = float(bt["start"])
        span = max(0.5, float(bt["end"]) - start)
        cursor = start
        for ci, chunk in enumerate(chunks):
            frac = max(1, len(chunk)) / total_weight
            end = float(bt["end"]) if ci == len(chunks) - 1 else min(float(bt["end"]), cursor + span * frac)
            entries.append(f"{idx}\n{format_srt_time(cursor)} --> {format_srt_time(end)}\n{chunk}\n")
            cursor = end
            idx += 1
    out_srt.write_text("\n".join(entries), encoding="utf-8")


def build_youtube_metadata(
    series: dict[str, Any],
    episode: dict[str, Any],
    script: dict[str, Any],
    beat_timings: list[dict[str, Any]],
) -> dict[str, Any]:
    # YouTube requires the first chapter at 00:00 and every chapter >= 10 seconds long.
    chapters: list[str] = []
    last_sec = -10.0
    seen_acts: set[int] = set()
    for bt in beat_timings:
        act = int(bt.get("act", 1))
        if act in seen_acts:
            continue
        seen_acts.add(act)
        title = bt.get("chapter_title", f"Act {act}")
        if not chapters:
            chapters.append(f"00:00 {title}")
            last_sec = 0.0
            continue
        start_sec = float(bt["start"])
        if start_sec - last_sec >= 10.0:
            chapters.append(f"{format_yt_chapter_time(start_sec)} {title}")
            last_sec = start_sec
    if not chapters:
        chapters = [f"00:00 {episode.get('title', 'Opening')}"]
    desc_body = script.get("youtube_description", episode.get("premise", ""))
    full_description = (
        f"{desc_body}\n\n"
        f"{series.get('website_cta', 'Create your own family bedtime movie at storyboxstudio.com')}\n\n"
        "Chapters:\n" + "\n".join(chapters)
    )
    return {
        "title": script.get("youtube_title") or f"{series['series_title']}: {episode['title']} | Storybox Studio",
        "description": full_description,
        "chapters": chapters,
        "tags": script.get("youtube_tags", ["bedtime story", "kids animated story", "watercolor animation", "Storybox Studio"]),
        "made_for_kids": bool(series.get("made_for_kids", True)),
        "episode_id": episode["id"],
        "series_id": series["series_id"],
    }


def create_smoke_test_assets(work_dir: Path, series: dict[str, Any], episode: dict[str, Any]) -> tuple[dict[str, Any], list[Path], dict[int, Path], list[Path]]:
    """Generate synthetic test plates, bridge clip, and narration tones ($0 API spend) to verify FFmpeg mastering."""
    art_dir = work_dir / "art"
    bridges_dir = work_dir / "bridges"
    audio_dir = work_dir / "audio"
    art_dir.mkdir(parents=True, exist_ok=True)
    bridges_dir.mkdir(parents=True, exist_ok=True)
    audio_dir.mkdir(parents=True, exist_ok=True)

    palette = ["#d9c7a8", "#9eb7a3", "#8ea7bf", "#45506b"]
    beats = [
        {
            "id": f"b0{i+1}",
            "act": i + 1,
            "chapter_title": episode["acts"][i] if i < len(episode.get("acts", [])) else f"Act {i+1}",
            "mood": "lullaby" if i == 3 else episode.get("mood", "meadow"),
            "camera_move": ["push_in", "detail_cut", "pan_right", "pull_back"][i],
            "bridge_to_next": i == 0,
            "lines": [{"speaker": "narrator", "text": f"Scene {i+1} of {episode['title']}."}],
        }
        for i in range(4)
    ]
    script = {
        "youtube_title": f"{series['series_title']}: {episode['title']} (Smoke Test)",
        "youtube_description": episode["premise"],
        "youtube_tags": ["Storybox Studio", "Pippa and Bramble", "bedtime story"],
        "beats": beats,
    }
    plates: list[Path] = []
    for i, color in enumerate(palette):
        p = art_dir / f"beat_{i+1:02d}.png"
        subprocess.run(
            ["ffmpeg", "-y", "-f", "lavfi", "-i", f"color=c={color}:s={VIDEO_WIDTH}x{VIDEO_HEIGHT}:d=1", "-frames:v", "1", str(p)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        plates.append(p)

    # Thumbnail 1280x720
    thumb = work_dir / "thumbnail.png"
    subprocess.run(
        ["ffmpeg", "-y", "-f", "lavfi", "-i", "color=c=#e8d5b7:s=1280x720:d=1", "-frames:v", "1", str(thumb)],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # One synthetic 2.5s bridge clip for beat 0 -> beat 1
    bridge0 = bridges_dir / "bridge_01.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=#b8c9b4:s=1280x720:r=24:d=2.5",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            str(bridge0),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # Synthetic 3.5s narration wavs per beat
    beat_wavs: list[Path] = []
    for i in range(4):
        w = audio_dir / f"beat_{i+1:02d}.wav"
        freq = 220 + i * 35
        subprocess.run(
            [
                "ffmpeg",
                "-y",
                "-f",
                "lavfi",
                "-i",
                f"sine=frequency={freq}:sample_rate={AUDIO_SAMPLE_RATE}:duration=3.5",
                "-ac",
                "2",
                "-af",
                "volume=0.15",
                "-c:a",
                "pcm_s16le",
                str(w),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        beat_wavs.append(w)

    return script, plates, {0: bridge0}, beat_wavs


def create_smoke_animations(work_dir: Path, plates: list[Path]) -> dict[int, Path]:
    animations = work_dir / "animations"
    animations.mkdir(exist_ok=True)
    result = {}
    for i, plate in enumerate(plates):
        path = animations / f"beat_{i+1:02d}_anim.mp4"
        subprocess.run(
            [
                "ffmpeg", "-y", "-loglevel", "error", "-filter_threads", "2",
                "-loop", "1", "-framerate", "24", "-i", str(plate),
                "-f", "lavfi", "-i", "color=c=#d3b68d:s=48x48:r=24",
                "-filter_complex_threads", "2",
                "-filter_complex", "[0:v]scale=640:360[base];[base][1:v]overlay=x=290:y='150+18*sin(2*PI*t/5)'",
                "-t", "5", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", str(path),
            ],
            check=True,
        )
        result[i] = path
    return result


def stitch_episode_video(
    work_dir: Path,
    series: dict[str, Any],
    episode: dict[str, Any],
    script: dict[str, Any],
    plates: list[Path],
    bridges: dict[int, Path],
    beat_wavs: list[Path],
    intro_sec: float = TITLE_CARD_SEC,
    outro_sec: float = END_CARD_SEC,
    *,
    beat_animations: dict[int, Path] | None = None,
    foley: bool = False,
) -> dict[str, Any]:
    render_dir = work_dir / "render"
    audio_dir = work_dir / "audio"
    render_dir.mkdir(parents=True, exist_ok=True)
    audio_dir.mkdir(parents=True, exist_ok=True)

    # 1. Measure beat durations and build master narration WAV
    narration_wav = audio_dir / "narration_master.wav"
    pause_between_beats = 0.5
    concat_wavs(beat_wavs, narration_wav, pause_sec=pause_between_beats)

    beat_timings: list[dict[str, Any]] = []
    cursor = intro_sec
    beats = script["beats"]
    for i, beat in enumerate(beats):
        dur = probe_duration(beat_wavs[i]) + (pause_between_beats if i < len(beats) - 1 else 0.0)
        timings_path = beat_wavs[i].with_suffix(".timings.json")
        line_timings = json.loads(timings_path.read_text(encoding="utf-8")) if timings_path.exists() else []
        beat_timings.append(
            {
                "index": i,
                "id": beat.get("id", f"b{i+1:02d}"),
                "act": beat.get("act", 1),
                "chapter_title": beat.get("chapter_title", f"Scene {i+1}"),
                "mood": beat.get("mood", "meadow"),
                "start": round(cursor, 3),
                "end": round(cursor + dur, 3),
                "duration": round(dur, 3),
                "lines": beat.get("lines", []),
                "line_timings": line_timings,
                "foley": beat.get("foley", "none"),
            }
        )
        cursor += dur
    total_duration_sec = cursor + outro_sec

    # 2. Synthesize Cinema Audio score & master final mix to -14 LUFS
    score_wav = audio_dir / "score_master.wav"
    synthesize_cinema_score_wav(score_wav, total_duration_sec, beat_timings)
    final_audio_wav = audio_dir / "final_mix.wav"
    foley_wav = audio_dir / "foley_master.wav" if foley else None
    if foley_wav is not None:
        synthesize_foley_wav(foley_wav, total_duration_sec, beat_timings)
    mix_and_master_audio(narration_wav, score_wav, final_audio_wav, intro_sec=intro_sec, foley_wav=foley_wav)

    # 3. Render Title Card, Beat Segments (watercolor + non-looping bridges), and End Card
    segments: list[Path] = []
    title_mp4 = render_dir / "00_title.mp4"
    render_card_video(
        title_mp4,
        episode["title"],
        f"{series['series_title']}  ·  A Storybox Studio Original",
        intro_sec,
        backdrop_png=plates[0] if plates else None,
    )
    segments.append(title_mp4)

    for i, bt in enumerate(beat_timings):
        dur = bt["duration"]
        beat = beats[i]
        bridge_src = bridges.get(i)
        anim_src = (beat_animations or {}).get(i)
        if bridge_src and bridge_src.exists():
            bridge_len = min(BRIDGE_DURATION_SEC, max(1.5, dur * 0.55 if dur < BRIDGE_DURATION_SEC + 1.0 else BRIDGE_DURATION_SEC))
            wc_len = max(0.0, dur - bridge_len)
            if wc_len >= 0.6:
                wc_seg = render_dir / f"beat_{i+1:02d}_wc.mp4"
                if anim_src is not None:
                    normalize_beat_animation_segment(anim_src, wc_seg, wc_len)
                else:
                    render_watercolor_beat_segment(plates[i], wc_seg, wc_len, beat.get("camera_move", "push_in"), settle_for_bridge=True)
                segments.append(wc_seg)
            br_seg = render_dir / f"beat_{i+1:02d}_bridge.mp4"
            normalize_bridge_segment(bridge_src, br_seg, bridge_len)
            segments.append(br_seg)
        elif anim_src is not None:
            anim_seg = render_dir / f"beat_{i+1:02d}_anim.mp4"
            normalize_beat_animation_segment(anim_src, anim_seg, dur)
            segments.append(anim_seg)
        else:
            wc_seg = render_dir / f"beat_{i+1:02d}_wc.mp4"
            render_watercolor_beat_segment(plates[i], wc_seg, dur, beat.get("camera_move", "push_in"), settle_for_bridge=False)
            segments.append(wc_seg)

    end_mp4 = render_dir / "99_end_card.mp4"
    render_card_video(
        end_mp4,
        "The End",
        series.get("website_cta", "Create your own family bedtime movie at storyboxstudio.com"),
        outro_sec,
        backdrop_png=plates[-1] if plates else None,
    )
    segments.append(end_mp4)

    # 4. Concatenate video segments and mux with -14 LUFS mastered audio
    concat_list = render_dir / "segments.txt"
    concat_list.write_text("\n".join(f"file '{seg.resolve()}'" for seg in segments) + "\n", encoding="utf-8")
    out_mp4 = work_dir / "episode_1080p.mp4"
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_list),
            "-i",
            str(final_audio_wav),
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "copy",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            "-shortest",
            str(out_mp4),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # 5. Write SRT subtitles and YouTube metadata
    srt_path = work_dir / "episode.srt"
    write_srt(srt_path, beat_timings)
    yt_meta = build_youtube_metadata(series, episode, script, beat_timings)
    meta_path = work_dir / "youtube_metadata.json"
    meta_path.write_text(json.dumps(yt_meta, indent=2), encoding="utf-8")
    learn_result = {}
    if "learn" in episode:
        learn_path = work_dir / "learn_metadata.json"
        transcript = "\n".join(
            line["text"].strip() for beat in beats for line in beat.get("lines", []) if line.get("text")
        )
        learn_path.write_text(json.dumps({**episode["learn"], "transcript": transcript}, indent=2), encoding="utf-8")
        learn_result["learn_metadata_path"] = str(learn_path)
    contact_sheet_path = work_dir / "review_contact_sheet.png"
    render_contact_sheet(plates, contact_sheet_path)

    return {
        "video_path": str(out_mp4),
        "duration_sec": round(probe_duration(out_mp4), 2),
        "srt_path": str(srt_path),
        "metadata_path": str(meta_path),
        **learn_result,
        "thumbnail_path": str(work_dir / "thumbnail.png"),
        "contact_sheet_path": str(contact_sheet_path),
        "beat_count": len(beat_timings),
        "bridge_count": len(bridges),
        **({"beat_animation_count": len(beat_animations)} if beat_animations is not None else {}),
    }


def run_production_episode(
    series: dict[str, Any], episode: dict[str, Any], out_root: Path,
    beats_override: int | None, bridges_override: int | None,
    *, target_minutes: float | None = None, animate_all_beats: bool = False,
    interactive_pauses: bool = False, foley: bool = False,
) -> dict[str, Any]:
    work_dir = out_root / episode["id"]
    work_dir.mkdir(parents=True, exist_ok=True)
    target_beats = beats_override or int(series.get("target_beats", 28))
    target_bridges = min(target_beats - 1, bridges_override if bridges_override is not None else int(series.get("target_bridges", 10)))

    print(f"[1/5] Generating {target_beats}-beat screenplay for {episode['title']}…", flush=True)
    target_minutes = episode_target_minutes(series, episode, target_minutes)
    script = generate_episode_script(
        series, episode, work_dir, target_beats, target_bridges, target_minutes=target_minutes,
        animate_all_beats=animate_all_beats, interactive_pauses=interactive_pauses, foley=foley,
    )
    beats = script["beats"]

    print(f"[2/5] Synthesizing multi-voice narration ({len(beats)} beats) & verifying episode duration…", flush=True)
    audio_dir = work_dir / "audio"
    voices = series.get("voices", {})
    beat_wavs: list[Path] = []
    for i, beat in enumerate(beats):
        beat_wav = audio_dir / f"beat_{i+1:02d}.wav"
        beat_hash_path = beat_wav.with_suffix(".sha256")
        timings_path = beat_wav.with_suffix(".timings.json")
        beat_sig = content_digest(TTS_MODEL, json.dumps(beat.get("lines", []), sort_keys=True), json.dumps(voices, sort_keys=True))
        if not (
            beat_wav.exists()
            and beat_wav.stat().st_size > 4000
            and beat_hash_path.exists()
            and beat_hash_path.read_text(encoding="utf-8").strip() == beat_sig
            and timings_path.exists()
        ):
            line_wavs: list[Path] = []
            line_timings: list[dict[str, Any]] = []
            valid_lines = [line for line in beat.get("lines", []) if (line.get("text") or "").strip()]
            for li, line in enumerate(valid_lines):
                text = (line.get("text") or "").strip()
                speaker = line.get("speaker", "narrator")
                vcfg = voices.get(speaker) or voices.get("narrator") or {"voice": "Charon"}
                lw = audio_dir / f"beat_{i+1:02d}_line_{li+1:02d}.wav"
                synthesize_tts_line(text, vcfg, lw)
                line_wavs.append(lw)
                line_timings.append(
                    {
                        "speaker": speaker,
                        "text": text,
                        "duration": round(probe_duration(lw), 3),
                        **({"pause_after": line["pause_after"]} if "pause_after" in line else {}),
                    }
                )
            if line_wavs:
                concat_wavs_with_pauses(line_wavs, beat_wav, line_timings)
            else:
                write_silence_wav(beat_wav, 4.0)
            timings_path.write_text(json.dumps(line_timings, indent=2), encoding="utf-8")
            beat_hash_path.write_text(beat_sig, encoding="utf-8")
        beat_wavs.append(beat_wav)

    expected_total_sec = target_minutes * 60.0
    narration_total_sec = sum(probe_duration(path) for path in beat_wavs) + max(0, len(beat_wavs) - 1) * 0.5
    rendered_total_sec = TITLE_CARD_SEC + narration_total_sec + END_CARD_SEC
    if rendered_total_sec < expected_total_sec * 0.95:
        raise RuntimeError(
            f"Narration is too short for the {target_minutes:g}-minute target "
            f"({rendered_total_sec:.1f}s rendered vs >= {expected_total_sec * 0.95:.1f}s required). "
            "Regenerate or expand script.json before generating artwork or rendering."
        )

    print(f"[3/5] Generating {len(beats)} watercolor plates (1920x1080) + thumbnail (1280x720)…", flush=True)
    art_dir = work_dir / "art"
    plates: list[Path] = [art_dir / f"beat_{i+1:02d}.png" for i in range(len(beats))]
    art_cost = 0.0
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        futs = [
            pool.submit(generate_watercolor_plate, series["visual_bible"], beats[i]["visual_prompt"], plates[i], VIDEO_WIDTH, VIDEO_HEIGHT)
            for i in range(len(beats))
        ]
        thumb_prompt = script.get("thumbnail_prompt") or beats[0]["visual_prompt"]
        futs.append(pool.submit(generate_watercolor_plate, series["visual_bible"], thumb_prompt, work_dir / "thumbnail.png", 1280, 720))
        for fut in concurrent.futures.as_completed(futs):
            art_cost += fut.result()

    bridge_indices = [i for i, b in enumerate(beats[:-1]) if b.get("bridge_to_next")][:target_bridges]
    print(f"[4/5] Generating {len(bridge_indices)} scene bridges and {len(beats) if animate_all_beats else 0} beat animations…", flush=True)
    bridges = {i: work_dir / "bridges" / f"bridge_{i+1:02d}.mp4" for i in bridge_indices}
    beat_animations = {i: work_dir / "animations" / f"beat_{i+1:02d}_anim.mp4" for i in range(len(beats))} if animate_all_beats else {}
    bridge_cost = 0.0
    animation_cost = 0.0
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        fut_map = {
            pool.submit(
                generate_bridge_clip,
                series["visual_bible"],
                beats[i],
                beats[i + 1],
                plates[i],
                plates[i + 1],
                bridge,
            ): "bridge"
            for i, bridge in bridges.items()
        }
        fut_map.update(
            {pool.submit(generate_beat_animation, series["visual_bible"], beats[i], plates[i], path): "animation"
             for i, path in beat_animations.items()}
        )
        for fut in concurrent.futures.as_completed(fut_map):
            if fut_map[fut] == "bridge":
                bridge_cost += fut.result()
            else:
                animation_cost += fut.result()

    print("[5/5] Mastering -14 LUFS audio & rendering 1080p 30fps YouTube MP4…", flush=True)
    result = stitch_episode_video(
        work_dir, series, episode, script, plates, bridges, beat_wavs,
        beat_animations=beat_animations if animate_all_beats else None, foley=foley,
    )
    scene_assets = []
    for plate in plates:
        if not plate.is_file():
            continue
        provenance_path = plate.with_suffix(".provenance.json")
        if not provenance_path.is_file():
            raise RuntimeError(f"Missing plate provenance: {provenance_path}")
        scene_assets.append(
            {
                "kind": "watercolor-plate",
                "file": plate.name,
                "sha256": file_sha256(plate),
                "generation": json.loads(provenance_path.read_text(encoding="utf-8")),
            }
        )
    for kind, clips in (("scene-bridge", bridges), ("beat-animation", beat_animations)):
        for clip in clips.values():
            provenance_path = clip.with_suffix(".json")
            if not provenance_path.is_file():
                raise RuntimeError(f"Missing {kind} provenance: {provenance_path}")
            scene_assets.append(
                {
                    "kind": kind,
                    "file": clip.name,
                    "sha256": file_sha256(clip),
                    "generation": json.loads(provenance_path.read_text(encoding="utf-8")),
                }
            )
    final_video = Path(result["video_path"])
    manifest = {
        **result,
        "series_id": series["series_id"],
        "episode_id": episode["id"],
        "models": {
            "script": (script.get("_meta") or {}).get("script_model", SCRIPT_MODEL),
            "image": IMAGE_MODEL,
            "tts": TTS_MODEL,
            "video": VIDEO_MODEL,
        },
        "plate_provenance": [str(p.with_suffix(".provenance.json")) for p in plates + [work_dir / "thumbnail.png"]],
        "scene_assets": scene_assets,
        "video_sha256": file_sha256(final_video),
        "scene_provenance": {
            "model": IMAGE_MODEL,
            "prompt": series["visual_bible"],
            "license": "original-storybox",
            "generationSettings": "Storybox Factory 16:9 watercolor scene pipeline; model defaults; no living-artist reference.",
            "rightsRecord": f"Storybox original series {series['series_id']} / episode {episode['id']}",
            "containsChildPhoto": False,
            "livingArtistImitation": False,
            "thirdPartyFranchise": False,
        },
        "costs_usd": {
            "art_est": round(art_cost, 2),
            "bridges_measured": round(bridge_cost, 2),
            **({"beat_animations_measured": round(animation_cost, 2)} if animate_all_beats else {}),
            "tts_est": round(len(beats) * EST_COST_PER_TTS_BEAT_USD, 2),
            "score": 0.0,
            "total_est": round(EST_COST_SCRIPT_USD + art_cost + bridge_cost + animation_cost + len(beats) * EST_COST_PER_TTS_BEAT_USD, 2),
        },
    }
    (work_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Storybox Studio 10-Minute YouTube Episode Factory")
    parser.add_argument("--series", type=Path, default=DEFAULT_SERIES, help="Path to series bible JSON")
    parser.add_argument("--episode", type=str, default="", help="Episode ID to build (e.g. ep01-red-paper-boat)")
    parser.add_argument("--list", action="store_true", help="List available episodes in the series bible")
    parser.add_argument("--dry-run", action="store_true", help="Print production plan and cost estimate without API calls")
    parser.add_argument("--smoke-test", action="store_true", help="Run full 1080p FFmpeg mastering pipeline with synthetic assets ($0 spend)")
    parser.add_argument("--out", type=Path, default=REPO_ROOT / "factory" / "output", help="Output directory")
    parser.add_argument("--beats", type=int, default=None, help="Override target beat count")
    parser.add_argument("--bridges", type=int, default=None, help="Override target bridge clip count")
    parser.add_argument("--target-minutes", type=float, default=None, help="Override the episode runtime target")
    parser.add_argument("--animate-all-beats", action="store_true", help="Generate a gentle first-frame animation for every beat")
    parser.add_argument("--interactive-pauses", action="store_true", help="Add look-and-count questions with quiet response time")
    parser.add_argument("--foley", action="store_true", help="Mix gentle procedural foley matched to the beats")
    parser.add_argument(
        "--admin-email",
        type=str,
        default=os.environ.get("STORYBOX_FACTORY_ADMIN_EMAIL", ""),
        help=f"Authorized admin email (required for production runs; restricted to {FACTORY_ADMIN_EMAIL})",
    )
    args = parser.parse_args(argv)

    series = load_series(args.series)
    if args.list or not args.episode:
        print(f"Series: {series['series_title']} ({series['series_id']})")
        for ep in series.get("episodes", []):
            print(f"  - {ep['id']}: Ep {ep['episode_number']} · {ep['title']} [{ep['mood']} -> {ep['ending_mood']}]")
        return 0

    episode = find_episode(series, args.episode)
    try:
        target_minutes = episode_target_minutes(series, episode, args.target_minutes)
    except ValueError as exc:
        parser.error(str(exc))
    target_beats = args.beats or int(series.get("target_beats", 28))
    target_bridges = min(target_beats - 1, args.bridges if args.bridges is not None else int(series.get("target_bridges", 10)))

    if args.dry_run:
        plan = {
            "mode": "dry-run",
            "series": series["series_title"],
            "episode": episode,
            "target_minutes": target_minutes,
            "models": {"script": SCRIPT_MODEL, "image": IMAGE_MODEL, "tts": TTS_MODEL, "video": VIDEO_MODEL},
            "output_spec": {"resolution": f"{VIDEO_WIDTH}x{VIDEO_HEIGHT}", "fps": VIDEO_FPS, "loudness": "-14 LUFS", "thumbnail": "1280x720"},
            "budget": estimate_episode_budget(series, target_beats, target_bridges, args.animate_all_beats),
        }
        print(json.dumps(plan, indent=2))
        return 0

    if args.smoke_test:
        work_dir = args.out / f"{episode['id']}-smoke"
        work_dir.mkdir(parents=True, exist_ok=True)
        script, plates, bridges, beat_wavs = create_smoke_test_assets(work_dir, series, episode)
        beat_animations = create_smoke_animations(work_dir, plates) if args.animate_all_beats else None
        if args.animate_all_beats and not target_bridges:
            bridges = {}
        if args.foley:
            for beat, cue in zip(script["beats"], ("stream_splash", "leaves_rustle", "footsteps", "crickets_twilight")):
                beat["foley"] = cue
        if args.interactive_pauses:
            tone = beat_wavs[0]
            question = {"speaker": "pippa", "text": "How many stepping stones?", "duration": 3.5, "pause_after": 3.0}
            answer = {"speaker": "narrator", "text": "One, two, three.", "duration": 3.5}
            timings = [question, answer]
            question_wav = tone.with_name("beat_01_interactive.wav")
            concat_wavs_with_pauses([tone, tone], question_wav, timings)
            question_wav.with_suffix(".timings.json").write_text(json.dumps(timings), encoding="utf-8")
            script["beats"][0]["lines"] = timings
            beat_wavs[0] = question_wav
        result = stitch_episode_video(
            work_dir,
            series,
            episode,
            script,
            plates,
            bridges,
            beat_wavs,
            intro_sec=2.0,
            outro_sec=2.5,
            beat_animations=beat_animations,
            foley=args.foley,
        )
        print(json.dumps({"mode": "smoke-test", **result}, indent=2))
        return 0

    require_factory_admin(args.admin_email)
    manifest = run_production_episode(
        series, episode, args.out, args.beats, args.bridges, target_minutes=target_minutes,
        animate_all_beats=args.animate_all_beats, interactive_pauses=args.interactive_pauses, foley=args.foley,
    )
    print(json.dumps(manifest, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
