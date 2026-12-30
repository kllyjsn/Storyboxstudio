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
import { canReadPilotDashboard } from "../lib/youtube-factory.mjs";

const METRICS_STORE = "storybox-pilot-metrics";
const FEEDBACK_NOTES_KEY = "feedback/notes";
export const MAX_FEEDBACK_NOTE_LENGTH = 180;
const MAX_RECENT_FEEDBACK_NOTES = 50;
const FEEDBACK_PII_RE =
  /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/\S+|\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b)/i;
const VIDEO_VOTE_COOKIE = "storybox-video-vote";
const VIDEO_INTEREST_EVENTS = new Set(["video_interest_yes", "video_interest_no"]);
const FEEDBACK_NOTE_OPTIONS = {
  positive: new Set(["Loved the story", "Loved the illustrations", "Loved the narration"]),
  negative: new Set(["Story needs work", "Illustrations need work", "Narration needs work"]),
};
const VISITOR_ID_PATTERN = /^[a-f0-9-]{16,80}$/i;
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
  "story_circle_opened",
  "story_circle_completed",
  "onboarding_recipe_used",
  "generation_failed",
  "story_feedback_positive",
  "story_feedback_negative",
  "story_feedback_note",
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

export function sanitizeFeedbackNote(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F-\u009F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_FEEDBACK_NOTE_LENGTH)
    .trim();
}

export function containsFeedbackPii(note) {
  if (typeof note !== "string" || !note) return false;
  return FEEDBACK_PII_RE.test(note);
}

function isAllowedFeedbackDetail(sentiment, note) {
  return (sentiment === "positive" || sentiment === "negative") &&
    typeof note === "string" && note.length > 0 && note.length <= MAX_FEEDBACK_NOTE_LENGTH &&
    !containsFeedbackPii(note) && FEEDBACK_NOTE_OPTIONS[sentiment].has(note);
}

export function normalizeFeedbackSentiment(sentiment, eventName = "") {
  if (eventName === "story_feedback_positive" || sentiment === "positive") return "positive";
  if (eventName === "story_feedback_negative" || sentiment === "negative") return "negative";
  return "";
}

export async function recordFeedbackNote(store, { sentiment = "", note = "" } = {}, now = new Date()) {
  const cleanedNote = sanitizeFeedbackNote(note);
  if (!cleanedNote) return null;
  const entry = {
    sentiment: normalizeFeedbackSentiment(sentiment),
    note: cleanedNote,
    createdAt: now.toISOString(),
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await store.getWithMetadata(FEEDBACK_NOTES_KEY, { type: "json" });
    const prevNotes = Array.isArray(existing?.data?.notes) ? existing.data.notes : [];
    const notes = [...prevNotes, entry].slice(-MAX_RECENT_FEEDBACK_NOTES);
    const writeOptions = existing?.etag ? { onlyIfMatch: existing.etag } : { onlyIfNew: true };
    const result = await store.setJSON(
      FEEDBACK_NOTES_KEY,
      { notes, updatedAt: now.toISOString() },
      writeOptions
    );
    if (result?.modified !== false) return entry;
  }
  throw new Error(`Concurrent update conflict for ${FEEDBACK_NOTES_KEY}`);
}

async function incrementCounterKey(store, key, eventNames, transform = null) {
  const names = Array.isArray(eventNames) ? eventNames : [eventNames];
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const existing = await store.getWithMetadata(key, { type: "json" });
    let next = existing?.data || null;
    for (const name of names) {
      next = incrementCount(next, name);
    }
    if (transform) next = transform(next, existing?.data || null);
    const writeOptions = existing?.etag ? { onlyIfMatch: existing.etag } : { onlyIfNew: true };
    const result = await store.setJSON(key, next, writeOptions);
    if (result?.modified !== false) return next;
  }
  throw new Error(`Concurrent update conflict for ${key}`);
}

export async function readDashboardData(store, now = new Date()) {
  const dates = Array.from({ length: 30 }, (_, offset) => {
    const date = new Date(now.getTime());
    date.setUTCDate(date.getUTCDate() - offset);
    return date.toISOString().slice(0, 10);
  });
  const [totals, uniqueTotals, feedbackNotesRecord, ...days] = await Promise.all([
    store.get("totals", { type: "json" }),
    store.get("unique/totals", { type: "json" }),
    store.get(FEEDBACK_NOTES_KEY, { type: "json" }),
    ...dates.map((date) => store.get(`day/${date}`, { type: "json" })),
  ]);
  const unique = uniqueTotals || {};
  const visits = Number(unique.landing_visit || 0);
  const feedbackNotes = (Array.isArray(feedbackNotesRecord?.notes) ? feedbackNotesRecord.notes : [])
    .filter((item) => isAllowedFeedbackDetail(item?.sentiment, item?.note))
    .map((item) => ({
      sentiment: item.sentiment,
      note: item.note,
      createdAt: typeof item?.createdAt === "string" ? item.createdAt : "",
    }))
    .reverse();
  return {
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
    feedbackNotes,
  };
}

