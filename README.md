# Storybox Studio

Storybox Studio helps parents create original, narrated children's stories and download them as audio files compatible with Creative Tonies and other audio players.

## Run locally

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
STORYBOX_ENV=development .venv/bin/python server.py
```

Open `http://localhost:4173`.

OpenRouter uses:

- `google/gemini-3.8-flash` for structured story generation
- `google/gemini-3.8-flash-lite-tts` for WAV narration

Set `OPENROUTER_API_KEY` and configure moderation to enable generated stories and
WAV narration. Without the OpenRouter key, story generation can return a built-in
preview story after moderation, but narration is unavailable.

Storybox sends `"provider": {"data_collection": "deny", "zdr": true, "allow_fallbacks": false}`
in every OpenRouter request payload. These flags request a route with zero data
retention and no provider fallbacks. Sending them does not verify live
zero-retention behavior or clear commercial licensing for any model or
voice; both remain separate pre-launch Trust gates.

Set `MODERATION_URL` (an HTTPS endpoint with no credentials or query string) and
`MODERATION_API_KEY` for both Flask and Netlify Functions. Use a provider cleared
to handle children's story content; set its retention policy before enabling it.
Storybox sends a bearer token in the Authorization header and JSON
`{"text": "...", "stage": "story_input"}` (also `story_output`,
`story_approval`, or `narration_transcript`). The endpoint must return a 2xx JSON
response with a boolean `allowed` field within five seconds. Safety refusals are HTTP 422;
missing credentials, outages, and invalid verdicts are HTTP 503. The static
preview and its bundled media do not need provider credentials.

Set `APPROVAL_SECRET` to the same high-entropy secret of at least 32 bytes on
every deployed instance, including deployed previews that need approval.
Only explicit local development or tests may use an ephemeral secret.
`APPROVAL_TOKEN_TTL` defaults to 86400 seconds.

Flask uses the socket peer for rate limiting by default. Set
`TRUSTED_PROXY_HOPS` only when every request passes through that fixed number
of trusted forwarding hops, those proxies append the observed source address,
and the origin cannot be reached directly. Netlify uses the platform's
connection IP, not request headers. Other environment options include
`STORY_MODEL`, `TTS_MODEL`, `PORT`, and `RATE_LIMIT_MAX`.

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

Storybox Studio is independent from tonies GmbH. Tonie and Toniebox are trademarks of their respective owner.
