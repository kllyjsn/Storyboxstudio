import base64
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import threading
import time
import wave
from collections import defaultdict, deque
from pathlib import Path

import requests
from flask import Flask, Response, jsonify, request, send_from_directory

from storybox_pdf.home_print_pdf import PDF_FILENAME, build_home_print_pdf
from storybox_pdf.image_provider import ALLOWED_SYNTHETIC_SCENES, SCENE_IDS, SyntheticFixtureImageProvider
from storybox_pdf.proof_content import DEDICATION, check_story_safety, colophon_sections


BASE_DIR = Path(__file__).resolve().parent
app = Flask(__name__, static_folder="static", static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")
APPROVAL_SECRET = os.environ.get("APPROVAL_SECRET", "").encode("utf-8") or secrets.token_bytes(32)
APPROVAL_TOKEN_TTL = int(os.environ.get("APPROVAL_TOKEN_TTL", str(60 * 60 * 24)))
STAFF_PROOF_TOKEN = os.environ.get("STAFF_PROOF_TOKEN", "").encode("utf-8")
STORY_MODEL = os.environ.get("STORY_MODEL", "google/gemini-3.8-flash")
TTS_MODEL = os.environ.get("TTS_MODEL", "google/gemini-3.8-flash-lite-tts")
GEMINI_STORY_MODEL = os.environ.get("GEMINI_STORY_MODEL", STORY_MODEL.removeprefix("google/"))
GEMINI_TTS_MODEL = os.environ.get("GEMINI_TTS_MODEL", TTS_MODEL.removeprefix("google/"))
PIPER_VOICE = BASE_DIR / "data" / "voices" / "en_US-lessac-medium.onnx"
PIPER_VOICE_URL = (
    "https://huggingface.co/rhasspy/piper-voices/resolve/main/"
    "en/en_US/lessac/medium/en_US-lessac-medium.onnx"
)
PIPER_CONFIG_URL = f"{PIPER_VOICE_URL}.json"
voice_download_lock = threading.Lock()
RATE_LIMIT_WINDOW = 60 * 60
RATE_LIMIT_MAX = int(os.environ.get("RATE_LIMIT_MAX", "12"))
request_times: dict[tuple[str, str | None], deque] = defaultdict(deque)
rate_limit_lock = threading.Lock()

ALLOWED_AGES = {"1-2", "2-3", "4-5", "6-7", "8-10"}
ALLOWED_LENGTHS = {3: 390, 5: 650, 8: 1040, 10: 1300}
ALLOWED_VOICES = {
    "Charon": "Gentle British Storyteller",
    "Kore": "Warm and reassuring",
    "Sulafat": "Gentle and expressive",
    "Puck": "Playful and bright",
}

STORY_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "title": {"type": "STRING"},
        "summary": {"type": "STRING"},
        "estimated_minutes": {"type": "INTEGER"},
        "parent_note": {"type": "STRING"},
        "learning_guide": {
            "type": "OBJECT",
            "properties": {
                "wonder_questions": {"type": "ARRAY", "items": {"type": "STRING"}},
                "story_words": {
                    "type": "ARRAY",
                    "items": {
                        "type": "OBJECT",
                        "properties": {
                            "word": {"type": "STRING"},
                            "meaning": {"type": "STRING"},
                        },
                        "required": ["word", "meaning"],
                    },
                },
                "hands_on_activity": {"type": "STRING"},
            },
            "required": ["wonder_questions", "story_words", "hands_on_activity"],
        },
        "chapters": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "title": {"type": "STRING"},
                    "text": {"type": "STRING"},
                },
                "required": ["title", "text"],
            },
        },
    },
    "required": ["title", "summary", "estimated_minutes", "parent_note", "learning_guide", "chapters"],
}

