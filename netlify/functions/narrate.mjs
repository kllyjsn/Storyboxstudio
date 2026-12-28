import {
  ALLOWED_VOICES,
  checkRateLimit,
  cleanText,
  getOpenRouterKey,
  jsonResponse,
  normalizeStoryForNarration,
  openrouterAudio,
  parseJsonBody,
  storyDigest,
  verifyApprovalToken,
} from "../lib/storybox.mjs";
import { requireUser, withRefreshedSession } from "../lib/auth.mjs";
import { saveCloudAudio, validStoryId } from "../lib/cloud-library.mjs";

export default async (req, context) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!(await checkRateLimit(req, context, { bucketName: "narrate", max: 36 }))) {
    return jsonResponse({ error: "You have reached the hourly audio limit. Try again later." }, 429);
  }

  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const body = parsed.body || {};

  const voice = cleanText(body.voice, 32);
  if (!(voice in ALLOWED_VOICES)) {
    return jsonResponse({ error: "Choose a supported narrator." }, 400);
  }

  const storyTitle = body.title;
  const storyChapters = body.chapters;
  let normalized;
  try {
    normalized = normalizeStoryForNarration(storyTitle, storyChapters);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  const approvalToken = body.approval_token;
  if (approvalToken === undefined || approvalToken === null || approvalToken === "") {
    return jsonResponse({ error: "Approve the story before creating audio." }, 403);
  }
  if (!verifyApprovalToken(
    approvalToken,
    storyDigest(normalized.title, normalized.chapters, body.visual_bible, body.learning_guide)
  )) {
    return jsonResponse(
      { error: "Story approval is invalid or expired. Please approve the story again." },
      403
    );
  }

  if (!getOpenRouterKey()) {
    return jsonResponse(
      { error: "Audio narration is not enabled on this preview yet." },
      503
    );
  }

  const hasChapterIndex = body.chapter_index !== undefined && body.chapter_index !== null;
  const chapterIndex = hasChapterIndex ? Number(body.chapter_index) : null;
  if (hasChapterIndex) {
    if (!Number.isInteger(chapterIndex) || chapterIndex < 0 || chapterIndex >= normalized.chapters.length) {
      return jsonResponse({ error: "Choose a valid chapter to narrate." }, 400);
    }
  }

  try {
    const chaptersToNarrate = hasChapterIndex
      ? [normalized.chapters[chapterIndex]]
      : normalized.chapters;
    const transcript = chaptersToNarrate
      .filter((chapter) => chapter.text)
      .map((chapter) => `${chapter.title}. ${chapter.text}`)
      .join("\n\n");
    if (!transcript.trim()) {
      return jsonResponse({ error: "That chapter has no text to narrate." }, 400);
    }
    const audio = await openrouterAudio(transcript, voice);
    let cloudSaved = false;
    let auth = null;
    if (!hasChapterIndex && validStoryId(body.story_id)) {
      auth = await requireUser(req);
      if (!auth.error) {
        try {
          await saveCloudAudio(auth.user.id, body.story_id, audio);
          cloudSaved = true;
        } catch {
          cloudSaved = false;
        }
      }
    }
    const safeTitle =
      normalized.title
        .replace(/[^a-zA-Z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .toLowerCase() || "story";
    const response = new Response(audio, {
      status: 200,
      headers: {
        "Content-Type": "audio/wav",
        "Content-Disposition": `attachment; filename="${safeTitle}.wav"`,
        "Cache-Control": "no-store",
        "X-Storybox-Cloud-Saved": String(cloudSaved),
      },
    });
    return withRefreshedSession(response, auth);
  } catch (err) {
    return jsonResponse(
      { error: err?.message || "The audio came back incomplete. Please try again." },
      502
    );
  }
};

export const config = {
  path: "/api/narrate",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["domain", "ip"],
    windowLimit: 36,
    windowSize: 3600,
  },
};
