import crypto from "node:crypto";
import { getStore } from "@netlify/blobs";
import { getPublicMovieCreditPacks, stripeCreditsEnabled } from "./movie-credits.mjs";
import { buildStorySpreads, cleanText, getOpenRouterKey, jsonResponse } from "./storybox.mjs";

export const MOVIE_MODEL = process.env.MOVIE_MODEL || "google/veo-3.1-fast";
export const MOVIE_RESOLUTION = process.env.MOVIE_RESOLUTION || "1080p";
const ALLOWED_CLIP_DURATIONS = /^google\/veo/i.test(MOVIE_MODEL)
  ? new Set([4, 6, 8])
  : new Set([4, 5, 6, 8, 10]);
const DEFAULT_CLIP_DURATION = /^tbc\/mischief/i.test(MOVIE_MODEL) ? 5 : 8;
const RAW_CLIP_DURATION = Number.parseInt(
  process.env.MOVIE_CLIP_DURATION_SECONDS || String(DEFAULT_CLIP_DURATION),
  10
);
export const MOVIE_CLIP_DURATION_SECONDS = ALLOWED_CLIP_DURATIONS.has(RAW_CLIP_DURATION)
  ? RAW_CLIP_DURATION
  : DEFAULT_CLIP_DURATION;
export const MOVIE_GENERATE_AUDIO = process.env.MOVIE_GENERATE_AUDIO === "true";
export const UNLIMITED_MOVIE_LENGTHS = [3, 5, 8, 10];
export const MOVIE_PILOT_MAX_CLIPS_PER_USER =
  Number.parseInt(process.env.MOVIE_PILOT_MAX_CLIPS_PER_USER || "4", 10) || 4;

const MOVIE_USAGE_STORE = "storybox-movie-pilot-usage";
const MOVIE_JOB_TOKEN_TTL_SECONDS = 60 * 60 * 24;
const MOVIE_RESERVATION_BUCKETS = new Set(["free", "paid", "unlimited"]);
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
  const purchasedCredits =
    raw && typeof raw.purchasedCredits === "number" && Number.isFinite(raw.purchasedCredits)
      ? Math.max(0, Math.floor(raw.purchasedCredits))
      : 0;
  const usedPurchasedCredits =
    raw && typeof raw.usedPurchasedCredits === "number" && Number.isFinite(raw.usedPurchasedCredits)
      ? Math.max(0, Math.floor(raw.usedPurchasedCredits))
      : 0;
  const refundedJobIds = Array.isArray(raw?.refundedJobIds)
    ? raw.refundedJobIds.filter((id) => typeof id === "string" && id).slice(-50)
    : [];
  const grantedSessionIds = Array.isArray(raw?.grantedSessionIds)
    ? raw.grantedSessionIds.filter((id) => typeof id === "string" && id)
    : [];
  const grantedPaymentIntentIds = Array.isArray(raw?.grantedPaymentIntentIds) ? raw.grantedPaymentIntentIds : [];
  const creditReversals = Array.isArray(raw?.creditReversals) ? raw.creditReversals : [];
  return {
    usedClips, purchasedCredits, usedPurchasedCredits, refundedJobIds, grantedSessionIds,
    grantedPaymentIntentIds, creditReversals,
  };
}

function computeRemainingFreeClips(user, record) {
  if (!isInvitedMovieUser(user)) return 0;
  return Math.max(0, MOVIE_PILOT_MAX_CLIPS_PER_USER - (record?.usedClips || 0));
}

function computeRemainingPurchasedCredits(record) {
  return Math.max(0, (record?.purchasedCredits || 0) - (record?.usedPurchasedCredits || 0));
}

function computeTotalClipsAllowed(user, record) {
  const freePilotClips = isInvitedMovieUser(user) ? MOVIE_PILOT_MAX_CLIPS_PER_USER : 0;
  return freePilotClips + (record?.purchasedCredits || 0);
}