OPENAI_STORY_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "summary": {"type": "string"},
        "estimated_minutes": {"type": "integer"},
        "parent_note": {"type": "string"},
        "learning_guide": {
            "type": "object",
            "properties": {
                "wonder_questions": {"type": "array", "items": {"type": "string"}},
                "story_words": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "word": {"type": "string"},
                            "meaning": {"type": "string"},
                        },
                        "required": ["word", "meaning"],
                        "additionalProperties": False,
                    },
                },
                "hands_on_activity": {"type": "string"},
            },
            "required": ["wonder_questions", "story_words", "hands_on_activity"],
            "additionalProperties": False,
        },
        "chapters": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "text": {"type": "string"},
                },
                "required": ["title", "text"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["title", "summary", "estimated_minutes", "parent_note", "learning_guide", "chapters"],
    "additionalProperties": False,
}


def client_ip() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "")
    return (forwarded.split(",")[0] if forwarded else request.remote_addr or "unknown").strip()


def check_rate_limit(bucket_name: str = "default", max_requests: int | None = None, *,
                     global_bucket: bool = False) -> bool:
    bucket_key = (bucket_name, None if global_bucket else client_ip())
    limit = RATE_LIMIT_MAX if max_requests is None else max_requests
    with rate_limit_lock:
        now = time.time()
        bucket = request_times[bucket_key]
        while bucket and bucket[0] < now - RATE_LIMIT_WINDOW:
            bucket.popleft()
        if len(bucket) >= limit:
            return False
        bucket.append(now)
        return True


def clean_text(value, max_length: int) -> str:
    if not isinstance(value, str):
        return ""
    return re.sub(r"\s+", " ", value).strip()[:max_length]


def normalize_story_for_narration(title, chapters) -> tuple[str, list[dict]]:
    if not isinstance(chapters, list) or not 1 <= len(chapters) <= 6:
        raise ValueError("Generate a story before creating audio.")
    if not all(isinstance(chapter, dict) for chapter in chapters):
        raise ValueError("Every chapter must contain a title and story text.")

    cleaned_chapters = [
        {"title": clean_text(chapter.get("title"), 100), "text": clean_text(chapter.get("text"), 12000)}
        for chapter in chapters
    ]
    total_chars = sum(len(chapter["text"]) for chapter in cleaned_chapters)
    if not total_chars:
        raise ValueError("Add story text before creating audio.")
    if total_chars > 30000:
        raise ValueError("This story is too long to narrate in one file.")
    return clean_text(title, 100), cleaned_chapters


def story_digest(title, chapters) -> str:
    story = {"title": title, "chapters": chapters}
    canonical_json = json.dumps(story, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical_json.encode("utf-8")).hexdigest()


def approval_signature(payload: bytes) -> bytes:
    return base64.urlsafe_b64encode(hmac.digest(APPROVAL_SECRET, payload, "sha256"))


def issue_approval_token(digest: str, issued_at: int) -> str:
    claims = {"h": digest, "iat": issued_at, "exp": issued_at + APPROVAL_TOKEN_TTL}
    payload = base64.urlsafe_b64encode(json.dumps(claims, separators=(",", ":")).encode("utf-8"))
    return b".".join((payload, approval_signature(payload))).decode("ascii")


def verify_approval_token(token, digest: str) -> bool:
    if not isinstance(token, str) or len(token) > 512:
        return False
    try:
        payload, signature = token.encode("ascii").split(b".")
        if not hmac.compare_digest(approval_signature(payload), signature):
            return False
        claims = json.loads(base64.urlsafe_b64decode(payload))
        return time.time() < claims["exp"] and hmac.compare_digest(claims["h"], digest)
    except (ValueError, KeyError, TypeError):
        return False


def gemini_generate(model: str, payload: dict, timeout: int = 120) -> dict:
    if not GEMINI_API_KEY:
        raise RuntimeError("The storyteller is not configured yet.")
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"{model}:generateContent"
    )
    response = requests.post(
        url,
        params={"key": GEMINI_API_KEY},
        json=payload,
        timeout=timeout,
    )
    if not response.ok:
        try:
            detail = response.json().get("error", {}).get("message", "")
        except ValueError:
            detail = ""
        app.logger.warning("Gemini request failed: %s %s", response.status_code, detail)
        raise RuntimeError("The storyteller is taking a break. Please try again.")
    return response.json()


