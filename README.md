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

## Parent accounts on Netlify

The Netlify app can use WorkOS AuthKit for adult sign-in and Netlify Blobs for
the private family library. Set `WORKOS_API_KEY` and `WORKOS_CLIENT_ID` for the
Functions runtime. `WORKOS_COOKIE_PASSWORD` is optional; when omitted, Storybox
derives a strong session-encryption key from the WorkOS API key.

In the WorkOS application settings, allow:

- `https://deploy-preview-4--storyboxstudio.netlify.app/auth/callback` as a redirect URI
- `https://deploy-preview-4--storyboxstudio.netlify.app/auth/login` as the initiate login URI
- `https://deploy-preview-4--storyboxstudio.netlify.app` as a sign-out URI

Run JavaScript and Python checks with:

```bash
npm test
.venv/bin/python -m unittest discover -s tests -v
```

## Privacy model

The browser stores approved stories and narration locally. Adults may sign in
to copy them to a private Netlify Blobs library for cross-device access. Before
a public launch, complete abuse controls, a retention audit, verified legal
policies, and an approved Tonies affiliate or reseller agreement.

Netlify publishes `static/` and bundles `netlify/functions/` separately; there
is no `netlify-dist/` build. Keep that directory ignored and outside the
publish root. Netlify deploy previews use the same layout: `app.js` is the
public Studio client, not a metrics export. The pilot metrics API validates
opt-in submissions and only returns dashboard data to a verified admin;
do not copy function sources, metric data, or admin exports into `static/`.

Storybox Studio is independent from tonies GmbH. Tonie and Toniebox are trademarks of their respective owner.
