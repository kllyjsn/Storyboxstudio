import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import { buildStorySpreads, cleanText, getOpenRouterKey, jsonResponse } from "./storybox.mjs";

export const MOVIE_MODEL = process.env.MOVIE_MODEL || "tbc/mischief-2";
export const MOVIE_RESOLUTION = process.env.MOVIE_RESOLUTION || "768p";
export const MOVIE_CLIP_DURATION_SECONDS = 10;
export const MOVIE_PILOT_MAX_CLIPS_PER_USER =
  Number.parseInt(process.env.MOVIE_PILOT_MAX_CLIPS_PER_USER || "4", 10) || 4;

const MOVIE_USAGE_STORE = "storybox-movie-pilot-usage";
const MOVIE_JOB_TOKEN_TTL_SECONDS = 60 * 30;
const MAX_MOVIE_BODY_BYTES = 8 * 1024 * 1024;
const MAX_FRAME_IMAGE_BYTES = 6 * 1024 * 1024;
const DEFAULT_UNLIMITED_EMAILS = ["kllyjsn@gmail.com"];
const ALLOWED_FRAME_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const localUsageFallback = new Map();

function getOpenRouterBaseUrl() {
  if (process.env.NODE_ENV === "test" && process.env.OPENROUTER_BASE_URL) {
    return process.env.OPENROUTER_BASE_URL.trim().replace(/\/+$/, "");
  }
  return "https://openrouter.ai/api/v1";
}

function getMovieTokenSecret() {
  const explicit = (process.env.MOVIE_JOB_SECRET || process.env.APPROVAL_SECRET || "").trim();
  if (explicit) {
    return Buffer.from(explicit, "utf8");
  }
  const seed =
    (process.env.SITE_ID || process.env.WORKOS_API_KEY || "").trim() ||
    "storybox-netlify-demo-movie-secret";
  return crypto.createHash("sha256").update(`storybox-movie-job:${seed}`).digest();
}

export function getUnlimitedMovieEmails() {
  const configured = (process.env.MOVIE_PILOT_UNLIMITED_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_UNLIMITED_EMAILS, ...configured]);
}

export function isUnlimitedMovieUser(user) {
  if (!user || typeof user !== "object") return false;
  if (user.emailVerified === false) return false;
  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  if (!email) return false;
  return getUnlimitedMovieEmails().has(email);
}

function usageKey(userId) {
  return crypto.createHash("sha256").update(`movie-pilot:${userId}`).digest("hex");
}

async function readUserClipUsage(userId) {
  const key = usageKey(userId);
  try {
    const store = getStore(MOVIE_USAGE_STORE, { consistency: "strong" });
    const record = await store.get(key, { type: "json" });
    if (record && typeof record.usedClips === "number" && Number.isFinite(record.usedClips)) {
      return Math.max(0, Math.floor(record.usedClips));
    }
    return 0;
  } catch {
    return Math.max(0, localUsageFallback.get(key) || 0);
  }
}

async function writeUserClipUsage(userId, usedClips) {
  const key = usageKey(userId);
  const safeCount = Math.max(0, Math.floor(usedClips));
  try {
    const store = getStore(MOVIE_USAGE_STORE, { consistency: "strong" });
    await store.setJSON(key, { usedClips: safeCount, updatedAt: new Date().toISOString() });
  } catch {
    localUsageFallback.set(key, safeCount);
  }
  return safeCount;
}

export async function getMoviePilotAccess(user) {
  const enabled = Boolean(getOpenRouterKey());
  if (!user || !user.id) {
    return {
      enabled,
      eligible: false,
      requiresSignIn: true,
      unlimited: false,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      maxClips: MOVIE_PILOT_MAX_CLIPS_PER_USER,
      remainingClips: 0,
    };
  }
  if (isUnlimitedMovieUser(user)) {
    return {
      enabled,
      eligible: enabled,
      requiresSignIn: false,
      unlimited: true,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      maxClips: null,
      remainingClips: null,
    };
  }
  const usedClips = await readUserClipUsage(user.id);
  const remainingClips = Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - usedClips);
  return {
    enabled,
    eligible: enabled && remainingClips > 0,
    requiresSignIn: false,
    unlimited: false,
    model: MOVIE_MODEL,
    resolution: MOVIE_RESOLUTION,
    clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
    usedClips,
    maxClips: MOVIE_PILOT_MAX_CLIPS_PER_USER,
    remainingClips,
  };
}

