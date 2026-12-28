import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import time
from collections import defaultdict, deque
from pathlib import Path

import requests
from flask import Flask, Response, jsonify, request, send_from_directory

from moderation import POLICY, moderate, moderation_configured

BASE_DIR = Path(__file__).resolve().parent
app = Flask(__name__, static_folder="static", static_url_path="")
app.config["MAX_CONTENT_LENGTH"] = 64 * 1024

OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "").strip()
LOCAL_APPROVAL_SECRET = secrets.token_bytes(32)
APPROVAL_TOKEN_TTL = int(os.environ.get("APPROVAL_TOKEN_TTL", str(60 * 60 * 24)))
STORY_MODEL = os.environ.get("STORY_MODEL", "google/gemini-3.8-flash")
TTS_MODEL = os.environ.get("TTS_MODEL", "google/gemini-3.8-flash-lite-tts")
OPENROUTER_PROVIDER = {"data_collection": "deny", "zdr": True, "allow_fallbacks": False}
RATE_LIMIT_WINDOW = 60 * 60
RATE_LIMIT_MAX = int(os.environ.get("RATE_LIMIT_MAX", "12"))
request_times: dict[str, deque] = defaultdict(deque)

ALLOWED_AGES = {"1-2", "2-3", "4-5", "6-7", "8-10"}
ALLOWED_LENGTHS = {3: 390, 5: 650, 8: 1040, 10: 1300}
ALLOWED_VOICES = {
    "Charon": "Gentle British Storyteller",
    "Kore": "Warm and reassuring",
    "Sulafat": "Gentle and expressive",
    "Puck": "Playful and bright",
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
    peer = request.remote_addr or "unknown"
    try:
        hops = int(os.environ.get("TRUSTED_PROXY_HOPS", "0"))
        if hops < 1 or peer == "unknown":
            return peer
        forwarded = request.headers.get("X-Forwarded-For", "").split(",")
        if len(forwarded) >= hops:
            return str(ipaddress.ip_address(forwarded[-hops].strip()))
    except ValueError:
        pass
    return peer


def check_rate_limit(bucket_name: str = "default", max_requests: int = RATE_LIMIT_MAX) -> bool:
    now = time.time()
    bucket = request_times[f"{bucket_name}:{client_ip()}"]
    while bucket and bucket[0] < now - RATE_LIMIT_WINDOW:
        bucket.popleft()
    if len(bucket) >= max_requests:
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


class ApprovalUnavailable(RuntimeError):
    pass


def get_approval_secret() -> bytes:
    configured = os.environ.get("APPROVAL_SECRET", "").strip().encode("utf-8")
    if len(configured) >= 32:
        return configured
    modes = {os.environ.get(name, "").strip().lower() for name in ("STORYBOX_ENV", "FLASK_ENV", "ENV", "NODE_ENV")} - {""}
    local_modes = {"local", "dev", "development", "test"}
    deployed = any(os.environ.get(name) for name in ("FLY_APP_NAME", "RENDER", "RAILWAY_ENVIRONMENT", "DYNO", "K_SERVICE", "NETLIFY"))
    if not deployed and modes <= local_modes and (modes or app.testing):
        return LOCAL_APPROVAL_SECRET
    raise ApprovalUnavailable


@app.errorhandler(ApprovalUnavailable)
def approval_unavailable(_error):
    return jsonify({"error": POLICY["approvalUnavailable"]}), 503


def approval_signature(payload: bytes) -> bytes:
    return base64.urlsafe_b64encode(hmac.digest(get_approval_secret(), payload, "sha256"))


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
        return claims["exp"] >= time.time() and hmac.compare_digest(claims["h"], digest)
    except (ValueError, KeyError, TypeError):
        return False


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
            "provider": OPENROUTER_PROVIDER,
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
        allow_redirects=False,
    )
    if not 200 <= response.status_code < 300:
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
            "provider": OPENROUTER_PROVIDER,
            "input": transcript,
            "voice": voice,
            "response_format": "wav",
            "instructions": instructions,
        },
        timeout=300,
        allow_redirects=False,
    )
    if not 200 <= response.status_code < 300:
        app.logger.warning("OpenRouter audio request failed: %s", response.status_code)
        raise RuntimeError("Narration provider unavailable.")
    return response.content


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
    return jsonify({"ok": True, "ai": bool(OPENROUTER_API_KEY)})


