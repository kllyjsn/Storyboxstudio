import {
  approvalAvailable,
  checkRateLimit,
  cleanText,
  issueApprovalToken,
  jsonResponse,
  normalizeStoryForNarration,
  parseJsonBody,
  sanitizeLearningGuide,
  storyDigest,
} from "../lib/storybox.mjs";
import { moderate, policy } from "../lib/moderation.mjs";

export default async (req, context) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!(await checkRateLimit(req, context))) {
    return jsonResponse({ error: "You have reached the hourly approval limit. Try again later." }, 429);
  }

  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const body = parsed.body;
  if (!body || body.parent_confirmed !== true) {
    return jsonResponse({ error: "Confirm that you are the parent or guardian before approving a story." }, 400);
  }

  const { title, chapters } = body;
  let normalized;
  try {
    normalized = normalizeStoryForNarration(title, chapters);
  } catch (err) {
    return jsonResponse({ error: err.message }, 400);
  }

  if (!approvalAvailable()) return jsonResponse({ error: policy.approvalUnavailable }, 503);
  const visualBible = typeof body.visual_bible === "string" ? body.visual_bible : "";
  const learningGuide = sanitizeLearningGuide(body.learning_guide);
  const rejection = await moderate(
    "story_approval", normalized.title, normalized.chapters, cleanText(visualBible, 600), learningGuide,
    title, chapters, visualBible, body.learning_guide
  );
  if (rejection) return jsonResponse(...rejection);
  const approvedAt = Math.floor(Date.now() / 1000);
  const approvalToken = issueApprovalToken(
    storyDigest(normalized.title, normalized.chapters, visualBible, learningGuide),
    approvedAt
  );
  return jsonResponse({ approval_token: approvalToken, approved_at: approvedAt });
};

export const config = {
  path: "/api/approve-story",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["domain", "ip"],
    windowLimit: 24,
    windowSize: 3600,
  },
};
