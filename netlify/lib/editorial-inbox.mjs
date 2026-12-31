import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getStore } from "@netlify/blobs";
import { sanitizeLearnFields, sanitizeQualityReview } from "./learn-schema.mjs";

const EDITORIAL_STORE = "storybox-editorial-inbox";
const INDEX_KEY = "items-index";
const MAX_INBOX_ITEMS = 120;
const MAX_THUMBNAIL_DATA_URL_LEN = 450000;
export const EDITORIAL_MEDIA_CHUNK_SIZE = 4 * 1024 * 1024;
export const MAX_RANGE_BYTES = EDITORIAL_MEDIA_CHUNK_SIZE;
const DEFAULT_GIT_TIMESTAMP = "2026-01-01T00:00:00.000Z";
const THUMBNAIL_MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const DEFAULT_GIT_INBOX_CANDIDATES = [
  fileURLToPath(new URL("../../data/editorial-inbox", import.meta.url)),
  path.resolve(process.cwd(), "data/editorial-inbox"),
];
let cachedDefaultGitItems = null;
const ALLOWED_ART_LICENSES = new Set([
  "original-storybox",
  "licensed",
  "public-domain",
]);

export const EDITORIAL_STATUSES = ["inbox", "approved", "revisions", "published", "archived"];
export const ALLOWED_EDITORIAL_STATUSES = new Set(EDITORIAL_STATUSES);
export const ALLOWED_EDITORIAL_AGE_BANDS = new Set([
  "0-12m",
  "1-2",
  "2-3",
  "4-5",
  "6-7",
  "8-10",
  "11-13",
  "14-18",
  "adult",
  "all-ages",
]);
export const ALLOWED_EDITORIAL_CONTENT_TYPES = new Set([
  "story-film",
  "science-film",
  "language-play",
  "math-adventure",
  "nature-film",
  "song",
  "parent-guide",
  "lesson",
  "other",
]);

function cleanSingleLine(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanMultiLine(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, "")
    .trim()
    .slice(0, maxLength);
}

export function sanitizeEditorialId(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return /^[a-zA-Z0-9_-]{1,80}$/.test(trimmed) ? trimmed : "";
}

export function sanitizeHttpsUrl(value, maxLength = 600) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return "";
    if (parsed.username || parsed.password) return "";
    return parsed.toString().slice(0, maxLength);
  } catch {
    return "";
  }
}

export function sanitizeThumbnailDataUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_THUMBNAIL_DATA_URL_LEN) return "";
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) return "";
  return trimmed;
}

export function sanitizeArtProvenance(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const model = cleanSingleLine(value.model, 160);
  const prompt = cleanMultiLine(value.prompt, 2000);
  const sourceRecord = cleanSingleLine(value.sourceRecord, 600);
  const contentHash = cleanSingleLine(value.contentHash, 64).toLowerCase();
  const license = cleanSingleLine(value.license, 40).toLowerCase();
  const generationSettings = cleanMultiLine(value.generationSettings, 1200);
  const rightsRecord = cleanSingleLine(value.rightsRecord, 600);
  if (
    !model ||
    !prompt ||
    !sourceRecord ||
    !ALLOWED_ART_LICENSES.has(license) ||
    !generationSettings ||
    !rightsRecord ||
    !/^[a-f0-9]{64}$/.test(contentHash) ||
    value.containsChildPhoto !== false ||
    value.livingArtistImitation !== false ||
    value.thirdPartyFranchise !== false
  ) {
    return null;
  }
  return {
    model,
    prompt,
    sourceRecord,
    generatedAt: cleanSingleLine(value.generatedAt, 40),
    contentHash,
    license,
    generationSettings,
    rightsRecord,
    containsChildPhoto: false,
    livingArtistImitation: false,
    thirdPartyFranchise: false,
  };
}

function sanitizeSha256(value) {
  const hash = cleanSingleLine(value, 64).toLowerCase();
  return /^[a-f0-9]{64}$/.test(hash) ? hash : "";
}

export function sanitizeMediaIntegrity(value, existing = null) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return existing || null;
  }
  const sanitized = {
    videoSha256:
      value.videoSha256 !== undefined
        ? sanitizeSha256(value.videoSha256)
        : existing?.videoSha256 || "",
    captionsSha256:
      value.captionsSha256 !== undefined
        ? sanitizeSha256(value.captionsSha256)
        : existing?.captionsSha256 || "",
    deliverableSha256:
      value.deliverableSha256 !== undefined
        ? sanitizeSha256(value.deliverableSha256)
        : existing?.deliverableSha256 || "",
  };
  return Object.values(sanitized).some(Boolean) ? sanitized : existing || null;
}

function urlBindsHash(url, hash) {
  if (!url || !hash) return false;
  return String(url).toLowerCase().includes(hash.slice(0, 16));
}

export function verifyDirectorBearerToken(req, configuredToken = process.env.STORYBOX_DIRECTOR_INBOX_TOKEN) {
  const secret = typeof configuredToken === "string" ? configuredToken.trim() : "";
  if (secret.length < 16) return false;
  const authHeader = req?.headers?.get?.("authorization") || req?.headers?.authorization || "";
  if (typeof authHeader !== "string" || !authHeader.startsWith("Bearer ")) return false;
  const presented = authHeader.slice(7).trim();
  if (!presented) return false;
  const a = createHash("sha256").update(secret).digest();
  const b = createHash("sha256").update(presented).digest();
  return timingSafeEqual(a, b);
}

export function computeEditorialCounts(items = []) {
  const counts = {
    all: 0,
    inbox: 0,
    approved: 0,
    revisions: 0,
    published: 0,
    archived: 0,
  };
  for (const item of items) {
    const status = ALLOWED_EDITORIAL_STATUSES.has(item?.status) ? item.status : "inbox";
    counts.all += 1;
    counts[status] += 1;
  }
  return counts;
}

