import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { deleteAllCloudCharacters } from "./characters.mjs";
import { ALLOWED_LEARNING_FOCUSES, sanitizeLearningGuide } from "./storybox.mjs";

const STORY_STORE = "storybox-family-stories";
const AUDIO_STORE = "storybox-family-audio";
const PREFERENCES_STORE = "storybox-family-preferences";
const ALLOWED_AGES = new Set(["1-2", "2-3", "4-5", "6-7", "8-10"]);
const ALLOWED_MOODS = new Set(["gentle adventure", "cozy and sleepy", "silly and playful"]);
const ALLOWED_MINUTES = new Set([3, 5, 8, 10]);

function userPrefix(userId) {
  return createHash("sha256").update(userId).digest("hex");
}

function cleanString(value, maxLength) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

export function validStoryId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(value);
}

export function sanitizeCloudStory(value, trusted = {}) {
  if (!value || typeof value !== "object" || !validStoryId(value.id)) {
    throw new Error("A valid story is required.");
  }
  if (!Array.isArray(value.chapters) || value.chapters.length < 1 || value.chapters.length > 6) {
    throw new Error("The story must contain between one and six chapters.");
  }
  const title = cleanString(value.title, 200);
  if (!title) throw new Error("The story title is required.");
  const chapters = value.chapters.map((chapter) => {
    const chapterTitle = cleanString(chapter?.title, 100);
    const text = cleanString(chapter?.text, 12000);
    if (!chapterTitle || !text) throw new Error("Every chapter needs a title and text.");
    return { title: chapterTitle, text };
  });
  const chapterAudioStarts =
    Array.isArray(value.chapterAudioStarts) &&
    value.chapterAudioStarts.length === chapters.length &&
    value.chapterAudioStarts.every(
      (sec, idx, arr) =>
        typeof sec === "number" &&
        Number.isFinite(sec) &&
        sec >= 0 &&
        sec <= 3600 &&
        (idx === 0 || sec >= arr[idx - 1])
    )
      ? value.chapterAudioStarts.map((sec) => Math.round(sec * 1000) / 1000)
      : undefined;
  const rawMovieMinutes = Number(value.movieTargetMinutes);
  const movieTargetMinutes = ALLOWED_MINUTES.has(rawMovieMinutes) ? rawMovieMinutes : undefined;
  const characterIds = Array.isArray(value.characterIds)
    ? value.characterIds
        .map((id) => cleanString(id, 64))
        .filter(Boolean)
        .slice(0, 4)
    : undefined;
  const seriesId = cleanString(value.seriesId, 64) || undefined;
  const seriesTitle = cleanString(value.seriesTitle, 100) || undefined;
  const parsedPart = Number.parseInt(String(value.partNumber ?? ""), 10);
  const partNumber = Number.isInteger(parsedPart) && parsedPart >= 1 && parsedPart <= 50 ? parsedPart : undefined;
  const rawFocus = cleanString(value.learning_focus, 40).toLowerCase();
  const learning_focus = ALLOWED_LEARNING_FOCUSES.has(rawFocus) ? rawFocus : undefined;
  const learning_guide = sanitizeLearningGuide(value.learning_guide) || undefined;
  return {
    id: value.id,
    title,
    summary: cleanString(value.summary, 1000),
    parent_note: cleanString(value.parent_note, 1000),
    visual_bible: cleanString(value.visual_bible, 600),
    nickname: cleanString(value.nickname, 32),
    chapters,
    estimated_minutes: Math.min(10, Math.max(3, Number(value.estimated_minutes) || 5)),
    approved: trusted.approved === true,
    approvalToken: null,
    hasAudio: trusted.hasAudio === true,
    ...(chapterAudioStarts ? { chapterAudioStarts } : {}),
    ...(movieTargetMinutes ? { movieTargetMinutes } : {}),
    ...(characterIds?.length ? { characterIds } : {}),
    ...(seriesId ? { seriesId } : {}),
    ...(seriesTitle ? { seriesTitle } : {}),
    ...(partNumber ? { partNumber } : {}),
    ...(learning_focus ? { learning_focus } : {}),
    ...(learning_guide ? { learning_guide } : {}),
    createdAt: cleanString(value.createdAt, 40) || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

function storyKey(userId, storyId) {
  return `${userPrefix(userId)}/${storyId}`;
}

function audioPartKey(userId, storyId, part) {
  return `${storyKey(userId, storyId)}.upload/${part}`;
}

function storiesStore() {
  return getStore(STORY_STORE, { consistency: "strong" });
}

function audioStore() {
  return getStore(AUDIO_STORE, { consistency: "strong" });
}

function preferencesStore() {
  return getStore(PREFERENCES_STORE, { consistency: "strong" });
}

export function sanitizeFamilyPreferences(value) {
  if (!value || typeof value !== "object") throw new Error("Story preferences are required.");
  const age = cleanString(value.age, 8);
  const interests = cleanString(value.interests, 240);
  const mood = cleanString(value.mood, 32);
  const minutes = Number(value.minutes);
  if (!ALLOWED_AGES.has(age) || !interests) throw new Error("Age and interests are required.");
  if (!ALLOWED_MOODS.has(mood) || !ALLOWED_MINUTES.has(minutes)) {
    throw new Error("Choose supported story preferences.");
  }
  return {
    nickname: cleanString(value.nickname, 32),
    age,
    interests,
    characters: cleanString(value.characters, 180),
    lesson: cleanString(value.lesson, 180),
    mood,
    minutes,
    updatedAt: new Date().toISOString(),
  };
}

export async function getFamilyPreferences(userId) {
  return preferencesStore().get(userPrefix(userId), { type: "json" });
}

export async function saveFamilyPreferences(userId, value) {
  const preferences = sanitizeFamilyPreferences(value);
  await preferencesStore().setJSON(userPrefix(userId), preferences);
  return preferences;
}

export async function listCloudStories(userId) {
  const store = storiesStore();
  const prefix = `${userPrefix(userId)}/`;
  const { blobs } = await store.list({ prefix });
  const stories = await Promise.all(blobs.map(({ key }) => store.get(key, { type: "json" })));
  return stories
    .filter(Boolean)
    .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)))
    .slice(0, 20);
}

