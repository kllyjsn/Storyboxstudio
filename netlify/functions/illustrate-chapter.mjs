import {
  IMAGE_MODEL,
  buildIllustrationPrompt,
  buildStorySpreads,
  checkIllustrationRateLimit,
  getOpenRouterKey,
  jsonResponse,
  moderateIllustrationArtifact,
  moderateIllustrationPromptInput,
  normalizeStoryForNarration,
  openrouterIllustration,
  parseJsonBody,
  sanitizeCharacterReferences,
  sanitizeStyleAnchorReference,
  storyDigest,
  approvalAvailable,
  verifyApprovalToken,
} from "../lib/storybox.mjs";
import { policy } from "../lib/moderation.mjs";
import { issueIllustrationToken } from "../lib/movie-pilot.mjs";

export default async (req, context) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!(await checkIllustrationRateLimit(req, context))) {
    return jsonResponse({ error: "You have reached the hourly illustration limit. Try again later." }, 429);
  }

  const parsed = await parseJsonBody(req, 2 * 1024 * 1024);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};
  const characterReferences = sanitizeCharacterReferences(body.character_references);
  const rawStyleAnchor = sanitizeStyleAnchorReference(body.style_anchor);

  let normalized;
  try {
    normalized = normalizeStoryForNarration(body.title, body.chapters);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  const spreads = buildStorySpreads(normalized.chapters);
  const hasSpreadIndex = body.spread_index !== undefined && body.spread_index !== null;
  const spreadIndex = hasSpreadIndex ? Number(body.spread_index) : null;
  const chapterIndex = hasSpreadIndex
    ? (Number.isInteger(spreadIndex) && spreads[spreadIndex] ? spreads[spreadIndex].chapterIndex : -1)
    : Number(body.chapter_index);
  if (hasSpreadIndex) {
    if (!Number.isInteger(spreadIndex) || spreadIndex < 0 || spreadIndex >= spreads.length) {
      return jsonResponse({ error: "Choose a valid scene to illustrate." }, 400);
    }
  } else if (!Number.isInteger(chapterIndex) || chapterIndex < 0 || chapterIndex >= normalized.chapters.length) {
    return jsonResponse({ error: "Choose a valid chapter to illustrate." }, 400);
  }

  const visualBible = typeof body.visual_bible === "string" ? body.visual_bible : "";
  const digest = storyDigest(normalized.title, normalized.chapters, visualBible, body.learning_guide);
  if (!approvalAvailable()) return jsonResponse({ error: policy.approvalUnavailable }, 503);
  const approvalToken = body.approval_token;
  if (approvalToken === undefined || approvalToken === null || approvalToken === "") {
    return jsonResponse({ error: "Approve the story before illustrating chapters." }, 403);
  }
  if (!verifyApprovalToken(approvalToken, digest)) {
    return jsonResponse(
      { error: "Story approval is invalid or expired. Please approve the story again." },
      403
    );
  }

  if (!getOpenRouterKey()) {
    return jsonResponse(
      { error: "Story illustrations are not enabled on this preview yet." },
      503
    );
  }

  const styleAnchor =
    hasSpreadIndex &&
    rawStyleAnchor &&
    rawStyleAnchor.spread_index !== spreadIndex &&
    rawStyleAnchor.spread_index < spreads.length
      ? rawStyleAnchor
      : null;

  try {
    const prompt = buildIllustrationPrompt({
      title: normalized.title,
      chapters: normalized.chapters,
      chapterIndex,
      spreadIndex,
      visualBible,
      styleAnchorPalette: styleAnchor?.palette_hint || "",
      hasStyleAnchor: Boolean(styleAnchor),
    });
    const inputReview = await moderateIllustrationPromptInput(prompt, characterReferences, styleAnchor);
    let bytes;
    let mediaType;
    let artifactReview;
    let characterLockApplied = 0;
    let styleAnchorApplied = false;
    let imageEndpoint = "images";
    let referenceHashes = [];
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const renderPrompt =
        attempt === 0
          ? prompt
          : `${prompt}

Important: strictly no text, letters, signatures, or watermarks anywhere in the painting; keep characters completely original and gentle.`;
      try {
        const rendered = await openrouterIllustration(renderPrompt, { characterReferences, styleAnchor });
        artifactReview = await moderateIllustrationArtifact(renderPrompt, rendered.bytes, rendered.mediaType);
        bytes = rendered.bytes;
        mediaType = rendered.mediaType;
        characterLockApplied = rendered.characterLockApplied || 0;
        styleAnchorApplied = Boolean(rendered.styleAnchorApplied);
        imageEndpoint = rendered.endpoint || "images";
        referenceHashes = Array.isArray(rendered.referenceHashes) ? rendered.referenceHashes : [];
        break;
      } catch (renderErr) {
        if (attempt === 1 || String(renderErr?.message || "").includes("OPENROUTER_API_KEY")) {
          throw renderErr;
        }
      }
    }
    let illustrationToken = "";
    if (hasSpreadIndex) {
      try {
        illustrationToken = issueIllustrationToken({
          storyDigest: digest,
          spreadIndex,
          imageBytes: bytes,
        });
      } catch {
        illustrationToken = "";
      }
    }
    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": mediaType,
        "Cache-Control": "no-store",
        "X-Storybox-Image-Model": IMAGE_MODEL,
        "X-Storybox-Image-Aspect-Ratio": "16:9",
        "X-Storybox-Character-Lock-Count": String(characterLockApplied),
        "X-Storybox-Style-Anchor-Applied": styleAnchorApplied ? "1" : "0",
        "X-Storybox-Image-Endpoint": imageEndpoint,
        ...(referenceHashes.length ? { "X-Storybox-Reference-Hashes": referenceHashes.join(",") } : {}),
        "X-Storybox-Story-Digest": digest,
        ...(illustrationToken ? { "X-Storybox-Illustration-Token": illustrationToken } : {}),
        "X-Storybox-Image-Prompt": Buffer.from(prompt, "utf8").toString("base64url"),
        "X-Storybox-Input-Review": Buffer.from(JSON.stringify(inputReview), "utf8").toString("base64url"),
        "X-Storybox-Artifact-Review": Buffer.from(JSON.stringify(artifactReview), "utf8").toString("base64url"),
      },
    });
  } catch (err) {
    return jsonResponse(
      { error: err?.message || "The illustration could not be created. Please try again." },
      502
    );
  }
};

export const config = {
  path: "/api/illustrate-chapter",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["domain", "ip"],
    windowLimit: 48,
    windowSize: 3600,
  },
};
