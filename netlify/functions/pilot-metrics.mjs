import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import {
  authEnabled,
  isSameOrigin,
  parseCookies,
  requireUser,
  withRefreshedSession,
} from "../lib/auth.mjs";
import { checkRateLimit, jsonResponse, parseJsonBody } from "../lib/storybox.mjs";
import { isYouTubeFactoryAdmin } from "../lib/youtube-factory.mjs";

const METRICS_STORE = "storybox-pilot-metrics";
const VIDEO_VOTE_COOKIE = "storybox-video-vote";
const VIDEO_INTEREST_EVENTS = new Set(["video_interest_yes", "video_interest_no"]);
const FUNNEL_EVENTS = [
  "landing_visit",
  "create_opened",
  "story_submitted",
  "story_created",
  "story_approved",
  "seven_day_return",
];

export const ALLOWED_PILOT_EVENTS = new Set([
  ...FUNNEL_EVENTS,
  "story_repeated",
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

export function conversionRate(numerator, denominator) {
  return denominator > 0 ? Math.round((numerator / denominator) * 1000) / 10 : 0;
}

export function hashVisitorId(visitorId) {
  return createHash("sha256").update(visitorId).digest("hex");
}

async function readAdminDashboard(req) {
  if (!authEnabled()) return jsonResponse({ error: "Parent authentication is required." }, 503);
  const auth = await requireUser(req);
  if (auth.error) return jsonResponse({ error: "Sign in as the Storybox admin." }, 401);
  if (!isYouTubeFactoryAdmin(auth.user)) {
    return withRefreshedSession(jsonResponse({ error: "Admin access required." }, 403), auth);
  }
  const store = getStore(METRICS_STORE, { consistency: "strong" });
  const dates = Array.from({ length: 30 }, (_, offset) => {
    const date = new Date();
    date.setUTCDate(date.getUTCDate() - offset);
    return date.toISOString().slice(0, 10);
  });
  const [totals, uniqueTotals, ...days] = await Promise.all([
    store.get("totals", { type: "json" }).catch(() => null),
    store.get("unique/totals", { type: "json" }).catch(() => null),
    ...dates.map((date) => store.get(`day/${date}`, { type: "json" }).catch(() => null)),
  ]);
  const unique = uniqueTotals || {};
  const visits = Number(unique.landing_visit || 0);
  return withRefreshedSession(
    jsonResponse({
      trackingStartedAt: uniqueTotals?.trackingStartedAt || null,
      totals: totals || {},
      unique,
      conversions: {
        visitToCreateOpen: conversionRate(Number(unique.create_opened || 0), visits),
        visitToSubmission: conversionRate(Number(unique.story_submitted || 0), visits),
        visitToStory: conversionRate(Number(unique.story_created || 0), visits),
        visitToApproval: conversionRate(Number(unique.story_approved || 0), visits),
        sevenDayReturn: conversionRate(Number(unique.seven_day_return || 0), visits),
      },
      daily: dates.map((date, index) => ({ date, ...(days[index] || {}) })).reverse(),
    }),
    auth
  );
}

export default async (req, context) => {
  if (req.method === "GET") return readAdminDashboard(req);
  if (req.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  if (!isSameOrigin(req)) return jsonResponse({ error: "Invalid request." }, 403);
  if (!(await checkRateLimit(req, context, { bucketName: "pilot-metrics", max: 60 }))) {
    return jsonResponse({ error: "Too many pilot metric requests." }, 429);
  }
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const eventName = typeof parsed.body?.event === "string" ? parsed.body.event.trim() : "";
  const visitorId = typeof parsed.body?.visitor_id === "string" ? parsed.body.visitor_id.trim() : "";
  if (!ALLOWED_PILOT_EVENTS.has(eventName)) {
    return jsonResponse({ error: "Unsupported pilot event." }, 400);
  }

  const isVideoVote = VIDEO_INTEREST_EVENTS.has(eventName);
  if (isVideoVote && parseCookies(req)[VIDEO_VOTE_COOKIE] === "1") {
    return jsonResponse({ ok: true, alreadyCounted: true });
  }

  let counted = true;
  try {
    const store = getStore(METRICS_STORE, { consistency: "strong" });
    const now = new Date();
    const date = now.toISOString().slice(0, 10);
    const dayKey = `day/${date}`;
    const [totals, daily] = await Promise.all([
      store.get("totals", { type: "json" }).catch(() => null),
      store.get(dayKey, { type: "json" }).catch(() => null),
    ]);
    let nextDaily = incrementCount(daily, eventName);
    await store.setJSON("totals", incrementCount(totals, eventName));

    if (FUNNEL_EVENTS.includes(eventName) && /^[a-f0-9-]{16,80}$/i.test(visitorId)) {
      const visitorHash = hashVisitorId(visitorId);
      const markerKey = `unique/${eventName}/${visitorHash}`;
      const dailyMarkerKey = `daily-unique/${date}/${eventName}/${visitorHash}`;
      const [lifetimeMark, dailyMark] = await Promise.all([
        store.set(markerKey, now.toISOString(), { onlyIfNew: true }),
        store.set(dailyMarkerKey, now.toISOString(), { onlyIfNew: true }),
      ]);
      if (lifetimeMark?.modified) {
        const uniqueTotals = await store.get("unique/totals", { type: "json" }).catch(() => null);
        const nextUnique = incrementCount(uniqueTotals, eventName);
        nextUnique.trackingStartedAt = uniqueTotals?.trackingStartedAt || now.toISOString();
        await store.setJSON("unique/totals", nextUnique);
      }
      if (dailyMark?.modified) {
        nextDaily = incrementCount(nextDaily, `unique_${eventName}`);
      }
    }
    await store.setJSON(dayKey, nextDaily);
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
    windowLimit: 60,
    windowSize: 3600,
  },
};