export function sanitizeEditorialSubmission(input, existing = null) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A JSON episode payload is required.");
  }
  const title = cleanSingleLine(input.title, 160);
  if (!title) {
    throw new Error("Episode title is required.");
  }
  const requestedId = sanitizeEditorialId(input.id);
  if (input.id !== undefined && input.id !== null && String(input.id).trim() && !requestedId) {
    throw new Error("Episode id must use letters, numbers, hyphens, or underscores only.");
  }
  const requestedSubmissionId = sanitizeEditorialId(input.submissionId);
  if (
    input.submissionId !== undefined &&
    input.submissionId !== null &&
    String(input.submissionId).trim() &&
    !requestedSubmissionId
  ) {
    throw new Error("Submission id must use letters, numbers, hyphens, or underscores only.");
  }
  const submissionId =
    requestedSubmissionId || `submission-${randomUUID().replaceAll("-", "").slice(0, 20)}`;

  for (const [field, label] of [
    ["videoUrl", "Video URL"],
    ["deliverableUrl", "Deliverable URL"],
    ["captionsUrl", "Captions URL"],
    ["sessionUrl", "Director run URL"],
  ]) {
    const raw = input[field];
    if (raw !== undefined && raw !== null && String(raw).trim() !== "" && !sanitizeHttpsUrl(String(raw))) {
      throw new Error(`${label} must be a valid https:// URL.`);
    }
  }

  if (
    input.thumbnailDataUrl !== undefined &&
    input.thumbnailDataUrl !== null &&
    String(input.thumbnailDataUrl).trim() !== "" &&
    !sanitizeThumbnailDataUrl(String(input.thumbnailDataUrl))
  ) {
    throw new Error("Thumbnail must be a PNG, JPEG, or WebP base64 data URL under 450KB.");
  }

  const now = new Date().toISOString();
  const rawAge = cleanSingleLine(
    input.ageBand !== undefined ? input.ageBand : existing?.ageBand || "",
    20
  ).toLowerCase();
  if (!ALLOWED_EDITORIAL_AGE_BANDS.has(rawAge)) {
    throw new Error("A valid age band is required for every editorial delivery.");
  }
  const ageBand = rawAge;
  const rawContentType = cleanSingleLine(
    input.contentType || existing?.contentType || "story-film",
    40
  ).toLowerCase();
  const contentType = ALLOWED_EDITORIAL_CONTENT_TYPES.has(rawContentType)
    ? rawContentType
    : "other";
  const rawQualityScore =
    input.qualityScore === null || input.qualityScore === ""
      ? null
      : input.qualityScore !== undefined
        ? Number(input.qualityScore)
        : existing?.qualityScore ?? null;
  const qualityScore =
    Number.isInteger(rawQualityScore) && rawQualityScore >= 0 && rawQualityScore <= 100
      ? rawQualityScore
      : null;
  const qualityRubric = cleanMultiLine(
    input.qualityRubric ?? existing?.qualityRubric ?? "",
    1200
  );
  const thumbnailDataUrl =
    input.thumbnailDataUrl !== undefined
      ? sanitizeThumbnailDataUrl(String(input.thumbnailDataUrl || ""))
      : existing?.thumbnailDataUrl || "";
  const artProvenance =
    input.artProvenance !== undefined
      ? sanitizeArtProvenance(input.artProvenance)
      : existing?.artProvenance || null;
  const sceneProvenance =
    input.sceneProvenance !== undefined
      ? sanitizeArtProvenance(input.sceneProvenance)
      : existing?.sceneProvenance || null;
  const deliverableArtProvenance =
    input.deliverableArtProvenance !== undefined
      ? sanitizeArtProvenance(input.deliverableArtProvenance)
      : existing?.deliverableArtProvenance || null;
  if (thumbnailDataUrl && !artProvenance) {
    throw new Error(
      "Thumbnail art requires provenance with model, prompt, and sourceRecord."
    );
  }
  if (
    thumbnailDataUrl &&
    artProvenance &&
    createHash("sha256").update(thumbnailDataUrl).digest("hex") !== artProvenance.contentHash
  ) {
    throw new Error("Thumbnail provenance hash does not match the submitted image.");
  }

  const item = {
    id: requestedId || existing?.id || `ed-${randomUUID().slice(0, 12)}`,
    submissionId,
    title,
    seriesTitle: cleanSingleLine(input.seriesTitle ?? existing?.seriesTitle ?? "Storybox Originals", 100) || "Storybox Originals",
    episodeCode: cleanSingleLine(input.episodeCode ?? existing?.episodeCode ?? "", 40),
    hook: cleanSingleLine(input.hook ?? existing?.hook ?? "", 280),
    synopsis: cleanMultiLine(input.synopsis ?? existing?.synopsis ?? "", 2400),
    contentType,
    ageBand,
    learningGoal: cleanSingleLine(input.learningGoal ?? existing?.learningGoal ?? "", 240),
    ...sanitizeLearnFields(input, existing),
    qualityScore: qualityRubric ? qualityScore : null,
    qualityRubric,
    runtimeLabel: cleanSingleLine(input.runtimeLabel ?? existing?.runtimeLabel ?? "", 32),
    estimatedCostUsd: cleanSingleLine(input.estimatedCostUsd ?? existing?.estimatedCostUsd ?? "", 32),
    directorNote: cleanMultiLine(input.directorNote ?? existing?.directorNote ?? "", 1200),
    thumbnailDataUrl,
    artProvenance,
    sceneProvenance,
    deliverableArtProvenance,
    mediaIntegrity: sanitizeMediaIntegrity(input.mediaIntegrity, existing?.mediaIntegrity),
    videoUrl:
      input.videoUrl !== undefined
        ? sanitizeHttpsUrl(String(input.videoUrl || ""))
        : existing?.videoUrl || "",
    deliverableUrl:
      input.deliverableUrl !== undefined
        ? sanitizeHttpsUrl(String(input.deliverableUrl || ""))
        : existing?.deliverableUrl || "",
    captionsUrl:
      input.captionsUrl !== undefined
        ? sanitizeHttpsUrl(String(input.captionsUrl || ""))
        : existing?.captionsUrl || "",
    sessionUrl:
      input.sessionUrl !== undefined
        ? sanitizeHttpsUrl(String(input.sessionUrl || ""))
        : existing?.sessionUrl || "",
    youtubeTitle: cleanSingleLine(input.youtubeTitle ?? existing?.youtubeTitle ?? "", 120),
    youtubeDescription: cleanMultiLine(input.youtubeDescription ?? existing?.youtubeDescription ?? "", 2000),
    chaptersText: cleanMultiLine(input.chaptersText ?? existing?.chaptersText ?? "", 1200),
    source: cleanSingleLine(input.source ?? existing?.source ?? "Storybox Director", 80) || "Storybox Director",
    status: "inbox",
    rating: null,
    editorNote: "",
    createdAt: existing?.createdAt || now,
    updatedAt: now,
    reviewedAt: null,
  };
  const previousVideoHash = existing?.mediaIntegrity?.videoSha256 || "";
  const nextVideoHash = item.mediaIntegrity?.videoSha256 || "";
  const videoChanged =
    Boolean(existing) &&
    (previousVideoHash && nextVideoHash
      ? previousVideoHash !== nextVideoHash
      : item.videoUrl !== (existing.videoUrl || ""));
  if (videoChanged && input.sceneProvenance === undefined) {
    item.sceneProvenance = null;
  }
  const {
    createdAt: _createdAt,
    updatedAt: _updatedAt,
    status: _status,
    rating: _rating,
    editorNote: _editorNote,
    reviewedAt: _reviewedAt,
    revisionId: _revisionId,
    topic: _topic,
    transcript: _transcript,
    parentGuide: _parentGuide,
    offlineCompanion: _offlineCompanion,
    standardsAlignments: _standardsAlignments,
    sourceNotes: _sourceNotes,
    ...baseRevisionSource
  } = item;
  const revisionSource = {
    ...baseRevisionSource,
    ...(_topic ? { topic: _topic } : {}),
    ...(_transcript ? { transcript: _transcript } : {}),
    ...(_parentGuide ? { parentGuide: _parentGuide } : {}),
    ...(_offlineCompanion ? { offlineCompanion: _offlineCompanion } : {}),
    ...(Array.isArray(_standardsAlignments) && _standardsAlignments.length
      ? { standardsAlignments: _standardsAlignments }
      : {}),
    ...(Array.isArray(_sourceNotes) && _sourceNotes.length
      ? { sourceNotes: _sourceNotes }
      : {}),
  };
  const contentDigest = createHash("sha256")
    .update(JSON.stringify(revisionSource))
    .digest("hex");
  return {
    ...item,
    contentDigest,
    revisionId:
      existing?.submissionId === submissionId &&
      existing?.contentDigest === contentDigest &&
      existing?.revisionId
        ? existing.revisionId
        : randomUUID().replaceAll("-", "").slice(0, 20),
  };
}