def extract_text(result: dict) -> str:
    try:
        parts = result["candidates"][0]["content"]["parts"]
        return "".join(part.get("text", "") for part in parts)
    except (KeyError, IndexError, TypeError):
        raise RuntimeError("The story came back incomplete. Please try again.")


def openrouter_headers() -> dict:
    return {
        "Authorization": f"Bearer {OPENROUTER_API_KEY}",
        "Content-Type": "application/json",
        "X-Title": "Storybox Studio",
    }


def openrouter_story(prompt: str) -> dict:
    response = requests.post(
        "https://openrouter.ai/api/v1/chat/completions",
        headers=openrouter_headers(),
        json={
            "model": STORY_MODEL,
            "messages": [
                {
                    "role": "system",
                    "content": "Return only the requested JSON. Follow every child-safety rule.",
                },
                {"role": "user", "content": prompt},
            ],
            "temperature": 0.9,
            "max_tokens": 5000,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": "childrens_story",
                    "strict": True,
                    "schema": OPENAI_STORY_SCHEMA,
                },
            },
        },
        timeout=180,
    )
    if not response.ok:
        app.logger.warning("OpenRouter story request failed: %s", response.status_code)
        raise RuntimeError("The storyteller is taking a break. Please try again.")
    try:
        content = response.json()["choices"][0]["message"]["content"]
        return json.loads(content)
    except (KeyError, IndexError, TypeError, json.JSONDecodeError):
        raise RuntimeError("The story came back incomplete. Please try again.")


def openrouter_audio(transcript: str, voice: str) -> bytes:
    instructions = (
        "Warm, refined British children's storyteller. Sound gentle, reassuring, "
        "and unhurried, with natural expression and no cartoon affect. Pause "
        "naturally between chapters."
        if voice == "Charon"
        else (
            "Warm children's audiobook narration. Speak clearly, gently, and at a "
            "relaxed bedtime pace. Pause naturally between chapters."
        )
    )
    response = requests.post(
        "https://openrouter.ai/api/v1/audio/speech",
        headers=openrouter_headers(),
        json={
            "model": TTS_MODEL,
            "input": transcript,
            "voice": voice,
            "response_format": "wav",
            "instructions": instructions,
        },
        timeout=300,
    )
    if not response.ok:
        app.logger.warning("OpenRouter audio request failed: %s", response.status_code)
        raise RuntimeError("Narration provider unavailable.")
    return response.content


def piper_audio(transcript: str) -> bytes:
    ensure_piper_voice()
    from piper import PiperVoice

    voice = PiperVoice.load(str(PIPER_VOICE))
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as wav_file:
        voice.synthesize_wav(transcript, wav_file)
    return buffer.getvalue()


def ensure_piper_voice() -> None:
    config_path = Path(f"{PIPER_VOICE}.json")
    if PIPER_VOICE.exists() and config_path.exists():
        return
    with voice_download_lock:
        if PIPER_VOICE.exists() and config_path.exists():
            return
        PIPER_VOICE.parent.mkdir(parents=True, exist_ok=True)
        for destination, url in (
            (PIPER_VOICE, PIPER_VOICE_URL),
            (config_path, PIPER_CONFIG_URL),
        ):
            temporary = destination.with_suffix(f"{destination.suffix}.download")
            try:
                with requests.get(url, stream=True, timeout=180) as response:
                    response.raise_for_status()
                    with temporary.open("wb") as output:
                        for chunk in response.iter_content(chunk_size=1024 * 1024):
                            output.write(chunk)
                temporary.replace(destination)
            except (OSError, requests.RequestException):
                temporary.unlink(missing_ok=True)
                raise RuntimeError("Narration is not configured yet.")