export async function reserveMoviePilotClip(user) {
  if (isUnlimitedMovieUser(user)) {
    return { allowed: true, unlimited: true, remainingClips: null };
  }
  const used = await readUserClipUsage(user.id);
  if (used >= MOVIE_PILOT_MAX_CLIPS_PER_USER) {
    return { allowed: false, unlimited: false, remainingClips: 0 };
  }
  const nextUsed = await writeUserClipUsage(user.id, used + 1);
  return {
    allowed: true,
    unlimited: false,
    remainingClips: Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - nextUsed),
  };
}

export async function refundMoviePilotClip(user) {
  if (!user?.id || isUnlimitedMovieUser(user)) return;
  const used = await readUserClipUsage(user.id);
  if (used > 0) {
    await writeUserClipUsage(user.id, used - 1);
  }
}

export function selectHybridMovieShots(spreads) {
  if (!Array.isArray(spreads) || spreads.length === 0) return [];
  const chosen = new Set();
  const seenChapters = new Set();
  spreads.forEach((spread, index) => {
    const ch = typeof spread?.chapterIndex === "number" ? spread.chapterIndex : index;
    if (!seenChapters.has(ch)) {
      seenChapters.add(ch);
      chosen.add(index);
    }
  });
  const targetCount = Math.max(1, Math.min(spreads.length, Math.round(spreads.length * 0.4)));
  const ordered = [...chosen];
  if (ordered.length > targetCount) {
    return ordered.slice(0, targetCount);
  }
  return ordered.sort((a, b) => a - b);
}

export function buildMovieClipPrompt({ title, chapters, spreadIndex, visualBible = "" }) {
  const spreads = buildStorySpreads(chapters);
  const spread = spreads[spreadIndex];
  if (!spread) {
    throw new Error("Choose a valid scene to animate.");
  }
  const passage = cleanText(spread.text, 420);
  const guide = cleanText(visualBible, 360);
  return [
    "Gentle, calm 2D hand-painted cold-press watercolor picture-book animation.",
    `Story: ${cleanText(title, 120)}. Scene: ${cleanText(spread.chapterTitle, 100)}.`,
    guide ? `Keep character appearance and palette consistent: ${guide}.` : "",
    `Subtle natural motion matching this moment: ${passage}`,
    "Slow, soothing storybook camera drift, blinking eyes, soft breeze, warm lighting, smooth motion.",
    "Strictly wholesome and child-safe. No text, letters, captions, logos, watermarks, sudden cuts, or scary imagery.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function validateFrameDataUrl(value) {
  if (typeof value !== "string" || !value.startsWith("data:image/")) {
    throw new Error("Provide the approved watercolor illustration to animate.");
  }
  const match = value.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    throw new Error("The watercolor keyframe format is invalid.");
  }
  const mime = match[1].toLowerCase();
  if (!ALLOWED_FRAME_MIMES.has(mime)) {
    throw new Error("Unsupported illustration image format.");
  }
  const base64Body = match[2].replace(/\s+/g, "");
  const approxBytes = Math.floor((base64Body.length * 3) / 4);
  if (approxBytes < 128 || approxBytes > MAX_FRAME_IMAGE_BYTES) {
    throw new Error("The watercolor keyframe size is outside the supported range.");
  }
  return `data:${mime};base64,${base64Body}`;
}

export async function parseMovieJsonBody(req) {
  const contentLength = Number.parseInt(req.headers.get("content-length") || "0", 10);
  if (contentLength > MAX_MOVIE_BODY_BYTES) {
    return { error: jsonResponse({ error: "Request body is too large." }, 413) };
  }
  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_MOVIE_BODY_BYTES) {
    return { error: jsonResponse({ error: "Request body is too large." }, 413) };
  }
  try {
    const body = raw ? JSON.parse(raw) : {};
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: jsonResponse({ error: "Invalid JSON request body." }, 400) };
    }
    return { body };
  } catch {
    return { error: jsonResponse({ error: "Invalid JSON request body." }, 400) };
  }
}

export function isAllowedOpenRouterVideoUrl(urlString) {
  if (typeof urlString !== "string" || !urlString) return false;
  try {
    const base = new URL(getOpenRouterBaseUrl());
    const target = new URL(urlString);
    return target.origin === base.origin && target.pathname.startsWith("/api/v1/videos/");
  } catch {
    return false;
  }
}