export function sanitizeEditorialPatch(input, existing) {
  if (!existing || typeof existing !== "object") {
    throw new Error("Editorial inbox item not found.");
  }
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("A JSON update payload is required.");
  }
  let status = existing.status;
  if (input.status !== undefined) {
    const candidate = cleanSingleLine(String(input.status), 24).toLowerCase();
    if (!ALLOWED_EDITORIAL_STATUSES.has(candidate)) {
      throw new Error("Invalid editorial status.");
    }
    status = candidate;
  }

  let rating = existing.rating ?? null;
  if (input.rating !== undefined) {
    if (input.rating === null || input.rating === "") {
      rating = null;
    } else {
      const parsed = Number(input.rating);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
        throw new Error("Rating must be an integer between 1 and 5.");
      }
      rating = parsed;
    }
  }

  const editorNote =
    input.editorNote !== undefined
      ? cleanMultiLine(String(input.editorNote || ""), 1200)
      : existing.editorNote || "";
  const rawClearances =
    input.trustClearances && typeof input.trustClearances === "object"
      ? input.trustClearances
      : existing.trustClearances || {};
  const trustClearances = {
    moderation: rawClearances.moderation === true,
    rights: rawClearances.rights === true,
    provider: rawClearances.provider === true,
  };
  const qualityReview =
    input.qualityReview === null
      ? null
      : input.qualityReview !== undefined
        ? sanitizeQualityReview(input.qualityReview)
        : existing.qualityReview
          ? sanitizeQualityReview(existing.qualityReview)
          : null;
  let editorialOverrides = existing.editorialOverrides || null;
  if (input.editorialOverrides === null) {
    editorialOverrides = null;
  } else if (
    input.editorialOverrides &&
    typeof input.editorialOverrides === "object" &&
    !Array.isArray(input.editorialOverrides)
  ) {
    const prevOverrides =
      existing.editorialOverrides && typeof existing.editorialOverrides === "object"
        ? existing.editorialOverrides
        : {};
    const learnOverrides = sanitizeLearnFields(
      input.editorialOverrides,
      prevOverrides
    );
    const nextOverrides = {};
    for (const key of [
      "topic",
      "transcript",
      "parentGuide",
      "offlineCompanion",
      "standardsAlignments",
      "sourceNotes",
    ]) {
      if (
        Object.prototype.hasOwnProperty.call(input.editorialOverrides, key) ||
        Object.prototype.hasOwnProperty.call(prevOverrides, key)
      ) {
        nextOverrides[key] = learnOverrides[key];
      }
    }
    if (
      Object.prototype.hasOwnProperty.call(input.editorialOverrides, "learningGoal") ||
      Object.prototype.hasOwnProperty.call(prevOverrides, "learningGoal")
    ) {
      nextOverrides.learningGoal =
        input.editorialOverrides.learningGoal !== undefined
          ? cleanSingleLine(String(input.editorialOverrides.learningGoal || ""), 240)
          : cleanSingleLine(String(prevOverrides.learningGoal || ""), 240);
    }
    editorialOverrides = Object.keys(nextOverrides).length ? nextOverrides : null;
  }
  const overridesChanged =
    input.editorialOverrides !== undefined &&
    JSON.stringify(editorialOverrides || null) !==
      JSON.stringify(existing.editorialOverrides || null);
  const reconfirmedPublish =
    input.status === "published" &&
    input.trustClearances &&
    typeof input.trustClearances === "object" &&
    input.qualityReview !== undefined;
  if (overridesChanged && status === "published" && !reconfirmedPublish) {
    status = "inbox";
  }

  const now = new Date().toISOString();
  return {
    ...existing,
    status,
    rating,
    editorNote,
    trustClearances,
    qualityReview,
    editorialOverrides,
    updatedAt: now,
    reviewedAt: now,
  };
}

