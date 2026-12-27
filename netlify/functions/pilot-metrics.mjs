import { getStore } from "@netlify/blobs";
import { isSameOrigin, parseCookies } from "../lib/auth.mjs";
import { checkRateLimit, jsonResponse, parseJsonBody } from "../lib/storybox.mjs";

const METRICS_STORE = "storybox-pilot-metrics";
const VIDEO_VOTE_COOKIE = "storybox-video-vote";
const VIDEO_INTEREST_EVENTS = new Set(["video_interest_yes", "video_interest_no"]);
export const ALLOWED_PILOT_EVENTS = new Set([
  "story_created",
  "story_repeated",
  "story_approved",
  "audio_created",
  "storybook_illustrated",
  "storybook_completed",
  "movie_created",
  "movie_approved",
  "video_interest_yes",
  "video_interest_no",
]);

function incrementCount(record, eventName) {
  const next = record && typeof record === "object" ? { ...record } : {};
  const current = Number.isInteger(next[eventName]) && next[eventName] >= 0 ? next[eventName] : 0;
  next[eventName] = current + 1;
  next.updatedAt = new Date().toISOString();
  return next;
}

export default async (req, context) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isSameOrigin(req)) {
    return jsonResponse({ error: "Invalid request." }, 403);
  }
  if (!(await checkRateLimit(req, context, { bucketName: "pilot-metrics", max: 30 }))) {
    return jsonResponse({ error: "Too many pilot metric requests." }, 429);
  }
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const eventName = typeof parsed.body?.event === "string" ? parsed.body.event.trim() : "";
  if (!ALLOWED_PILOT_EVENTS.has(eventName)) {
    return jsonResponse({ error: "Unsupported pilot event." }, 400);
  }

  const isVideoVote = VIDEO_INTEREST_EVENTS.has(eventName);
  if (isVideoVote) {
    const cookies = parseCookies(req);
    if (cookies[VIDEO_VOTE_COOKIE] === "1") {
      return jsonResponse({ ok: true, alreadyCounted: true });
    }
  }

  let counted = true;
  try {
    const store = getStore(METRICS_STORE, { consistency: "strong" });
    const dayKey = `day/${new Date().toISOString().slice(0, 10)}`;
    const [totals, daily] = await Promise.all([
      store.get("totals", { type: "json" }).catch(() => null),
      store.get(dayKey, { type: "json" }).catch(() => null),
    ]);
    await Promise.all([
      store.setJSON("totals", incrementCount(totals, eventName)),
      store.setJSON(dayKey, incrementCount(daily, eventName)),
    ]);
  } catch {
    counted = false;
  }
  if (!counted && isVideoVote) {
    return jsonResponse({ error: "The pilot vote could not be counted. Please try again." }, 503);
  }

  const response = jsonResponse({ ok: true, counted });
  if (isVideoVote) {
    response.headers.append(
      "Set-Cookie",
      `${VIDEO_VOTE_COOKIE}=1; Path=/api/pilot-metrics; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`
    );
  }
  return response;
};

export const config = {
  path: "/api/pilot-metrics",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["domain", "ip"],
    windowLimit: 30,
    windowSize: 3600,
  },
};
