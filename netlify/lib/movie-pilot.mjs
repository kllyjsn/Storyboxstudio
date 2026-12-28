import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import { buildStorySpreads, cleanText, getOpenRouterKey, jsonResponse } from "./storybox.mjs";

export const MOVIE_MODEL = process.env.MOVIE_MODEL || "tbc/mischief-2";
export const MOVIE_RESOLUTION = process.env.MOVIE_RESOLUTION || "768p";
const RAW_CLIP_DURATION = Number.parseInt(process.env.MOVIE_CLIP_DURATION_SECONDS || "5", 10);
export const MOVIE_CLIP_DURATION_SECONDS = RAW_CLIP_DURATION === 10 ? 10 : 5;
export const UNLIMITED_MOVIE_LENGTHS = [3, 5, 8, 10];
export const MOVIE_PILOT_MAX_CLIPS_PER_USER =
  Number.parseInt(process.env.MOVIE_PILOT_MAX_CLIPS_PER_USER || "4", 10) || 4;

const MOVIE_USAGE_STORE = "storybox-movie-pilot-usage";
const MOVIE_JOB_TOKEN_TTL_SECONDS = 60 * 30;
const ILLUSTRATION_TOKEN_TTL_SECONDS = 60 * 60 * 24 * 30;
const MAX_MOVIE_BODY_BYTES = 8 * 1024 * 1024;
const MAX_FRAME_IMAGE_BYTES = 6 * 1024 * 1024;
const DEFAULT_UNLIMITED_EMAILS = ["kllyjsn@gmail.com"];
const ALLOWED_FRAME_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);

const localUsageFallback = new Map();
const localUsageLocks = new Map();

function getOpenRouterBaseUrl() {
  if (process.env.NODE_ENV === "test" && process.env.OPENROUTER_BASE_URL) {
    return process.env.OPENROUTER_BASE_URL.trim().replace(/\/+$/, "");
  }
  return "https://openrouter.ai/api/v1";
}

function getMovieTokenSecret() {
  const explicit = (
    process.env.MOVIE_JOB_SECRET ||
    process.env.APPROVAL_SECRET ||
    process.env.WORKOS_API_KEY ||
    ""
  ).trim();
  if (explicit) {
    return crypto.createHash("sha256").update(`storybox-movie-secret:${explicit}`).digest();
  }
  if (process.env.NODE_ENV === "test") {
    return crypto.createHash("sha256").update("storybox-test-movie-secret").digest();
  }
  throw new Error("Movie signing secret is not configured.");
}

export function getUnlimitedMovieEmails() {
  const configured = (process.env.MOVIE_PILOT_UNLIMITED_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...DEFAULT_UNLIMITED_EMAILS, ...configured]);
}

export function getInvitedMovieEmails() {
  const invited = (process.env.MOVIE_PILOT_INVITED_EMAILS || "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...getUnlimitedMovieEmails(), ...invited]);
}

export function isUnlimitedMovieUser(user) {
  if (!user || typeof user !== "object") return false;
  if (user.emailVerified === false) return false;
  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  if (!email) return false;
  return getUnlimitedMovieEmails().has(email);
}

export function isInvitedMovieUser(user) {
  if (!user || typeof user !== "object") return false;
  if (user.emailVerified === false) return false;
  const email = typeof user.email === "string" ? user.email.trim().toLowerCase() : "";
  if (!email) return false;
  return getInvitedMovieEmails().has(email);
}

function usageKey(userId) {
  return crypto.createHash("sha256").update(`movie-pilot:${userId}`).digest("hex");
}

function normalizeUsageRecord(raw) {
  const usedClips =
    raw && typeof raw.usedClips === "number" && Number.isFinite(raw.usedClips)
      ? Math.max(0, Math.floor(raw.usedClips))
      : 0;
  const refundedJobIds = Array.isArray(raw?.refundedJobIds)
    ? raw.refundedJobIds.filter((id) => typeof id === "string" && id).slice(-50)
    : [];
  return { usedClips, refundedJobIds };
}

async function runLocalLocked(key, fn) {
  const prev = localUsageLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  localUsageLocks.set(key, prev.then(() => current));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (localUsageLocks.get(key) === current) {
      localUsageLocks.delete(key);
    }
  }
}