@app.get("/api/config")
def config():
    ai_enabled = bool(OPENROUTER_API_KEY) and moderation_configured()
    voices = ALLOWED_VOICES.items() if ai_enabled else ()
    return jsonify(
        {
            "aiEnabled": ai_enabled,
            "audioEnabled": ai_enabled,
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

    raw_profile = [body.get(field) for field in ("nickname", "age", "interests", "characters", "lesson", "mood", "learning_focus")]
    rejection = moderate(
        [field for field in raw_profile if isinstance(field, str)],
        nickname, age, interests, characters, lesson, mood, learning_focus,
        stage="story_input",
    )
    if rejection:
        payload, status = rejection
        return jsonify(payload), status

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

    try:
        story = (
            openrouter_story(prompt) if OPENROUTER_API_KEY
            else demo_story(nickname, interests, lesson, minutes, learning_focus)
        )
    except (RuntimeError, requests.RequestException, ValueError):
        return jsonify({"error": "The storyteller is taking a break. Please try again."}), 502
    if not isinstance(story, dict) or not isinstance(story.get("chapters"), list) or not story["chapters"]:
        return jsonify({"error": "The story came back incomplete. Please try again."}), 502
    rejection = moderate(story, stage="story_output")
    if rejection:
        payload, status = rejection
        return jsonify(payload), status
    return jsonify(story)


@app.post("/api/approve-story")
def approve_story():
    if not check_rate_limit("approve", max(RATE_LIMIT_MAX * 2, 24)):
        return jsonify({"error": "You have reached the hourly approval limit. Try again later."}), 429

    body = request.get_json(silent=True)
    if not isinstance(body, dict) or body.get("parent_confirmed") is not True:
        return jsonify({"error": "Confirm that you are the parent or guardian before approving a story."}), 400
    title, chapters = body.get("title"), body.get("chapters")
    try:
        normalized_title, normalized_chapters = normalize_story_for_narration(title, chapters)
    except ValueError as exc:
        return jsonify({"error": str(exc)}), 400

    get_approval_secret()
    rejection = moderate(
        normalized_title, normalized_chapters, title, chapters, body.get("learning_guide"), stage="story_approval",
    )
    if rejection:
        payload, status = rejection
        return jsonify(payload), status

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
    get_approval_secret()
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

    chapters_to_narrate = [chapters[chapter_index]] if has_chapter_index else chapters
    transcript = "\n\n".join(
        f"{chapter['title']}. {chapter['text']}" for chapter in chapters_to_narrate if chapter["text"]
    )
    if not transcript.strip():
        return jsonify({"error": "That chapter has no text to narrate."}), 400
    if not OPENROUTER_API_KEY:
        return jsonify({"error": POLICY["audioUnavailable"]}), 503
    rejection = moderate(title, chapters, story_title, story_chapters, stage="narration_transcript")
    if rejection:
        payload, status = rejection
        return jsonify(payload), status
    try:
        audio = openrouter_audio(transcript, voice)
    except (RuntimeError, requests.RequestException, ValueError):
        return jsonify({"error": POLICY["audioUnavailable"]}), 503
    safe_title = re.sub(r"[^a-zA-Z0-9]+", "-", title).strip("-").lower() or "story"
    return Response(
        audio,
        mimetype="audio/wav",
        headers={"Content-Disposition": f'attachment; filename="{safe_title}.wav"'},
    )


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": "That request is too large."}), 413


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "4173")))