export function validateEditorialApproval(item, status, trustClearances = {}) {
  if (status !== "approved" && status !== "published") return;
  if (
    trustClearances.moderation !== true ||
    trustClearances.rights !== true ||
    trustClearances.provider !== true
  ) {
    throw new Error(
      "Moderation, rights, and provider clearances are required before approval."
    );
  }
  if (
    !String(item?.learningGoal || "").trim() ||
    !String(item?.qualityRubric || "").trim()
  ) {
    throw new Error(
      "A stated learning goal and quality rubric are required before approval."
    );
  }
  const videoTypes = new Set(["story-film", "science-film", "nature-film"]);
  const requiresVideoChecks =
    videoTypes.has(item?.contentType) || Boolean(item?.videoUrl);
  if (requiresVideoChecks) {
    if (!item.videoUrl) {
      throw new Error("A reviewable video is required before approving this film.");
    }
    if (!item.captionsUrl) {
      throw new Error("Captions are required before approving this film.");
    }
    const mediaId = encodeURIComponent(item.id || "");
    const hostedVideoBound =
      Boolean(mediaId && item.mediaIntegrity?.videoSha256) &&
      item.videoUrl === `/api/editorial-inbox?video=${mediaId}`;
    const hostedCaptionsBound =
      Boolean(mediaId && item.mediaIntegrity?.captionsSha256) &&
      item.captionsUrl === `/api/editorial-inbox?captions=${mediaId}`;
    if (
      (!hostedVideoBound && !urlBindsHash(item.videoUrl, item.mediaIntegrity?.videoSha256)) ||
      (!hostedCaptionsBound && !urlBindsHash(item.captionsUrl, item.mediaIntegrity?.captionsSha256))
    ) {
      throw new Error(
        "Content-addressed video and caption hashes are required before approval."
      );
    }
    if (!item.sceneProvenance) {
      throw new Error("Scene art provenance is required before approving this film.");
    }
    if (
      !sanitizeHttpsUrl(item.sceneProvenance.sourceRecord) ||
      !urlBindsHash(
        item.sceneProvenance.sourceRecord,
        item.sceneProvenance.contentHash
      )
    ) {
      throw new Error(
        "Scene provenance must use a content-addressed source manifest before approval."
      );
    }
  } else if (!item?.deliverableUrl) {
    throw new Error("A reviewable deliverable is required before approval.");
  }
  if (item?.deliverableUrl) {
    if (
      !urlBindsHash(
        item.deliverableUrl,
        item.mediaIntegrity?.deliverableSha256
      )
    ) {
      throw new Error(
        "A content-addressed deliverable hash is required before approval."
      );
    }
    if (
      !item.deliverableArtProvenance ||
      item.deliverableArtProvenance.contentHash !==
        item.mediaIntegrity?.deliverableSha256
    ) {
      throw new Error(
        "Visual provenance bound to the finished deliverable is required before approval."
      );
    }
  }
}

function getEditorialStore(overrideStore) {
  return overrideStore || getStore(EDITORIAL_STORE);
}

function videoChunkKey(id, index) {
  return `media/${id}/video/chunk-${index}`;
}

function videoManifestKey(id) {
  return `media/${id}/video/manifest.json`;
}

function captionsKey(id) {
  return `media/${id}/captions.srt`;
}

export async function putEditorialVideoChunk(id, index, bytes, { store } = {}) {
  await getEditorialStore(store).set(videoChunkKey(id, index), bytes);
}

export function validateEditorialVideoManifest(value) {
  return Boolean(
    Number.isSafeInteger(value?.totalBytes) &&
      value.totalBytes > 0 &&
      value.chunkSize === EDITORIAL_MEDIA_CHUNK_SIZE &&
      value.chunkCount === Math.ceil(value.totalBytes / value.chunkSize) &&
      value.contentType === "video/mp4" &&
      typeof value.sha256 === "string" &&
      /^[a-f0-9]{64}$/i.test(value.sha256) &&
      typeof value.filename === "string" &&
      value.filename.length <= 255 &&
      /^[^/\\\u0000-\u001f\u007f]+\.mp4$/i.test(value.filename)
  );
}

export async function putEditorialVideoManifest(id, value, { store } = {}) {
  const { totalBytes, chunkSize, chunkCount, contentType, sha256, filename } = value;
  await getEditorialStore(store).setJSON(videoManifestKey(id), {
    totalBytes, chunkSize, chunkCount, contentType, sha256: sha256.toLowerCase(), filename,
  });
}

export async function getEditorialVideoManifest(id, { store } = {}) {
  const value = await getEditorialStore(store).get(videoManifestKey(id), {
    type: "json", consistency: "strong",
  });
  return validateEditorialVideoManifest(value) ? value : null;
}

export async function getEditorialVideoBytes(id, manifest, start, end, { store } = {}) {
  const { chunkSize, totalBytes } = manifest;
  const first = Math.floor(start / chunkSize);
  const last = Math.floor(end / chunkSize);
  const mediaStore = getEditorialStore(store);
  const chunks = await Promise.all(
    Array.from({ length: last - first + 1 }, (_, offset) =>
      mediaStore.get(videoChunkKey(id, first + offset), {
        type: "arrayBuffer", consistency: "strong",
      })
    )
  );
  const output = new Uint8Array(end - start + 1);
  for (const [offset, chunk] of chunks.entries()) {
    const chunkStart = (first + offset) * chunkSize;
    const expectedLength = Math.min(chunkSize, totalBytes - chunkStart);
    if (chunk?.byteLength !== expectedLength) return null;
    const sliceStart = Math.max(start - chunkStart, 0);
    const sliceEnd = Math.min(end - chunkStart + 1, expectedLength);
    output.set(new Uint8Array(chunk, sliceStart, sliceEnd - sliceStart), Math.max(chunkStart - start, 0));
  }
  return output;
}