export async function recordMetricEvent(store, eventName, visitorId = "", now = new Date()) {
  const date = now.toISOString().slice(0, 10);
  const dayKey = `day/${date}`;
  const isTrackableFunnel = FUNNEL_EVENTS.includes(eventName) && VISITOR_ID_PATTERN.test(visitorId);
  const tasks = [incrementCounterKey(store, "totals", eventName)];

  if (isTrackableFunnel) {
    const lifetimeHash = hashVisitorId(`lifetime:${eventName}:${visitorId}`);
    const dailyHash = hashVisitorId(`daily:${date}:${eventName}:${visitorId}`);
    const markerKey = `unique/${eventName}/${lifetimeHash}`;
    const dailyMarkerKey = `daily-unique/${date}/${eventName}/${dailyHash}`;
    tasks.push(
      (async () => {
        const lifetimeMark = await store.set(markerKey, now.toISOString(), { onlyIfNew: true });
        if (!lifetimeMark?.modified) return;
        try {
          await incrementCounterKey(store, "unique/totals", eventName, (next, prev) => ({
            ...next,
            trackingStartedAt: prev?.trackingStartedAt || now.toISOString(),
          }));
        } catch (err) {
          await store.delete(markerKey).catch(() => {});
          throw err;
        }
      })(),
      (async () => {
        const dailyMark = await store.set(dailyMarkerKey, now.toISOString(), { onlyIfNew: true });
        const dayEvents = dailyMark?.modified ? [eventName, `unique_${eventName}`] : [eventName];
        try {
          await incrementCounterKey(store, dayKey, dayEvents);
        } catch (err) {
          if (dailyMark?.modified) await store.delete(dailyMarkerKey).catch(() => {});
          throw err;
        }
      })()
    );
  } else {
    tasks.push(incrementCounterKey(store, dayKey, eventName));
  }

  const results = await Promise.allSettled(tasks);
  const rejected = results.find((res) => res.status === "rejected");
  if (rejected) throw rejected.reason;
}

async function readAdminDashboard(req) {
  if (!authEnabled()) return jsonResponse({ error: "Parent authentication is required." }, 503);
  const auth = await requireUser(req);
  if (auth.error) return jsonResponse({ error: "Sign in as the Storybox admin." }, 401);
  if (!canReadPilotDashboard(auth.user)) {
    return withRefreshedSession(jsonResponse({ error: "Admin access required." }, 403), auth);
  }
  try {
    const store = getStore(METRICS_STORE, { consistency: "strong" });
    const dashboard = await readDashboardData(store);
    return withRefreshedSession(jsonResponse(dashboard), auth);
  } catch {
    return withRefreshedSession(
      jsonResponse({ error: "Conversion metrics storage is temporarily unavailable." }, 503),
      auth
    );
  }
}

export default async (req, context) => {
  if (req.method === "GET") return readAdminDashboard(req);
  if (req.method !== "POST" && req.method !== "DELETE") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!req.headers.get("origin") || !isSameOrigin(req)) {
    return jsonResponse({ error: "Invalid request." }, 403);
  }
  if (!(await checkRateLimit(req, context, { bucketName: "pilot-metrics", max: 60 }))) {
    return jsonResponse({ error: "Too many pilot metric requests." }, 429);
  }
  if (req.method === "DELETE") {
    const response = jsonResponse({ ok: true, cleared: true });
    response.headers.append(
      "Set-Cookie",
      `${VIDEO_VOTE_COOKIE}=; Path=/api/pilot-metrics; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
    );
    return response;
  }
  const parsed = await parseJsonBody(req, 2048);
  if (parsed.error) return jsonResponse({ error: "Invalid pilot event payload size." }, 400);
  const body = parsed.body;
  if (!body || body.consent !== true) {
    return jsonResponse({ error: "Explicit adult telemetry consent is required." }, 400);
  }
  const eventName = body.event;
  if (!ALLOWED_PILOT_EVENTS.has(eventName)) {
    return jsonResponse({ error: "Unsupported pilot event." }, 400);
  }

  const isFunnelEvent = FUNNEL_EVENTS.includes(eventName);
  const isFeedbackNote = eventName === "story_feedback_note";
  const allowedKeys = ["event", "consent"];
  if (isFunnelEvent) allowedKeys.push("visitor_id");
  if (isFeedbackNote) allowedKeys.push("sentiment", "note");
  if (Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    return jsonResponse({ error: "Unsupported pilot event fields." }, 400);
  }
  const visitorId = body.visitor_id;
  if (Object.hasOwn(body, "visitor_id") &&
      (typeof visitorId !== "string" || !VISITOR_ID_PATTERN.test(visitorId))) {
    return jsonResponse({ error: "Invalid anonymous visitor ID." }, 400);
  }

  const { sentiment, note } = body;
  if (isFeedbackNote && !isAllowedFeedbackDetail(sentiment, note)) {
    return jsonResponse({ error: "Choose a feedback option for your rating." }, 400);
  }

  const isVideoVote = VIDEO_INTEREST_EVENTS.has(eventName);
  if (isVideoVote && parseCookies(req)[VIDEO_VOTE_COOKIE] === "1") {
    return jsonResponse({ ok: true, alreadyCounted: true });
  }

  let counted = true;
  try {
    const store = getStore(METRICS_STORE, { consistency: "strong" });
    await recordMetricEvent(store, eventName, visitorId);
    if (isFeedbackNote) {
      await recordFeedbackNote(store, { sentiment, note });
    }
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
