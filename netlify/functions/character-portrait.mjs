import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import { buildCharacterPortraitPrompt } from "../lib/characters.mjs";
import {
  ILLUSTRATIONS_ENABLED,
  IMAGE_MODEL,
  checkIllustrationRateLimit,
  getOpenRouterKey,
  jsonResponse,
  moderateIllustrationArtifact,
  moderateIllustrationPromptInput,
  openrouterIllustration,
  parseJsonBody,
} from "../lib/storybox.mjs";

export default async (req, context) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isSameOrigin(req)) {
    return jsonResponse({ error: "Invalid request." }, 403);
  }
  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse(
      { error: "Sign in with your parent account to paint a character portrait." },
      401
    );
  }
  if (!(await checkIllustrationRateLimit(req, context))) {
    return jsonResponse({ error: "You have reached the hourly illustration limit. Try again later." }, 429);
  }

  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};

  let prompt;
  try {
    prompt = buildCharacterPortraitPrompt(body.character || body);
  } catch (err) {
    return jsonResponse({ error: err?.message || "Describe your character before painting a portrait." }, 400);
  }

  if (!ILLUSTRATIONS_ENABLED || !getOpenRouterKey()) {
    return jsonResponse(
      { error: "Character portraits are not enabled on this preview yet." },
      503
    );
  }

  try {
    await moderateIllustrationPromptInput(prompt);
    let bytes;
    let mediaType;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const renderPrompt =
        attempt === 0
          ? prompt
          : `${prompt} Important: strictly no text, letters, labels, signatures, or watermarks anywhere in the portrait; keep the character completely original and gentle.`;
      try {
        const rendered = await openrouterIllustration(renderPrompt);
        await moderateIllustrationArtifact(renderPrompt, rendered.bytes, rendered.mediaType);
        bytes = rendered.bytes;
        mediaType = rendered.mediaType;
        break;
      } catch (renderErr) {
        if (attempt === 1 || String(renderErr?.message || "").includes("OPENROUTER_API_KEY")) {
          throw renderErr;
        }
      }
    }
    return withRefreshedSession(
      new Response(bytes, {
        status: 200,
        headers: {
          "Content-Type": mediaType,
          "Cache-Control": "no-store",
          "X-Storybox-Image-Model": IMAGE_MODEL,
          "X-Storybox-Portrait-Generated-At": new Date().toISOString(),
          "X-Storybox-Moderation": "passed",
        },
      }),
      auth
    );
  } catch (err) {
    const status = err?.status && Number.isInteger(err.status) ? err.status : 500;
    return jsonResponse(
      { error: err?.message || "We could not paint that character portrait right now." },
      status
    );
  }
};

export const config = {
  path: "/api/character-portrait",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["domain", "ip"],
    windowLimit: 24,
    windowSize: 3600,
  },
};