export async function putEditorialCaptions(id, bytes, { store, expectedSha256 } = {}) {
  const sha256 = createHash("sha256").update(new Uint8Array(bytes)).digest("hex");
  if (expectedSha256 && sha256 !== expectedSha256) return false;
  await getEditorialStore(store).set(captionsKey(id), bytes, { metadata: { sha256 } });
  return true;
}

export async function getEditorialCaptions(id, { store } = {}) {
  return getEditorialStore(store).get(captionsKey(id), {
    type: "arrayBuffer", consistency: "strong",
  });
}

async function getEditorialCaptionsMetadata(id, store) {
  if (typeof store?.getMetadata !== "function") return null;
  return store.getMetadata(captionsKey(id), { consistency: "strong" });
}

async function resolveHostedEditorialMedia(item, store) {
  const [video, captions] = await Promise.all([
    getEditorialVideoManifest(item.id, { store }).catch(() => null),
    getEditorialCaptionsMetadata(item.id, store).catch(() => null),
  ]);
  const id = encodeURIComponent(item.id);
  const matchesExpectedHash = (actual, expected) => !expected || actual === expected;
  return {
    ...item,
    videoUrl: video && matchesExpectedHash(video.sha256, item.mediaIntegrity?.videoSha256)
      ? `/api/editorial-inbox?video=${id}`
      : item.videoUrl,
    captionsUrl: captions && matchesExpectedHash(captions.metadata?.sha256, item.mediaIntegrity?.captionsSha256)
      ? `/api/editorial-inbox?captions=${id}`
      : item.captionsUrl,
  };
}

function isValidIsoTimestamp(value) {
  if (typeof value !== "string" || !value.trim()) return false;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

function resolveDefaultGitInboxDir() {
  for (const candidate of DEFAULT_GIT_INBOX_CANDIDATES) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        return candidate;
      }
    } catch {}
  }
  return "";
}

function readGitThumbnailDataUrl(gitInboxDir, relativePath) {
  if (!gitInboxDir || typeof relativePath !== "string") return "";
  const trimmed = relativePath.trim();
  if (!trimmed || path.isAbsolute(trimmed)) {
    throw new Error("Thumbnail file path must be relative to the editorial inbox directory.");
  }
  const rootReal = fs.realpathSync(gitInboxDir);
  const candidate = path.resolve(rootReal, trimmed);
  if (!candidate.startsWith(rootReal + path.sep)) {
    throw new Error("Thumbnail file path must stay inside the editorial inbox directory.");
  }
  const resolved = fs.realpathSync(candidate);
  if (!resolved.startsWith(rootReal + path.sep)) {
    throw new Error("Thumbnail file symlink escapes the editorial inbox directory.");
  }
  const ext = path.extname(resolved).toLowerCase();
  const mime = THUMBNAIL_MIME_BY_EXT[ext];
  if (!mime) {
    throw new Error("Thumbnail file must be a .png, .jpg, .jpeg, or .webp image.");
  }
  const bytes = fs.readFileSync(resolved);
  const dataUrl = `data:${mime};base64,${bytes.toString("base64")}`;
  if (!sanitizeThumbnailDataUrl(dataUrl)) {
    throw new Error("Thumbnail must be a PNG, JPEG, or WebP base64 data URL under 450KB.");
  }
  return dataUrl;
}

export function sanitizeGitEditorialItem(rawInput, { gitInboxDir = "", fallbackId = "" } = {}) {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    throw new Error("Git editorial item must be a JSON object.");
  }
  const id = sanitizeEditorialId(rawInput.id || fallbackId);
  if (!id) {
    throw new Error("Git editorial item requires a valid id.");
  }
  const submissionId =
    sanitizeEditorialId(rawInput.submissionId || `git-${id}`) || `git-${id}`;
  let thumbnailDataUrl = rawInput.thumbnailDataUrl;
  if (
    (!thumbnailDataUrl || !String(thumbnailDataUrl).trim()) &&
    typeof rawInput.thumbnailFile === "string" &&
    rawInput.thumbnailFile.trim()
  ) {
    thumbnailDataUrl = readGitThumbnailDataUrl(gitInboxDir, rawInput.thumbnailFile);
  }
  const sanitized = sanitizeEditorialSubmission(
    {
      ...rawInput,
      id,
      submissionId,
      ...(thumbnailDataUrl !== undefined ? { thumbnailDataUrl } : {}),
    },
    null
  );
  const createdAt = isValidIsoTimestamp(rawInput.createdAt)
    ? new Date(rawInput.createdAt).toISOString()
    : DEFAULT_GIT_TIMESTAMP;
  const updatedAt = isValidIsoTimestamp(rawInput.updatedAt)
    ? new Date(rawInput.updatedAt).toISOString()
    : createdAt;
  return {
    ...sanitized,
    status: "inbox",
    rating: null,
    editorNote: "",
    reviewedAt: null,
    createdAt,
    updatedAt,
    revisionId: `git-${sanitized.contentDigest.slice(0, 16)}`,
    gitBacked: true,
  };
}

export function clearGitEditorialInboxCache() {
  cachedDefaultGitItems = null;
}

