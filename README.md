# Storybox Studio

Storybox Studio helps parents create original, narrated children's stories and download them as audio files compatible with Creative Tonies and other audio players.

## Run locally

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
OPENROUTER_API_KEY=... .venv/bin/python server.py
```

Open `http://localhost:4173`.

OpenRouter uses:

- `google/gemini-3.8-flash` for structured story generation
- `google/gemini-3.8-flash-lite-tts` for WAV narration

Without an AI key, the app returns a built-in preview story and uses a locally downloaded
Piper voice for narration. A direct `GEMINI_API_KEY` is also supported.

Optional environment variables: `STORY_MODEL`, `TTS_MODEL`, `GEMINI_STORY_MODEL`,
`GEMINI_TTS_MODEL`, `PORT`, and `RATE_LIMIT_MAX`.

Set `APPROVAL_SECRET` to the same high-entropy secret on every instance to keep
story approval tokens valid across instances and restarts. Otherwise, Storybox
uses a random secret for each app startup. `APPROVAL_TOKEN_TTL` sets how long
approval tokens last in seconds (default: 86400).

## Privacy model

The browser stores approved stories locally. The server does not persist story prompts or audio. Before a public launch, add production authentication, abuse controls, a retention audit, verified legal policies, and an approved Tonies affiliate or reseller agreement.

Storybox Studio is independent from tonies GmbH. Tonie and Toniebox are trademarks of their respective owner.
