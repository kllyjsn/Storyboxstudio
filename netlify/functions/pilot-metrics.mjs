import { getStore } from "@netlify/blobs";
import { isSameOrigin } from "../lib/auth.mjs";
import { jsonResponse, parseJsonBody } from "../lib/storybox.mjs";

const METRICS_STORE = "storybox-pilot-metrics";
export const ALLOWED_PILOT_EVENTS = new Set([
  "story_created",
  "story_repeated",
  "story_approved",
  "audio_created",
  "storybook_illustrated",
  "storybook_completed",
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

export default async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isSameOrigin(req)) {
    return jsonResponse({ error: "Invalid request." }, 403);
  }
  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const eventName = typeof parsed.body?.event === "string" ? parsed.body.event.trim() : "";
  if (!ALLOWED_PILOT_EVENTS.has(eventName)) {
    return jsonResponse({ error: "Unsupported pilot event." }, 400);
  }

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
    // Non-blocking: pilot analytics must never interrupt parents.
  }

  return jsonResponse({ ok: true });
};

export const config = {
  path: "/api/pilot-metrics",
};