LEARNING_FOCUS_GUIDANCE = {
    "whole-child": "Balanced Head, Heart & Hand: blend close observation, warm emotional understanding, and a practical hands-on moment inside the plot.",
    "nature-wonder": "Nature & Observation: highlight seasons, weather, plants, animals, habitats, and gentle cause-and-effect noticed through the senses.",
    "language-inquiry": "Rich Language & Wonder: craft lyrical read-aloud sentences with 2-3 memorable words defined naturally through story context.",
    "patterns-math": "Patterns, Shapes & Problem-Solving: weave counting, sorting, symmetry, rhythm, or step-by-step reasoning organically into a cozy challenge.",
    "empathy-agency": "Empathy & Self-Reliance: model naming feelings clearly, listening to another point of view, trying again after a mistake, and helping others.",
    "world-languages": "Gentle World Words: naturally include 2-3 warm everyday words from French, German, or Italian whose meaning is unmistakable from context.",
}


def normalize_learning_focus(value) -> str:
    cleaned = clean_text(value, 40).lower()
    return cleaned if cleaned in LEARNING_FOCUS_GUIDANCE else "whole-child"


def demo_story(
    nickname: str, interests: str, lesson: str, minutes: int, learning_focus: str = "whole-child"
) -> dict:
    hero = nickname or "Milo"
    interest = interests or "moonlit forests"
    moral = lesson or "asking for help is brave"
    focus = normalize_learning_focus(learning_focus)
    return {
        "title": f"{hero} and the Lantern in the Leaves",
        "summary": f"A gentle adventure about {interest} and discovering that {moral}.",
        "estimated_minutes": minutes,
        "learning_focus": focus,
        "parent_note": "Preview story. Review it before sharing with your child.",
        "learning_guide": {
            "wonder_questions": [
                f"What clues in the garden helped {hero} notice the lantern beetle?",
                "Why do you think asking the owl for help worked better than rushing ahead alone?",
            ],
            "story_words": [
                {"word": "twilight", "meaning": "The soft, glowing time between sunset and night."},
                {"word": "curious", "meaning": "Wanting to look closely and learn how something works."},
            ],
            "hands_on_activity": "Step near a window together for two minutes and name three quiet evening sounds or shadows you notice.",
        },
        "chapters": [
            {
                "title": "A curious glow",
                "text": (
                    f"Just after supper, {hero} spotted a tiny golden light bobbing beyond "
                    f"the garden gate. It smelled faintly of rain and sounded like a quiet "
                    f"bell. Since {hero} loved {interest}, a small adventure felt exactly right."
                ),
            },
            {
                "title": "The path home",
                "text": (
                    f"The light belonged to a shy lantern beetle who had lost the way home. "
                    f"{hero} could not solve the puzzle alone, so they asked an old owl for "
                    f"help. Together they followed silver leaves back to the beetle's family."
                ),
            },
            {
                "title": "Brave enough to ask",
                "text": (
                    f"Back in bed, {hero} understood something important: {moral}. "
                    f"Outside, one tiny lantern blinked goodnight, and the garden grew still."
                ),
            },
        ],
    }


@app.after_request
def secure_headers(response):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), geolocation=(), microphone=(self)"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; style-src 'self'; script-src 'self'; "
        "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'"
    )
    return response


@app.get("/")
def index():
    return send_from_directory(app.static_folder, "index.html")


@app.get("/privacy")
def privacy():
    return send_from_directory(app.static_folder, "privacy.html")


@app.get("/terms")
def terms():
    return send_from_directory(app.static_folder, "terms.html")


@app.get("/api/health")
def health():
    return jsonify({"ok": True, "ai": bool(OPENROUTER_API_KEY or GEMINI_API_KEY)})


@app.get("/api/config")
def config():
    voices = ALLOWED_VOICES.items()
    if not (OPENROUTER_API_KEY or GEMINI_API_KEY):
        voices = (("Kore", ALLOWED_VOICES["Kore"]),)
    return jsonify(
        {
            "aiEnabled": bool(OPENROUTER_API_KEY or GEMINI_API_KEY),
            "audioEnabled": True,
            "illustrationsEnabled": False,
            "accountEnabled": False,
            "voices": [{"id": key, "description": value} for key, value in voices],
        }
    )