function computeRemainingClips(user, record) {
  return computeRemainingFreeClips(user, record) + computeRemainingPurchasedCredits(record);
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

async function mutateUserUsageAtomically(userId, mutator, { requireDurableStore = false } = {}) {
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
    if (requireDurableStore && process.env.NODE_ENV !== "test") {
      throw new Error("Could not persist paid movie credits to durable storage. Please retry.");
    }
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

async function readUserUsageRecord(userId) {
  const key = usageKey(userId);
  try {
    const store = getStore(MOVIE_USAGE_STORE, { consistency: "strong" });
    return normalizeUsageRecord(await store.get(key, { type: "json" }));
  } catch {
    return normalizeUsageRecord(localUsageFallback.get(key));
  }
}

export async function grantMovieCredits(userId, credits, sessionId, paymentIntentId = "") {
  const amount = Number.isInteger(credits) && credits > 0 ? credits : 0;
  const cleanSessionId = typeof sessionId === "string" ? sessionId.trim() : "";
  if (!userId || amount <= 0 || !cleanSessionId) {
    throw new Error("Invalid movie credit grant.");
  }
  return mutateUserUsageAtomically(
    userId,
    (record) => {
      const reversal = record.creditReversals.find((item) => item.paymentIntentId === paymentIntentId);
      const creditedCredits = Math.max(0, amount - (reversal?.credits || 0));
      if (record.grantedSessionIds.includes(cleanSessionId) ||
          (paymentIntentId && record.grantedPaymentIntentIds.includes(paymentIntentId))) {
        return {
          write: false,
          result: {
            granted: false,
            duplicate: true,
            creditedCredits,
            purchasedCredits: record.purchasedCredits,
          },
        };
      }
      const nextPurchased = record.purchasedCredits + creditedCredits;
      const nextGranted = [...record.grantedSessionIds, cleanSessionId];
      return {
        write: true,
        nextRecord: {
          ...record,
          purchasedCredits: nextPurchased,
          grantedSessionIds: nextGranted,
          grantedPaymentIntentIds: paymentIntentId
            ? [...record.grantedPaymentIntentIds, paymentIntentId]
            : record.grantedPaymentIntentIds,
        },
        result: {
          granted: creditedCredits > 0,
          duplicate: false,
          creditedCredits,
          purchasedCredits: nextPurchased,
        },
      };
    },
    { requireDurableStore: true }
  );
}

export async function reverseMovieCredits({ userId, paymentIntentId, sessionId, kind, packCredits, credits }) {
  const counter = kind === "refund" ? "refundedCredits" : kind === "dispute" ? "disputedCredits" : null;
  if (!userId || !paymentIntentId || !counter || !Number.isSafeInteger(packCredits) ||
      !Number.isSafeInteger(credits) || credits <= 0 || credits > packCredits) {
    throw new Error("Invalid movie credit reversal.");
  }
  return mutateUserUsageAtomically(
    userId,
    (record) => {
      const previous = record.creditReversals.find((item) => item.paymentIntentId === paymentIntentId);
      if ((previous?.[counter] || 0) >= credits) return { write: false };

      const next = {
        paymentIntentId,
        refundedCredits: previous?.refundedCredits || 0,
        disputedCredits: previous?.disputedCredits || 0,
        [counter]: credits,
      };
      const alreadyReversed = previous?.credits || 0;
      // Older records contain only the total; don't debit it again while rebuilding the counters.
      next.credits = Math.max(alreadyReversed, Math.min(packCredits, next.refundedCredits + next.disputedCredits));
      const granted = record.grantedPaymentIntentIds.includes(paymentIntentId) ||
        (sessionId && record.grantedSessionIds.includes(sessionId));
      const debit = granted ? next.credits - alreadyReversed : 0;
      const purchasedCredits = Math.max(0, record.purchasedCredits - debit);
      return {
        write: true,
        nextRecord: {
          ...record,
          purchasedCredits,
          usedPurchasedCredits: Math.min(record.usedPurchasedCredits, purchasedCredits),
          creditReversals: [
            ...record.creditReversals.filter((item) => item.paymentIntentId !== paymentIntentId),
            next,
          ],
        },
      };
    },
    { requireDurableStore: true }
  );
}

export async function getMoviePilotAccess(user) {
  const enabled = Boolean(getOpenRouterKey());
  const creditsEnabled = enabled && stripeCreditsEnabled();
  const packs = creditsEnabled ? getPublicMovieCreditPacks() : [];
  if (!user || !user.id) {
    return {
      enabled,
      invited: false,
      eligible: false,
      requiresSignIn: true,
      unlimited: false,
      creditsEnabled,
      canPurchaseCredits: creditsEnabled,
      packs,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      purchasedCredits: 0,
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
      creditsEnabled,
      canPurchaseCredits: false,
      packs,
      model: MOVIE_MODEL,
      resolution: MOVIE_RESOLUTION,
      clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
      usedClips: 0,
      purchasedCredits: 0,
      maxClips: null,
      remainingClips: null,
      allowedMovieLengths: [...UNLIMITED_MOVIE_LENGTHS],
    };
  }
  const invited = isInvitedMovieUser(user);
  const record = await readUserUsageRecord(user.id);
  const maxClips = computeTotalClipsAllowed(user, record);
  const remainingClips = computeRemainingClips(user, record);
  return {
    enabled,
    invited,
    eligible: enabled && remainingClips > 0,
    requiresSignIn: false,
    unlimited: false,
    creditsEnabled,
    canPurchaseCredits: creditsEnabled,
    packs,
    model: MOVIE_MODEL,
    resolution: MOVIE_RESOLUTION,
    clipDurationSeconds: MOVIE_CLIP_DURATION_SECONDS,
    usedClips: record.usedClips,
    purchasedCredits: record.purchasedCredits,
    maxClips,
    remainingClips,
    allowedMovieLengths: [],
  };
}

export async function reserveMoviePilotClip(user) {
  if (isUnlimitedMovieUser(user)) {
    return { allowed: true, invited: true, unlimited: true, bucket: "unlimited", remainingClips: null };
  }
  if (!user?.id) {
    return { allowed: false, invited: false, unlimited: false, remainingClips: 0 };
  }
  const invited = isInvitedMovieUser(user);
  return mutateUserUsageAtomically(user.id, (record) => {
    const remainingFree = computeRemainingFreeClips(user, record);
    const remainingPaid = computeRemainingPurchasedCredits(record);
    if (remainingFree + remainingPaid <= 0) {
      return {
        write: false,
        result: { allowed: false, invited, unlimited: false, remainingClips: 0 },
      };
    }
    const nextRecord =
      remainingFree > 0
        ? { ...record, usedClips: record.usedClips + 1 }
        : { ...record, usedPurchasedCredits: record.usedPurchasedCredits + 1 };
    return {
      write: true,
      nextRecord,
      result: {
        allowed: true,
        invited,
        unlimited: false,
        bucket: remainingFree > 0 ? "free" : "paid",
        remainingClips: computeRemainingClips(user, nextRecord),
      },
    };
  });
}

export async function refundMoviePilotClip(user, jobId = null, bucket = null) {
  if (!user?.id || bucket === "unlimited") {
    return { refunded: false, remainingClips: null };
  }
  return mutateUserUsageAtomically(user.id, (record) => {
    const counter = bucket === "free" ? "usedClips" : bucket === "paid" ? "usedPurchasedCredits" : null;
    if (!counter || record[counter] <= 0 || (jobId && record.refundedJobIds.includes(jobId))) {
      return {
        write: false,
        result: {
          refunded: false,
          remainingClips: computeRemainingClips(user, record),
        },
      };
    }
    const nextRecord = {
      ...record,
      [counter]: record[counter] - 1,
      refundedJobIds: jobId ? [...record.refundedJobIds, jobId].slice(-50) : record.refundedJobIds,
    };
    return {
      write: true,
      nextRecord,
      result: {
        refunded: true,
        remainingClips: computeRemainingClips(user, nextRecord),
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

function buildSceneDirection(spread, spreadIndex, totalSpreads) {
  const text = String(spread?.text || "");
  const lower = text.toLowerCase();

  let cameraMove;
  if (spreadIndex === 0) {
    cameraMove =
      "Camera: slow, welcoming theatrical establishing dolly-in with layered foreground/background parallax, inviting young viewers into the painted world.";
  } else if (spreadIndex === totalSpreads - 1) {
    cameraMove =
      "Camera: unhurried, peaceful pull-back settling into a warm storybook closing tableau as light softens.";
  } else if (/\b(walk|ran|run|sail|drift|glide|ski|climb|cross|follow|path|trail|journey|ride|skip|paddle)\b/.test(lower)) {
    cameraMove =
      "Camera: smooth, steady lateral tracking glide matching the character's unhurried forward movement with subtle depth parallax.";
  } else if (/\b(whisper|smile|laugh|look|notice|discover|wonder|ask|said|hold|hug|listen|stare|eyes)\b/.test(lower)) {
    cameraMove =
      "Camera: intimate, gentle push-in framing character expression, natural eye blinks, subtle breathing, and warm body language.";
  } else {
    cameraMove =
      "Camera: calm painterly dolly drift with soft multi-plane parallax and natural character micro-acting (blinking eyes, subtle head turn, gentle hand motion).";
  }

  const atmosphereCues = [];
  const foleyCues = [];
  if (/\b(creek|river|stream|water|pond|lake|boat|wave|rain|puddle|splash)\b/.test(lower)) {
    atmosphereCues.push("glinting watercolor ripples and soft shifting reflections across the water");
    foleyCues.push("gentle trickling water");
  }
  if (/\b(snow|winter|frost|ice|sled|ski|flake|cold|pinecone)\b/.test(lower)) {
    atmosphereCues.push("delicate drifting snowflakes and crisp winter sunlight glinting across painted snow");
    foleyCues.push("soft crunching snow and quiet winter air");
  }
  if (/\b(lantern|candle|fire|hearth|glow|warm|lamp|firefl|sun|golden|amber)\b/.test(lower)) {
    atmosphereCues.push("warm flickering golden light bouncing softly across nearby faces and paper grain");
    foleyCues.push("cozy quiet room warmth");
  }
  if (/\b(wind|breeze|tree|leaf|leaves|forest|willow|meadow|garden|flower|cloud|sky|bird)\b/.test(lower)) {
    atmosphereCues.push("gentle breeze rustling painted leaves, grass, and clothing fabric");
    foleyCues.push("soft breeze through leaves");
  }
  if (/\b(night|moon|star|twilight|bed|blanket|sleep|dream|owl|evening)\b/.test(lower)) {
    atmosphereCues.push("serene twilight shimmer, soft moonbeams, and unhurried bedtime stillness");
    foleyCues.push("peaceful evening stillness");
  }

  const atmosphere = atmosphereCues.length
    ? `Atmosphere & physics: ${atmosphereCues.slice(0, 2).join("; ")}.`
    : "Atmosphere & physics: soft natural daylight, subtle dust motes, and gentle swaying of clothing and foliage.";
  if (!MOVIE_GENERATE_AUDIO) {
    return [cameraMove, atmosphere, "Silent visual animation only—strictly NO spoken dialogue or voices."].join(" ");
  }
  const soundscape = foleyCues.length
    ? `Soundscape: very soft ambient ${foleyCues.slice(0, 2).join(" and ")} only—strictly NO spoken dialogue, NO voices, NO singing, and NO loud music.`
    : "Soundscape: quiet, gentle natural ambience only—strictly NO spoken dialogue, NO voices, NO singing, and NO loud music.";

  return [cameraMove, atmosphere, soundscape].join(" ");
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
  const direction = buildSceneDirection(spread, spreadIndex, spreads.length);
  const fidelityRules =
    "Preserve authentic hand-painted cold-press watercolor paper grain, rich storybook lighting, and rock-solid character faces, hands, clothing, and proportions. Theatrical hand-painted picture-book cinema with calm, low-stimulation pacing for young children: natural secondary motion with zero morphing, flickering, warping, rubbery limbs, or sudden cuts. Strictly wholesome and child-safe. No text, letters, captions, logos, watermarks, or scary imagery.";
  if (nextSpread) {
    return [
      "Theatrical 2D hand-painted cold-press watercolor animated short-film scene transition.",
      `Story: ${cleanText(title, 120)}.`,
      `Transition smoothly over ${MOVIE_CLIP_DURATION_SECONDS} seconds from Scene ${spreadIndex + 1} (${cleanText(spread.chapterTitle, 100)}) into Scene ${spreadIndex + 2} (${cleanText(nextSpread.chapterTitle, 100)}) without looping or sudden cuts.`,
      guide ? `Keep character appearance and palette consistent: ${guide}.` : "",
      `Opening scene moment: ${passage}`,
      `Flowing naturally into the next scene: ${nextPassage}`,
      notes ? `Parent direction for this revision: ${notes}.` : "",
      direction,
      "Fluid continuous camera choreography, expressive natural character acting, warm painterly watercolor continuity, landing seamlessly on the exact composition of the next scene.",
      fidelityRules,
    ]
      .filter(Boolean)
      .join(" ");
  }
  return [
    "Theatrical 2D hand-painted cold-press watercolor animated short film.",
    `Story: ${cleanText(title, 120)}. Scene: ${cleanText(spread.chapterTitle, 100)}.`,
    guide ? `Keep character appearance and palette consistent: ${guide}.` : "",
    `One-shot natural ${MOVIE_CLIP_DURATION_SECONDS}-second storybook motion matching this moment (no looping): ${passage}`,
    notes ? `Parent direction for this revision: ${notes}.` : "",
    direction,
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

export function issueMovieJobToken({ userId, jobId, pollingUrl, bucket, issuedAt = Math.floor(Date.now() / 1000) }) {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, j: jobId, p: pollingUrl, b: bucket, iat: issuedAt }),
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
    if (parsed.b !== undefined && !MOVIE_RESERVATION_BUCKETS.has(parsed.b)) return null;
    return { userId: parsed.u, jobId: parsed.j, pollingUrl: parsed.p, issuedAt: parsed.iat, bucket: parsed.b ?? null };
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
      generate_audio: MOVIE_GENERATE_AUDIO,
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