async function mutateUserUsageAtomically(userId, mutator) {
  const key = usageKey(userId);
  try {
    const store = getStore(MOVIE_USAGE_STORE, { consistency: "strong" });
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const existing = await store.getWithMetadata(key, { type: "json" });
      const record = normalizeUsageRecord(existing?.data);
      const outcome = mutator(record);
      if (!outcome.write) return outcome.result;
      const writeOptions = existing?.etag ? { onlyIfMatch: existing.etag } : { onlyIfNew: true };
      const writeResult = await store.setJSON(
        key,
        { ...outcome.nextRecord, updatedAt: new Date().toISOString() },
        writeOptions
      );
      if (!writeResult || writeResult.modified !== false) {
        return outcome.result;
      }
    }
    throw new Error("Could not update pilot quota due to concurrent requests. Please try again.");
  } catch (err) {
    if (String(err?.message || "").includes("concurrent requests")) throw err;
    return runLocalLocked(key, () => {
      const record = normalizeUsageRecord(localUsageFallback.get(key));
      const outcome = mutator(record);
      if (outcome.write) {
        localUsageFallback.set(key, outcome.nextRecord);
      }
      return outcome.result;
    });
  }
}

async function readUserClipUsage(userId) {
  const key = usageKey(userId);
  try {
    const store = getStore(MOVIE_USAGE_STORE, { consistency: "strong" });
    const record = normalizeUsageRecord(await store.get(key, { type: "json" }));
    return record.usedClips;
  } catch {
    return normalizeUsageRecord(localUsageFallback.get(key)).usedClips;
  }
}

export async function getMoviePilotAccess(user) {
  const enabled = Boolean(getOpenRouterKey());
  if (!user || !user.id) {
    return {
      enabled,
      invited: false,
      eligible: false,
      requiresSignIn: true,
      unlimited: false,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      maxClips: MOVIE_PILOT_MAX_CLIPS_PER_USER,
      remainingClips: 0,
      allowedMovieLengths: [],
    };
  }
  if (isUnlimitedMovieUser(user)) {
    return {
      enabled,
      invited: true,
      eligible: enabled,
      requiresSignIn: false,
      unlimited: true,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      maxClips: null,
      remainingClips: null,
      allowedMovieLengths: [...UNLIMITED_MOVIE_LENGTHS],
    };
  }
  if (!isInvitedMovieUser(user)) {
    return {
      enabled,
      invited: false,
      eligible: false,
      requiresSignIn: false,
      unlimited: false,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      maxClips: 0,
      remainingClips: 0,
      allowedMovieLengths: [],
    };
  }
  const usedClips = await readUserClipUsage(user.id);
  const remainingClips = Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - usedClips);
  return {
    enabled,
    invited: true,
    eligible: enabled && remainingClips > 0,
    requiresSignIn: false,
    unlimited: false,
    model: MOVIE_MODEL,
    resolution: MOVIE_RESOLUTION,
    clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
    usedClips,
    maxClips: MOVIE_PILOT_MAX_CLIPS_PER_USER,
    remainingClips,
    allowedMovieLengths: [],
  };
}

export async function reserveMoviePilotClip(user) {
  if (isUnlimitedMovieUser(user)) {
    return { allowed: true, invited: true, unlimited: true, remainingClips: null };
  }
  if (!isInvitedMovieUser(user)) {
    return { allowed: false, invited: false, unlimited: false, remainingClips: 0 };
  }
  return mutateUserUsageAtomically(user.id, (record) => {
    if (record.usedClips >= MOVIE_PILOT_MAX_CLIPS_PER_USER) {
      return {
        write: false,
        result: { allowed: false, invited: true, unlimited: false, remainingClips: 0 },
      };
    }
    const nextUsed = record.usedClips + 1;
    return {
      write: true,
      nextRecord: { ...record, usedClips: nextUsed },
      result: {
        allowed: true,
        invited: true,
        unlimited: false,
        remainingClips: Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - nextUsed),
      },
    };
  });
}

export async function refundMoviePilotClip(user, jobId = null) {
  if (!user?.id || isUnlimitedMovieUser(user)) {
    return { refunded: false, remainingClips: null };
  }
  return mutateUserUsageAtomically(user.id, (record) => {
    if (jobId && record.refundedJobIds.includes(jobId)) {
      return {
        write: false,
        result: {
          refunded: false,
          remainingClips: Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - record.usedClips),
        },
      };
    }
    const nextUsed = Math.max(0, record.usedClips - 1);
    const nextRefunded = jobId ? [...record.refundedJobIds, jobId].slice(-50) : record.refundedJobIds;
    return {
      write: true,
      nextRecord: { usedClips: nextUsed, refundedJobIds: nextRefunded },
      result: {
        refunded: nextUsed !== record.usedClips,
        remainingClips: Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - nextUsed),
      },
    };
  });
}