@app.post("/api/generate-story")
def generate_story():
    if not check_rate_limit("generate", RATE_LIMIT_MAX):
        return jsonify({"error": "You have reached the hourly story limit. Try again later."}), 429

    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return jsonify({"error": "Send a JSON object to create a story."}), 400
    if body.get("parent_confirmed") is not True:
        return jsonify({"error": "Confirm that you are the parent or guardian before creating a story."}), 400

    nickname = clean_text(body.get("nickname"), 32)
    age = clean_text(body.get("age"), 8)
    interests = clean_text(body.get("interests"), 240)
    characters = clean_text(body.get("characters"), 480)
    lesson = clean_text(body.get("lesson"), 180)
    learning_focus = normalize_learning_focus(body.get("learning_focus"))
    mood = clean_text(body.get("mood"), 40) or "gentle adventure"
    try:
        minutes = int(body.get("minutes", 5))
    except (TypeError, ValueError):
        minutes = 5

    if age not in ALLOWED_AGES:
        return jsonify({"error": "Choose an age range."}), 400
    if minutes not in ALLOWED_LENGTHS:
        return jsonify({"error": "Choose a supported story length."}), 400
    if not interests:
        return jsonify({"error": "Add at least one interest or story idea."}), 400

    if not OPENROUTER_API_KEY and not GEMINI_API_KEY:
        return jsonify(demo_story(nickname, interests, lesson, minutes, learning_focus))

    target_words = ALLOWED_LENGTHS[minutes]
    prompt = f"""
Write a completely original children's audio story for a parent to review.

Child profile:
- Nickname: {nickname or "do not use a name"}
- Age range: {age}
- Interests or setting: {interests}
- Original characters requested: {characters or "invent fitting original characters"}
- Gentle lesson: {lesson or "kindness, curiosity, or confidence"}
- Learning lens: {LEARNING_FOCUS_GUIDANCE[learning_focus]}
- Mood: {mood}
- Target spoken length: about {minutes} minutes, approximately {target_words} words

Safety and quality rules:
- Use age-appropriate language, emotional warmth, and a satisfying ending.
- Keep conflict mild. Do not include graphic danger, cruelty, weapons, romance, shame,
  medical advice, secrets from trusted adults, or instructions for risky behavior.
- Never ask the child to keep a secret. Model seeking help from a trusted grown-up.
- Create original characters and settings. Do not imitate franchises, celebrities, living
  authors, or recognizable copyrighted characters, even if the request hints at one.
- Use the nickname only. Invent no surname, school, address, contact detail, or other
  identifying fact.
- Write for listening: natural sentences, light dialogue, no stage directions, and no lists.
- Split the story into 3 to 5 useful audio chapters. Do not use markdown.
- The parent_note must briefly identify any moment a parent may want to review.
- Include learning_guide with 2-3 open-ended wonder_questions, 2-3 story_words with child-friendly meanings, and one calm, safe 2-minute screen-free hands_on_activity.
""".strip()

    payload = {
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.9,
            "responseMimeType": "application/json",
            "responseSchema": STORY_SCHEMA,
        },
        "safetySettings": [
            {"category": "HARM_CATEGORY_HARASSMENT", "threshold": "BLOCK_LOW_AND_ABOVE"},
            {"category": "HARM_CATEGORY_HATE_SPEECH", "threshold": "BLOCK_LOW_AND_ABOVE"},
            {"category": "HARM_CATEGORY_SEXUALLY_EXPLICIT", "threshold": "BLOCK_LOW_AND_ABOVE"},
            {"category": "HARM_CATEGORY_DANGEROUS_CONTENT", "threshold": "BLOCK_LOW_AND_ABOVE"},
        ],
    }

    try:
        if OPENROUTER_API_KEY:
            story = openrouter_story(prompt)
        else:
            result = gemini_generate(GEMINI_STORY_MODEL, payload)
            story = json.loads(extract_text(result))
        if not story.get("chapters"):
            raise RuntimeError("The story came back incomplete. Please try again.")
        return jsonify(story)
    except (RuntimeError, json.JSONDecodeError) as exc:
        return jsonify({"error": str(exc)}), 502