export function loadGitEditorialInboxItems({
  gitInboxDir,
  gitItems,
  strict = false,
  useCache = true,
} = {}) {
  if (Array.isArray(gitItems)) {
    const map = new Map();
    for (const raw of gitItems) {
      try {
        const item = sanitizeGitEditorialItem(raw, {
          gitInboxDir: typeof gitInboxDir === "string" ? gitInboxDir : "",
        });
        map.set(item.id, item);
      } catch (err) {
        if (strict) throw err;
        console.warn("Skipping invalid git editorial item:", err?.message || err);
      }
    }
    return map;
  }
  if (gitInboxDir === null || gitInboxDir === false) {
    return new Map();
  }
  const isDefaultDir = gitInboxDir === undefined;
  if (isDefaultDir && useCache && !strict && cachedDefaultGitItems) {
    return cachedDefaultGitItems;
  }
  const dir = isDefaultDir ? resolveDefaultGitInboxDir() : String(gitInboxDir);
  const map = new Map();
  if (!dir || !fs.existsSync(dir)) {
    if (isDefaultDir && useCache && !strict) cachedDefaultGitItems = map;
    return map;
  }
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (strict) throw err;
    console.warn("Unable to read git editorial inbox directory:", err?.message || err);
    return map;
  }
  const jsonFiles = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith(".") && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();
  for (const filename of jsonFiles) {
    const filePath = path.join(dir, filename);
    const fallbackId = filename.replace(/\.json$/i, "");
    try {
      const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const item = sanitizeGitEditorialItem(raw, { gitInboxDir: dir, fallbackId });
      map.set(item.id, item);
    } catch (err) {
      if (strict) {
        throw new Error(`Invalid git editorial inbox file ${filename}: ${err?.message || err}`);
      }
      console.warn(`Skipping invalid git editorial inbox file ${filename}:`, err?.message || err);
    }
  }
  if (isDefaultDir && useCache && !strict) {
    cachedDefaultGitItems = map;
  }
  return map;
}

async function selectActiveEditorialItem(store, safeId, blobItem, gitItem, strong = false) {
  if (blobItem && gitItem) {
    const gitTs = String(gitItem.updatedAt || gitItem.createdAt || "");
    const blobTs = String(blobItem.updatedAt || blobItem.createdAt || "");
    if (gitTs > blobTs) return gitItem;
    if (await isDeletedRevision(store, safeId, blobItem.revisionId, strong)) {
      return gitItem;
    }
    return blobItem;
  }
  return blobItem || gitItem || null;
}

function readEditorialJson(store, key, strong) {
  if (strong) return store.get(key, { type: "json", consistency: "strong" });
  return store.get(key, { type: "json" }).catch(() => null);
}

async function resolveEditorialItem(store, safeId, { gitInboxDir, gitItems, strong = false } = {}) {
  const blobItem = await readEditorialJson(store, `item/${safeId}`, strong);
  const gitMap = loadGitEditorialInboxItems({ gitInboxDir, gitItems });
  return selectActiveEditorialItem(store, safeId, blobItem, gitMap.get(safeId) || null, strong);
}

async function isDeletedRevision(store, id, revisionId, strong = false) {
  if (!id || !revisionId) return false;
  const marker = await readEditorialJson(store, `deletion/${id}/${revisionId}`, strong);
  return Boolean(marker);
}

export async function checkEditorialMediaUpload(
  id,
  media,
  { store: overrideStore, gitInboxDir, gitItems } = {}
) {
  const store = getEditorialStore(overrideStore);
  const item = await resolveEditorialItem(store, id, { gitInboxDir, gitItems, strong: true });
  if (!item || await isDeletedRevision(store, id, item.revisionId, true)) {
    return { status: 404, error: "Editorial inbox item not found." };
  }
  const review = await readEditorialJson(store, `review/${id}/${item.revisionId}`, true);
  if (review?.revisionId === item.revisionId && review.status === "approved") {
    return { status: 409, error: "Media cannot be changed after editorial approval." };
  }
  const captions = media === "captions";
  const expectedSha256 = captions ? item.mediaIntegrity?.captionsSha256 : item.mediaIntegrity?.videoSha256;
  if (expectedSha256) {
    const finalizedSha256 = captions
      ? (await getEditorialCaptionsMetadata(id, store))?.metadata?.sha256
      : (await getEditorialVideoManifest(id, { store }))?.sha256;
    if (finalizedSha256 === expectedSha256) {
      return { status: 409, error: "Editorial media matching this revision is already finalized." };
    }
  }
  return { expectedSha256 };
}

async function readIndex(store) {
  const raw = await store.get(INDEX_KEY, { type: "json" }).catch(() => null);
  return Array.isArray(raw) ? raw.filter((id) => typeof id === "string" && sanitizeEditorialId(id)) : [];
}