export async function saveCloudStory(userId, story, trusted = {}) {
  const sanitized = sanitizeCloudStory(story, trusted);
  await storiesStore().setJSON(storyKey(userId, sanitized.id), sanitized);
  return sanitized;
}

export async function getCloudStory(userId, storyId) {
  if (!validStoryId(storyId)) return null;
  return storiesStore().get(storyKey(userId, storyId), { type: "json" });
}

export async function deleteCloudStory(userId, storyId) {
  if (!validStoryId(storyId)) throw new Error("A valid story is required.");
  const key = storyKey(userId, storyId);
  await Promise.all([storiesStore().delete(key), deleteCloudAudio(userId, storyId)]);
}

export async function deleteCloudLibrary(userId) {
  const prefix = `${userPrefix(userId)}/`;
  const [stories, audio] = await Promise.all([
    storiesStore().list({ prefix }),
    audioStore().list({ prefix }),
  ]);
  await Promise.all([
    ...stories.blobs.map(({ key }) => storiesStore().delete(key)),
    ...audio.blobs.map(({ key }) => audioStore().delete(key)),
    preferencesStore().delete(userPrefix(userId)),
    deleteAllCloudCharacters(userId),
  ]);
}

export async function saveCloudAudio(userId, storyId, audio) {
  if (!validStoryId(storyId)) throw new Error("A valid story is required.");
  await audioStore().set(storyKey(userId, storyId), audio, {
    metadata: { contentType: "audio/wav" },
  });
}

export async function getCloudAudio(userId, storyId) {
  if (!validStoryId(storyId)) return null;
  return audioStore().get(storyKey(userId, storyId), { type: "stream" });
}

export async function deleteCloudAudio(userId, storyId) {
  if (!validStoryId(storyId)) throw new Error("A valid story is required.");
  const store = audioStore();
  const key = storyKey(userId, storyId);
  const uploads = await store.list({ prefix: `${key}.upload/` });
  await Promise.all([
    store.delete(key),
    ...uploads.blobs.map(({ key: uploadKey }) => store.delete(uploadKey)),
  ]);
}

export async function saveCloudAudioPart(userId, storyId, part, total, data) {
  if (!validStoryId(storyId)) throw new Error("A valid story is required.");
  if (!Number.isInteger(part) || part < 0 || part >= total || total < 1 || total > 16) {
    throw new Error("Invalid audio upload.");
  }
  if (data.byteLength > 3 * 1024 * 1024) throw new Error("Audio upload part is too large.");
  await audioStore().set(audioPartKey(userId, storyId, part), data);
}

export async function finishCloudAudioUpload(userId, storyId, total) {
  if (!validStoryId(storyId) || !Number.isInteger(total) || total < 1 || total > 16) {
    throw new Error("Invalid audio upload.");
  }
  const store = audioStore();
  const parts = await Promise.all(
    Array.from({ length: total }, (_, part) =>
      store.get(audioPartKey(userId, storyId, part), { type: "arrayBuffer" })
    )
  );
  if (parts.some((part) => !part)) throw new Error("Audio upload is incomplete.");
  const totalBytes = parts.reduce((sum, part) => sum + part.byteLength, 0);
  if (totalBytes > 48 * 1024 * 1024) throw new Error("Audio upload is too large.");
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  parts.forEach((part) => {
    merged.set(new Uint8Array(part), offset);
    offset += part.byteLength;
  });
  await saveCloudAudio(userId, storyId, merged);
  await Promise.all(
    Array.from({ length: total }, (_, part) => store.delete(audioPartKey(userId, storyId, part)))
  );
}