@app.post("/api/approve-story")
def approve_story():
    if not check_rate_limit("approve", max(RATE_LIMIT_MAX * 2, 24)):
        return jsonify({"error": "You have reached the hourly approval limit. Try again later."}), 429

    body = request.get_json(silent=True)
    if not isinstance(body, dict) or body.get("parent_confirmed") is not True:
        return jsonify({"error": "Confirm that you are the parent or guardian before approving a story."}), 400
    title, chapters = body.get("title"), body.get("chapters")
    try:
        normalize_story_for_narration(title, chapters)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    approved_at = int(time.time())
    approval_token = issue_approval_token(story_digest(title, chapters), approved_at)
    return jsonify({"approval_token": approval_token, "approved_at": approved_at})


@app.post("/api/narrate")
def narrate():
    if not check_rate_limit("narrate", max(RATE_LIMIT_MAX * 3, 36)):
        return jsonify({"error": "You have reached the hourly audio limit. Try again later."}), 429

    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        body = {}
    voice = clean_text(body.get("voice"), 32)
    if voice not in ALLOWED_VOICES:
        return jsonify({"error": "Choose a supported narrator."}), 400

    story_title, story_chapters = body.get("title"), body.get("chapters")
    try:
        title, chapters = normalize_story_for_narration(story_title, story_chapters)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    approval_token = body.get("approval_token")
    if approval_token is None or approval_token == "":
        return jsonify({"error": "Approve the story before creating audio."}), 403
    if not verify_approval_token(approval_token, story_digest(story_title, story_chapters)):
        return jsonify({"error": "Story approval is invalid or expired. Please approve the story again."}), 403

    has_chapter_index = "chapter_index" in body and body.get("chapter_index") is not None
    chapter_index = None
    if has_chapter_index:
        raw_index = body.get("chapter_index")
        if isinstance(raw_index, bool) or not isinstance(raw_index, int) or raw_index < 0 or raw_index >= len(chapters):
            return jsonify({"error": "Choose a valid chapter to narrate."}), 400
        chapter_index = raw_index

    try:
        chapters_to_narrate = [chapters[chapter_index]] if has_chapter_index else chapters
        transcript = "\n\n".join(
            f"{chapter['title']}. {chapter['text']}" for chapter in chapters_to_narrate if chapter["text"]
        )
        if not transcript.strip():
            return jsonify({"error": "That chapter has no text to narrate."}), 400
        if OPENROUTER_API_KEY:
            audio = openrouter_audio(transcript, voice)
        elif GEMINI_API_KEY:
            payload = {
                "contents": [{"role": "user", "parts": [{"text": transcript}]}],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice}}
                    },
                },
            }
            result = gemini_generate(GEMINI_TTS_MODEL, payload, timeout=240)
            part = result["candidates"][0]["content"]["parts"][0]
            inline_data = part.get("inlineData") or part.get("inline_data")
            audio = base64.b64decode(inline_data["data"])
        elif voice == "Charon":
            raise RuntimeError("Gentle British Storyteller requires remote narration.")
        else:
            audio = piper_audio(transcript)
        safe_title = re.sub(r"[^a-zA-Z0-9]+", "-", title).strip("-").lower() or "story"
        return Response(
            audio,
            mimetype="audio/wav",
            headers={"Content-Disposition": f'attachment; filename="{safe_title}.wav"'},
        )
    except (RuntimeError, KeyError, IndexError, TypeError, ValueError) as exc:
        message = str(exc) if isinstance(exc, RuntimeError) else "The audio came back incomplete. Please try again."
        return jsonify({"error": message}), 502