async function listItemIds(store) {
  if (typeof store.list === "function") {
    const result = await store.list({ prefix: "item/" });
    const blobs = Array.isArray(result?.blobs) ? result.blobs : [];
    return blobs
      .map((blob) => String(blob?.key || "").replace(/^item\//, ""))
      .filter((id) => sanitizeEditorialId(id));
  }
  return readIndex(store);
}

async function writeIndex(store, ids) {
  const unique = [];
  const seen = new Set();
  for (const id of ids) {
    const safe = sanitizeEditorialId(id);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      unique.push(safe);
    }
  }
  await store.setJSON(INDEX_KEY, unique);
  return unique;
}

function mergeEditorialReview(item, review) {
  const reviewMatchesRevision =
    review &&
    typeof review === "object" &&
    review.revisionId === item.revisionId;
  const safeReview =
    reviewMatchesRevision
      ? {
          status: ALLOWED_EDITORIAL_STATUSES.has(review.status) ? review.status : "inbox",
          rating:
            Number.isInteger(review.rating) && review.rating >= 1 && review.rating <= 5
              ? review.rating
              : null,
          editorNote: cleanMultiLine(review.editorNote || "", 1200),
          reviewedAt: typeof review.reviewedAt === "string" ? review.reviewedAt : null,
          trustClearances: {
            moderation: review.trustClearances?.moderation === true,
            rights: review.trustClearances?.rights === true,
            provider: review.trustClearances?.provider === true,
          },
          qualityReview: review.qualityReview
            ? sanitizeQualityReview(review.qualityReview)
            : null,
          editorialOverrides:
            review.editorialOverrides && typeof review.editorialOverrides === "object"
              ? review.editorialOverrides
              : null,
        }
      : {
          status: "inbox",
          rating: null,
          editorNote: "",
          reviewedAt: null,
          trustClearances: { moderation: false, rights: false, provider: false },
          qualityReview: null,
          editorialOverrides: null,
        };
  const hasThumbnail = Boolean(item.thumbnailDataUrl);
  const { thumbnailDataUrl: _privateThumbnail, ...metadata } = item;
  const overrides = safeReview.editorialOverrides;
  const hasOverrides = Boolean(overrides && typeof overrides === "object");
  const mergedLearnFields = hasOverrides
    ? {
        learningGoal:
          overrides.learningGoal !== undefined
            ? overrides.learningGoal
            : metadata.learningGoal || "",
        topic:
          overrides.topic !== undefined ? overrides.topic : metadata.topic || "",
        transcript:
          overrides.transcript !== undefined
            ? overrides.transcript
            : metadata.transcript || "",
        parentGuide:
          overrides.parentGuide !== undefined
            ? overrides.parentGuide
            : metadata.parentGuide || null,
        offlineCompanion:
          overrides.offlineCompanion !== undefined
            ? overrides.offlineCompanion
            : metadata.offlineCompanion || null,
        standardsAlignments:
          overrides.standardsAlignments !== undefined
            ? overrides.standardsAlignments
            : metadata.standardsAlignments || [],
        sourceNotes:
          overrides.sourceNotes !== undefined
            ? overrides.sourceNotes
            : metadata.sourceNotes || [],
      }
    : {
        learningGoal: metadata.learningGoal || "",
        topic: metadata.topic || "",
        transcript: metadata.transcript || "",
        parentGuide: metadata.parentGuide || null,
        offlineCompanion: metadata.offlineCompanion || null,
        standardsAlignments: metadata.standardsAlignments || [],
        sourceNotes: metadata.sourceNotes || [],
      };
  return {
    ...metadata,
    ...mergedLearnFields,
    ...safeReview,
    thumbnailUrl: hasThumbnail
      ? `/api/editorial-inbox?thumbnail=${encodeURIComponent(item.id)}`
      : "",
  };
}

export async function listEditorialInboxItems({
  status = "all",
  store: overrideStore,
  gitInboxDir,
  gitItems,
  resolveHostedMedia = false,
} = {}) {
  const store = getEditorialStore(overrideStore);
  const gitMap = loadGitEditorialInboxItems({ gitInboxDir, gitItems });
  const blobIds = await listItemIds(store).catch(() => []);
  const ids = [...new Set([...gitMap.keys(), ...blobIds])];
  const loaded = await Promise.all(
    ids.map(async (id) => {
      const blobItem = await store.get(`item/${id}`, { type: "json" }).catch(() => null);
      const item = await selectActiveEditorialItem(store, id, blobItem, gitMap.get(id) || null);
      const deleted = item?.revisionId
        ? await store
            .get(`deletion/${id}/${item.revisionId}`, { type: "json" })
            .catch(() => null)
        : null;
      if (deleted) return null;
      const review = item?.revisionId
        ? await store
            .get(`review/${id}/${item.revisionId}`, { type: "json" })
            .catch(() => null)
        : null;
      return item ? mergeEditorialReview(item, review) : null;
    })
  );
  const allItems = loaded
    .filter((item) => item && typeof item === "object" && sanitizeEditorialId(item.id))
    .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));

  const counts = computeEditorialCounts(allItems);
  const normalizedFilter = cleanSingleLine(String(status || "all"), 24).toLowerCase();
  const items =
    normalizedFilter && normalizedFilter !== "all" && ALLOWED_EDITORIAL_STATUSES.has(normalizedFilter)
      ? allItems.filter((item) => item.status === normalizedFilter)
      : allItems;

  return {
    items: resolveHostedMedia
      ? await Promise.all(items.map((item) => resolveHostedEditorialMedia(item, store)))
      : items,
    counts,
    total: allItems.length,
  };
}

export async function getEditorialInboxThumbnail(
  id,
  { revisionId = "", store: overrideStore, gitInboxDir, gitItems } = {}
) {
  const safeId = sanitizeEditorialId(id);
  if (!safeId) return null;
  const store = getEditorialStore(overrideStore);
  const item = await resolveEditorialItem(store, safeId, { gitInboxDir, gitItems });
  if (!item || (await isDeletedRevision(store, safeId, item.revisionId))) return null;
  if (revisionId && item.revisionId !== revisionId) return null;
  const dataUrl = typeof item?.thumbnailDataUrl === "string" ? item.thumbnailDataUrl : "";
  const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  return {
    body: Buffer.from(match[2], "base64"),
    contentType: `image/${match[1]}`,
  };
}

export async function getEditorialFeedback(
  id,
  { store: overrideStore, gitInboxDir, gitItems } = {}
) {
  const safeId = sanitizeEditorialId(id);
  if (!safeId) return null;
  const store = getEditorialStore(overrideStore);
  const item = await resolveEditorialItem(store, safeId, { gitInboxDir, gitItems });
  if (!item) return null;
  if (await isDeletedRevision(store, safeId, item.revisionId)) return null;
  const review = item.revisionId
    ? await store
        .get(`review/${safeId}/${item.revisionId}`, { type: "json" })
        .catch(() => null)
    : null;
  const merged = mergeEditorialReview(item, review);
  return {
    id: merged.id,
    revisionId: merged.revisionId,
    status: merged.status,
    rating: merged.rating,
    editorNote: merged.editorNote,
    reviewedAt: merged.reviewedAt,
  };
}