export function issueMovieJobToken({ userId, jobId, pollingUrl, issuedAt = Math.floor(Date.now() / 1000) }) {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, j: jobId, p: pollingUrl, iat: issuedAt }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getMovieTokenSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyMovieJobToken(token, expectedUserId, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [payloadB64, providedSig] = token.split(".", 2);
  if (!payloadB64 || !providedSig) return null;
  const expectedSig = crypto
    .createHmac("sha256", getMovieTokenSecret())
    .update(payloadB64)
    .digest("base64url");
  const left = Buffer.from(providedSig, "utf8");
  const right = Buffer.from(expectedSig, "utf8");
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (!parsed || parsed.u !== expectedUserId || typeof parsed.j !== "string" || typeof parsed.p !== "string") {
      return null;
    }
    if (typeof parsed.iat !== "number" || nowSeconds - parsed.iat > MOVIE_JOB_TOKEN_TTL_SECONDS) {
      return null;
    }
    if (!isAllowedOpenRouterVideoUrl(parsed.p)) {
      return null;
    }
    return { userId: parsed.u, jobId: parsed.j, pollingUrl: parsed.p, issuedAt: parsed.iat };
  } catch {
    return null;
  }
}

function openrouterHeaders() {
  const apiKey = getOpenRouterKey();
  if (!apiKey) {
    throw new Error("OPENROUTER_API_KEY is not configured.");
  }
  return {
    Authorization: `Bearer ${apiKey}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://storybox-studio.netlify.app",
    "X-Title": "Storybox Studio",
  };
}

export async function submitOpenRouterMovieClip({ prompt, frameDataUrl }) {
  const baseUrl = getOpenRouterBaseUrl();
  const response = await fetch(`${baseUrl}/videos`, {
    method: "POST",
    headers: openrouterHeaders(),
    body: JSON.stringify({
      model: MOVIE_MODEL,
      prompt,
      duration: MOVIE_CLIP_DURATION_SECONDS,
      resolution: MOVIE_RESOLUTION,
      aspect_ratio: "16:9",
      generate_audio: false,
      frame_images: [
        {
          type: "image_url",
          image_url: { url: frameDataUrl },
          frame_type: "first_frame",
        },
      ],
    }),
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!response.ok && response.status !== 202) {
    const errMsg = data?.error?.message || data?.error || `Video request failed (${response.status}).`;
    throw new Error(String(errMsg).slice(0, 240));
  }
  const jobId = data.id;
  const rawPollingUrl = data.polling_url || (jobId ? `/api/v1/videos/${jobId}` : "");
  const pollingUrl = rawPollingUrl.startsWith("http")
    ? rawPollingUrl
    : `${new URL(baseUrl).origin}${rawPollingUrl.startsWith("/") ? "" : "/"}${rawPollingUrl}`;
  if (!jobId || !isAllowedOpenRouterVideoUrl(pollingUrl)) {
    throw new Error("The video provider returned an invalid job reference.");
  }
  return {
    jobId,
    pollingUrl,
    status: data.status || "pending",
  };
}

export async function pollOpenRouterMovieClip(pollingUrl) {
  if (!isAllowedOpenRouterVideoUrl(pollingUrl)) {
    throw new Error("Invalid video job polling URL.");
  }
  const response = await fetch(pollingUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${getOpenRouterKey()}`,
      "HTTP-Referer": "https://storybox-studio.netlify.app",
      "X-Title": "Storybox Studio",
    },
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!response.ok) {
    throw new Error(data?.error?.message || `Video status check failed (${response.status}).`);
  }
  const status = String(data.status || "pending").toLowerCase();
  if (status === "completed") {
    const urls = Array.isArray(data.unsigned_urls) ? data.unsigned_urls : [];
    const downloadUrl = urls[0];
    if (!downloadUrl || typeof downloadUrl !== "string") {
      throw new Error("Completed video job did not include a download URL.");
    }
    const videoResponse = await fetch(downloadUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${getOpenRouterKey()}`,
      },
    });
    if (!videoResponse.ok) {
      throw new Error(`Could not download finished clip (${videoResponse.status}).`);
    }
    const bytes = new Uint8Array(await videoResponse.arrayBuffer());
    const contentType = videoResponse.headers.get("content-type") || "video/mp4";
    return {
      status: "completed",
      bytes,
      contentType,
      costUsd: typeof data?.usage?.cost === "number" ? data.usage.cost : null,
    };
  }
  if (["failed", "cancelled", "expired"].includes(status)) {
    return {
      status: "failed",
      error: data?.error?.message || data?.error || `Video generation ${status}.`,
    };
  }
  return { status: "pending" };
}