def validate_proof_request(body):
    if not isinstance(body, dict) or body.get("parent_confirmed") is not True:
        raise ValueError("Confirm that the parent reviewed the story and each illustration.")
    if body.keys() - {"parent_confirmed", "title", "chapters", "scene_ids", "approval_token"}:
        raise ValueError("This proof accepts only story text and allowlisted synthetic scene IDs.")
    title, chapters, scene_ids = body.get("title"), body.get("chapters"), body.get("scene_ids")

    def valid_text(value, length):
        return isinstance(value, str) and bool(value.strip()) and len(value) <= length

    if not valid_text(title, 100) or not isinstance(chapters, list) or len(chapters) != len(SCENE_IDS):
        raise ValueError("Provide a title and six chapters for the proof.")
    for chapter in chapters:
        if (not isinstance(chapter, dict) or chapter.keys() != {"title", "text"}
                or not valid_text(chapter["title"], 100) or not valid_text(chapter["text"], 300)):
            raise ValueError("Every proof chapter needs a title and story text.")
    if (not isinstance(scene_ids, list) or len(scene_ids) != len(SCENE_IDS)
            or not all(isinstance(scene_id, str) and scene_id in ALLOWED_SYNTHETIC_SCENES
                       for scene_id in scene_ids)):
        raise ValueError("Provide six allowlisted synthetic scene IDs.")
    return title, chapters, scene_ids


def proof_story_digest(title, chapters, scene_ids, image_provider: SyntheticFixtureImageProvider):
    return story_digest(title, {
        "purpose": "staff-home-print-v1",
        "chapters": chapters,
        "scenes": [(scene_id, image_provider.fixture_sha256(scene_id)) for scene_id in scene_ids],
        "colophon": colophon_sections(parent_approved=True),
    })


def handle_staff_home_print_pdf(*, export):
    staff_token = request.headers.get("X-Storybox-Staff-Token", "").encode("utf-8")
    if not STAFF_PROOF_TOKEN or not hmac.compare_digest(STAFF_PROOF_TOKEN, staff_token):
        return jsonify({"error": "Staff authorization is required."}), 403
    if not check_rate_limit("staff-home-print-v1", global_bucket=True):
        return jsonify({"error": "You have reached the hourly staff proof limit. Try again later."}), 429

    body = request.get_json(silent=True)
    try:
        title, chapters, scene_ids = validate_proof_request(body)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400
    image_provider = SyntheticFixtureImageProvider()
    try:
        digest = proof_story_digest(title, chapters, scene_ids, image_provider)
    except (OSError, ValueError):
        app.logger.exception("Home-print proof fixtures are unavailable.")
        return jsonify({"error": "The local proof fixtures could not be read."}), 500
    if export and not verify_approval_token(body.get("approval_token"), digest):
        return jsonify({"error": "Proof approval is invalid or expired. Approve the exact proof again."}), 403
    if not check_story_safety(title, chapters, DEDICATION):
        return jsonify({"error": "The story is not approved for the offline mock proof."}), 422
    if tuple(scene_ids) != SCENE_IDS:
        return jsonify({"error": "Use the six synthetic scenes in their vetted proof order."}), 400

    if not export:
        approved_at = int(time.time())
        response = jsonify({"approval_token": issue_approval_token(digest, approved_at), "approved_at": approved_at})
        response.headers["Cache-Control"] = "no-store"
        return response

    try:
        pdf, _ = build_home_print_pdf(
            title, chapters, scene_ids, image_provider=image_provider, parent_approved=True,
        )
    except (OSError, ValueError, RuntimeError):
        app.logger.exception("Home-print proof rendering failed.")
        return jsonify({"error": "The local proof could not be rendered."}), 500
    return Response(pdf, mimetype="application/pdf", headers={
        "Content-Disposition": f'attachment; filename="{PDF_FILENAME}"',
        "Cache-Control": "no-store",
    })


@app.post("/api/staff/home-print-pdf/approve")
def approve_home_print_pdf():
    return handle_staff_home_print_pdf(export=False)


@app.post("/api/staff/home-print-pdf/export")
def export_home_print_pdf():
    return handle_staff_home_print_pdf(export=True)


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": "That request is too large."}), 413


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "4173")))