export async function upsertEditorialInboxItem(
  payload,
  { store: overrideStore, gitInboxDir, gitItems } = {}
) {
  const store = getEditorialStore(overrideStore);
  const requestedId = sanitizeEditorialId(payload?.id || "");
  const blobExisting = requestedId
    ? await store.get(`item/${requestedId}`, { type: "json" }).catch(() => null)
    : null;
  const existing = requestedId
    ? await resolveEditorialItem(store, requestedId, { gitInboxDir, gitItems })
    : null;
  if (blobExisting && existing && existing.gitBacked) {
    const candidateFromBlob = sanitizeEditorialSubmission(payload, blobExisting);
    const sameSubmission =
      Boolean(candidateFromBlob.submissionId) &&
      candidateFromBlob.submissionId === blobExisting.submissionId;
    const sameContent =
      Boolean(candidateFromBlob.contentDigest) &&
      candidateFromBlob.contentDigest === blobExisting.contentDigest;
    if (sameSubmission || sameContent) {
      const { counts } = await listEditorialInboxItems({ store, gitInboxDir, gitItems });
      const review = await store
        .get(`review/${existing.id}/${existing.revisionId}`, { type: "json" })
        .catch(() => null);
      return {
        item: mergeEditorialReview(existing, review),
        counts,
        created: false,
      };
    }
  }
  const existingIsDeleted = existing
    ? await isDeletedRevision(store, requestedId, existing.revisionId)
    : false;
  const item = sanitizeEditorialSubmission(payload, existing);
  let ids = await listItemIds(store);
  const { total: visibleTotal } = await listEditorialInboxItems({
    store,
    gitInboxDir,
    gitItems,
  });
  if ((!existing || existingIsDeleted) && visibleTotal >= MAX_INBOX_ITEMS) {
    throw new Error(
      `Editorial Inbox is full (${MAX_INBOX_ITEMS} items). Remove an archived delivery before adding another.`
    );
  }
  await store.setJSON(`item/${item.id}`, item);
  if (typeof store.list !== "function") {
    await writeIndex(store, [item.id, ...ids]);
  }
  const { counts } = await listEditorialInboxItems({ store, gitInboxDir, gitItems });
  const review = await store
    .get(`review/${item.id}/${item.revisionId}`, { type: "json" })
    .catch(() => null);
  return {
    item: mergeEditorialReview(item, review),
    counts,
    created: !existing || existingIsDeleted,
  };
}

export async function updateEditorialInboxItem(
  id,
  patch,
  { store: overrideStore, gitInboxDir, gitItems } = {}
) {
  const safeId = sanitizeEditorialId(id);
  if (!safeId) throw new Error("A valid editorial item id is required.");
  const store = getEditorialStore(overrideStore);
  const rawItem = await resolveEditorialItem(store, safeId, { gitInboxDir, gitItems });
  if (!rawItem) return null;
  if (await isDeletedRevision(store, safeId, rawItem.revisionId)) return null;
  const item = await resolveHostedEditorialMedia(rawItem, store);
  if (!patch?.revisionId || patch.revisionId !== item.revisionId) {
    const error = new Error(
      "A newer Director revision arrived. Refresh the inbox and review that version."
    );
    error.statusCode = 409;
    throw error;
  }
  const reviewKey = `review/${safeId}/${item.revisionId}`;
  const existingReview = await store.get(reviewKey, { type: "json" }).catch(() => null);
  const reviewBase = existingReview || {
    status: "inbox",
    rating: null,
    editorNote: "",
    reviewedAt: null,
    trustClearances: { moderation: false, rights: false, provider: false },
  };
  const previousMerged = mergeEditorialReview(item, {
    ...reviewBase,
    revisionId: item.revisionId,
  });
  const updatedReview = sanitizeEditorialPatch(patch, reviewBase);
  const effectiveItem = mergeEditorialReview(item, {
    ...updatedReview,
    revisionId: item.revisionId,
  });
  const pickLearnSnapshot = (entry) => ({
    learningGoal: entry.learningGoal || "",
    topic: entry.topic || "",
    transcript: entry.transcript || "",
    parentGuide: entry.parentGuide || null,
    offlineCompanion: entry.offlineCompanion || null,
    standardsAlignments: entry.standardsAlignments || [],
    sourceNotes: entry.sourceNotes || [],
  });
  const effectiveLearnChanged =
    patch.editorialOverrides !== undefined &&
    JSON.stringify(pickLearnSnapshot(effectiveItem)) !==
      JSON.stringify(pickLearnSnapshot(previousMerged));
  if (
    !effectiveLearnChanged &&
    reviewBase.status === "published" &&
    patch.status === undefined &&
    updatedReview.status === "inbox"
  ) {
    updatedReview.status = "published";
  }
  validateEditorialApproval(effectiveItem, updatedReview.status, updatedReview.trustClearances);
  const reviewRecord = {
    revisionId: item.revisionId,
    status: updatedReview.status,
    rating: updatedReview.rating,
    editorNote: updatedReview.editorNote,
    reviewedAt: updatedReview.reviewedAt,
    trustClearances: updatedReview.trustClearances,
    qualityReview: updatedReview.qualityReview,
    editorialOverrides: updatedReview.editorialOverrides,
  };
  await store.setJSON(reviewKey, reviewRecord);
  const { counts } = await listEditorialInboxItems({ store, gitInboxDir, gitItems });
  return { item: mergeEditorialReview(item, reviewRecord), counts };
}

export async function deleteEditorialInboxItem(
  id,
  { revisionId = "", store: overrideStore, gitInboxDir, gitItems } = {}
) {
  const safeId = sanitizeEditorialId(id);
  if (!safeId) throw new Error("A valid editorial item id is required.");
  const store = getEditorialStore(overrideStore);
  const existing = await resolveEditorialItem(store, safeId, { gitInboxDir, gitItems });
  if (!existing) return null;
  if (!revisionId || revisionId !== existing.revisionId) {
    const error = new Error(
      "A newer Director revision arrived. Refresh the inbox before deleting."
    );
    error.statusCode = 409;
    throw error;
  }
  const reviewKey = `review/${safeId}/${existing.revisionId}`;
  const currentReview = await store.get(reviewKey, { type: "json" }).catch(() => null);
  if (currentReview?.status !== "archived") {
    const error = new Error("Only archived deliveries can be permanently deleted.");
    error.statusCode = 409;
    throw error;
  }
  await store.setJSON(`deletion/${safeId}/${existing.revisionId}`, {
    revisionId: existing.revisionId,
    deletedAt: new Date().toISOString(),
  });
  const { counts } = await listEditorialInboxItems({ store, gitInboxDir, gitItems });
  return { deleted: safeId, counts };
}