const VISUAL_MOTION_CUE_RE =
  /\b(lanterns?|glow(?:s|ed|ing)?|shimmer(?:s|ed|ing)?|rippl(?:e|es|ed|ing)|river|stream|breeze|wind|leaves|flutter(?:s|ed|ing)?|sail(?:s|ed|ing)?|drift(?:s|ed|ing)?|swirl(?:s|ed|ing)?|danc(?:e|es|ed|ing)|stars?|firefl(?:y|ies)|snow(?:ing|flakes?)?|rain(?:ing|drops?)?|sparkl(?:e|es|ed|ing)|waves?|clouds?)\b/gi;

function scoreSpreadVisualMotion(spread) {
  const text = String(spread?.text || "");
  if (!text) return 0;
  const matches = text.match(VISUAL_MOTION_CUE_RE);
  return matches ? matches.length : 0;
}

export function selectHybridMovieShots(spreads) {
  if (!Array.isArray(spreads) || spreads.length === 0) return [];
  const bestByChapter = new Map();
  spreads.forEach((spread, index) => {
    const ch = typeof spread?.chapterIndex === "number" ? spread.chapterIndex : index;
    const score = scoreSpreadVisualMotion(spread);
    const existing = bestByChapter.get(ch);
    if (!existing || score > existing.score) {
      bestByChapter.set(ch, { index, score });
    }
  });
  const targetCount = Math.max(1, Math.min(spreads.length, Math.round(spreads.length * 0.4)));
  const ordered = [...bestByChapter.values()].map((item) => item.index);
  if (ordered.length > targetCount) {
    return ordered.slice(0, targetCount);
  }
  return ordered.sort((a, b) => a - b);
}

const DIRECTOR_PII_RE =
  /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/\S+|\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b)/i;
const DIRECTOR_ADDRESS_RE =
  /\b\d{2,5}\s+(?!(?:the|a|an|crossing|along|across|down|up|on|in|by|near|of|to|from)\b)[a-z]+(?:\s+(?!(?:the|a|an|crossing|along|across|down|up|on|in|by|near|of|to|from)\b)[a-z]+){0,2}\s+(?:street|st\.?|avenue|ave\.?|road|rd\.?|lane|ln\.?|drive|dr\.?|boulevard|blvd\.?|court|ct\.?|way)\b/i;

export function sanitizeDirectorNotes(value) {
  const cleaned = cleanText(value, 280);
  if (!cleaned) return "";
  if (DIRECTOR_PII_RE.test(cleaned) || DIRECTOR_ADDRESS_RE.test(cleaned)) {
    throw new Error("Keep movie revision notes focused on visuals and motion—please remove addresses, emails, phone numbers, or links.");
  }
  return cleaned;
}

