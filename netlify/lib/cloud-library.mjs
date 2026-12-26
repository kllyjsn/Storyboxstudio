import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const STORY_STORE = "storybox-family-stories";
const AUDIO_STORE = "storybox-family-audio";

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
  return {
    id: value.id,
    title,
    summary: cleanString(value.summary, 1000),
    parent_note: cleanString(value.parent_note, 1000),
    nickname: cleanString(value.nickname, 32),
    chapters,
    estimated_minutes: Math.min(10, Math.max(3, Number(value.estimated_minutes) || 5)),
    approved: trusted.approved === true,
    approvalToken: null,
    hasAudio: trusted.hasAudio === true,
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
  if (!Number.isInteger(part) || part < 0 || part >= total || total < 1 || total > 10) {
    throw new Error("Invalid audio upload.");
  }
  if (data.byteLength > 3 * 1024 * 1024) throw new Error("Audio upload part is too large.");
  await audioStore().set(audioPartKey(userId, storyId, part), data);
}

export async function finishCloudAudioUpload(userId, storyId, total) {
  if (!validStoryId(storyId) || !Number.isInteger(total) || total < 1 || total > 10) {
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
  if (totalBytes > 30 * 1024 * 1024) throw new Error("Audio upload is too large.");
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