export function buildMovieClipPrompt({
  title,
  chapters,
  spreadIndex,
  visualBible = "",
  directorNotes = "",
  bridgeToNextScene = false,
}) {
  const spreads = buildStorySpreads(chapters);
  const spread = spreads[spreadIndex];
  if (!spread) {
    throw new Error("Choose a valid scene to animate.");
  }
  const nextSpread = bridgeToNextScene ? spreads[spreadIndex + 1] || null : null;
  const passage = cleanText(spread.text, 380);
  const nextPassage = nextSpread ? cleanText(nextSpread.text, 240) : "";
  const guide = cleanText(visualBible, 360);
  const notes = sanitizeDirectorNotes(directorNotes);
  const shotRoleMotion =
    spreadIndex === 0
      ? "Slow, welcoming establishing camera glide into the painted world, letting young viewers take in the setting without rush."
      : spreadIndex === spreads.length - 1
        ? "Gentle, unhurried camera pull-back settling into a warm, peaceful closing tableau."
        : "Unhurried painterly camera drift or subtle push-in on character expression, blinking eyes, and soft natural movement (leaves, water, lantern light).";
  const fidelityRules =
    "Preserve authentic hand-painted cold-press watercolor paper grain and stable character faces, hands, clothing, and proportions. Calm, low-stimulation pacing for young children: no frantic cartoon motion, morphing, flickering, warping, or sudden cuts. Strictly wholesome and child-safe. No text, letters, captions, logos, watermarks, or scary imagery.";
  if (nextSpread) {
    return [
      "Gentle, calm 2D hand-painted cold-press watercolor picture-book film transition.",
      `Story: ${cleanText(title, 120)}.`,
      `Transition smoothly over 5 seconds from Scene ${spreadIndex + 1} (${cleanText(spread.chapterTitle, 100)}) into Scene ${spreadIndex + 2} (${cleanText(nextSpread.chapterTitle, 100)}) without looping or sudden cuts.`,
      guide ? `Keep character appearance and palette consistent: ${guide}.` : "",
      `Opening scene moment: ${passage}`,
      `Flowing naturally into the next scene: ${nextPassage}`,
      notes ? `Parent direction for this revision: ${notes}.` : "",
      "Fluid continuous camera glide, natural character movement, warm painterly watercolor continuity, landing seamlessly on the exact composition of the next scene.",
      fidelityRules,
    ]
      .filter(Boolean)
      .join(" ");
  }
  return [
    "Gentle, calm 2D hand-painted cold-press watercolor picture-book animation.",
    `Story: ${cleanText(title, 120)}. Scene: ${cleanText(spread.chapterTitle, 100)}.`,
    guide ? `Keep character appearance and palette consistent: ${guide}.` : "",
    `One-shot natural 5-second storybook motion matching this moment (no looping): ${passage}`,
    notes ? `Parent direction for this revision: ${notes}.` : "",
    shotRoleMotion,
    fidelityRules,
  ]
    .filter(Boolean)
    .join(" ");
}

export function parseFrameDataUrl(value) {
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
  const bytes = Buffer.from(base64Body, "base64");
  if (bytes.length < 128 || bytes.length > MAX_FRAME_IMAGE_BYTES) {
    throw new Error("The watercolor keyframe size is outside the supported range.");
  }
  return {
    dataUrl: `data:${mime};base64,${base64Body}`,
    bytes,
    mime,
  };
}

export function validateFrameDataUrl(value) {
  return parseFrameDataUrl(value).dataUrl;
}

export function issueIllustrationToken({
  storyDigest,
  spreadIndex,
  imageBytes,
  issuedAt = Math.floor(Date.now() / 1000),
}) {
  const imageHash = crypto.createHash("sha256").update(imageBytes).digest("hex");
  const payload = Buffer.from(
    JSON.stringify({ d: storyDigest, s: spreadIndex, h: imageHash, iat: issuedAt }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getMovieTokenSecret())
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyIllustrationToken({
  token,
  storyDigest,
  spreadIndex,
  imageBytes,
  nowSeconds = Math.floor(Date.now() / 1000),
}) {
  if (typeof token !== "string" || !token.includes(".")) return false;
  const [payloadB64, providedSig] = token.split(".", 2);
  if (!payloadB64 || !providedSig) return false;
  const expectedSig = crypto
    .createHmac("sha256", getMovieTokenSecret())
    .update(payloadB64)
    .digest("base64url");
  const left = Buffer.from(providedSig, "utf8");
  const right = Buffer.from(expectedSig, "utf8");
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return false;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    if (
      !parsed ||
      parsed.d !== storyDigest ||
      parsed.s !== spreadIndex ||
      typeof parsed.h !== "string" ||
      typeof parsed.iat !== "number"
    ) {
      return false;
    }
    if (nowSeconds - parsed.iat > ILLUSTRATION_TOKEN_TTL_SECONDS) return false;
    const actualHash = crypto.createHash("sha256").update(imageBytes).digest("hex");
    return parsed.h === actualHash;
  } catch {
    return false;
  }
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

export async function submitOpenRouterMovieClip({ prompt, frameDataUrl, nextFrameDataUrl = "" }) {
  const baseUrl = getOpenRouterBaseUrl();
  const frameImages = [
    {
      type: "image_url",
      image_url: { url: frameDataUrl },
      frame_type: "first_frame",
    },
  ];
  if (nextFrameDataUrl) {
    frameImages.push({
      type: "image_url",
      image_url: { url: nextFrameDataUrl },
      frame_type: "last_frame",
    });
  }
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
      frame_images: frameImages,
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
