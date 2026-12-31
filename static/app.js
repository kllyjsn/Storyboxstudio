const state = {
  currentStory: null,
  config: {
    voices: [],
    audioEnabled: false,
    illustrationsEnabled: false,
    moviePilotEnabled: false,
    accountEnabled: false,
  },
  configError: false,
  account: null,
  accountLoaded: false,
  moviePilot: null,
  youtubeFactoryAdmin: false,
  youtubeFactoryCatalog: null,
  editorialInbox: null,
  editorialInboxFilter: "inbox",
  editorialInboxRequestId: 0,
  editorialDrafts: new Map(),
  learnCatalog: null,
  learnTopicFilter: "all",
  learnAgeFilter: "all",
  learnRequestId: 0,
  learnActiveItem: null,
  learnOpenerEl: null,
  pendingFactoryVisualBible: "",
  pendingFactoryPresetSignature: "",
  pendingSequel: null,
  characters: [],
  selectedCharacterIds: new Set(),
  pendingCharacterPortraitBlob: null,
  pendingCharacterPortraitUrl: null,
  pendingCharacterStaticPortraitUrl: "",
  pendingCharacterSourceSnapshot: null,
  pendingCharacterPortraitMeta: null,
  characterFormGeneration: 0,
  characterPortraitRemoved: false,
  paintingCharacterPortrait: false,
  preferences: null,
  cloudOwner: null,
  cloudStories: new Map(),
  generating: false,
  generationRecovery: null,
  retryingGeneration: false,
  repeatSubmission: false,
  approvingStory: null,
  narratingStory: null,
  illustratingStory: null,
  autoMedia: null,
  creatingMovieStory: null,
  movieShotStates: new Map(),
  audioUrl: null,
  cloudStoryIds: new Set(),
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const editedStoryMessage = "Edits made. Approve again to save and create audio.";
const AUDIO_DB_NAME = "storybox-audio";
const AUDIO_STORE_NAME = "stories";
const ILLUSTRATION_DB_NAME = "storybox-illustrations";
const ILLUSTRATION_STORE_NAME = "chapters";
const MOVIE_DB_NAME = "storybox-movies";
const MOVIE_STORE_NAME = "clips";
const CHARACTER_DB_NAME = "storybox-characters";
const CHARACTER_PORTRAIT_STORE_NAME = "portraits";
const CHARACTERS_STORAGE_KEY = "storybox-characters-v1";
const characterPortraitUrls = new Set();
const castChipPortraitUrls = new Set();
const storyCirclePortraitUrls = new Set();
const libraryAudioUrls = new Set();
const libraryCoverUrls = new Set();
const storyFeedbackResponses = new Map();
const storyFeedbackNotesSent = new Set();
let feedbackNoteStoryId = "";
const previewIllustrationUrls = new Set();
const modalIllustrationUrls = new Set();
const modalMovieUrls = new Set();
let libraryRenderId = 0;
let previewIllustrationRenderId = 0;
let modalAudioUrl = null;
let modalFamilyAudioUrl = null;
let modalTimer = null;
let modalState = null;
let modalTrigger = null;
let writingStudioTimer = null;
let libraryFamilyVoiceIds = new Set();
const previewAudioState = {
  storyId: null,
  aiBlob: null,
  aiMessage: "",
  familyRecord: null,
  activeSource: null,
};
const familyRecorderUi = {
  controller: null,
  draftBlob: null,
  draftDuration: 0,
  draftMimeType: "",
  draftUrl: null,
  draftStoryId: null,
};
const DEVICE_PREFERENCES_KEY = "storybox-device-preferences";
const GENERATION_RECOVERY_KEY = "storybox-generation-recovery";

function readGenerationRecovery() {
  if (!state.accountLoaded) return null;
  try {
    const recovery = JSON.parse(sessionStorage.getItem(GENERATION_RECOVERY_KEY) || "null");
    const owner = state.account && state.cloudOwner ? state.cloudOwner : "device";
    if (
      !recovery ||
      recovery.owner !== owner ||
      typeof recovery.payloadSignature !== "string" ||
      !recovery.outline ||
      !Array.isArray(recovery.chapters) ||
      !Array.isArray(recovery.reviewNotes) ||
      Date.now() - Number(recovery.savedAt || 0) >= 23 * 60 * 60 * 1000
    ) {
      sessionStorage.removeItem(GENERATION_RECOVERY_KEY);
      return null;
    }
    return recovery;
  } catch {
    return null;
  }
}

function writeGenerationRecovery(recovery) {
  state.generationRecovery = recovery;
  if (!state.accountLoaded) return;
  try {
    if (recovery) sessionStorage.setItem(GENERATION_RECOVERY_KEY, JSON.stringify(recovery));
    else sessionStorage.removeItem(GENERATION_RECOVERY_KEY);
  } catch {}
}

function openAudioDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(AUDIO_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(AUDIO_STORE_NAME)) {
        request.result.createObjectStore(AUDIO_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function useAudioStore(mode, operation) {
  const db = await openAudioDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(AUDIO_STORE_NAME, mode);
    const request = operation(transaction.objectStore(AUDIO_STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

const saveLocalStoryAudio = (storyId, blob) =>
  useAudioStore("readwrite", (store) => store.put(blob, storyId));
const getLocalStoryAudio = (storyId) =>
  useAudioStore("readonly", (store) => store.get(storyId));
const deleteLocalStoryAudio = (storyId) =>
  useAudioStore("readwrite", (store) => store.delete(storyId));

function openIllustrationDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(ILLUSTRATION_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(ILLUSTRATION_STORE_NAME)) {
        request.result.createObjectStore(ILLUSTRATION_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function useIllustrationStore(mode, operation) {
  const db = await openIllustrationDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(ILLUSTRATION_STORE_NAME, mode);
    const request = operation(transaction.objectStore(ILLUSTRATION_STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

const illustrationKey = (storyId, index, layout = "spreads") =>
  layout === "chapters" ? `${storyId}:${index}` : `${storyId}:spread:${index}`;

const saveLocalIllustration = (storyId, index, blob, provenance = null, layout = "spreads") =>
  useIllustrationStore("readwrite", (store) =>
    store.put(
      provenance ? { blob, ...provenance } : blob,
      illustrationKey(storyId, index, layout)
    )
  );

const getLocalIllustrationRecord = async (storyId, index, layout = "spreads") => {
  const record = await useIllustrationStore("readonly", (store) =>
    store.get(illustrationKey(storyId, index, layout))
  );
  if (!record) return null;
  if (record instanceof Blob) return { blob: record };
  return record.blob instanceof Blob ? record : null;
};

const getLocalIllustration = async (storyId, index, layout = "spreads") => {
  const record = await getLocalIllustrationRecord(storyId, index, layout);
  return record?.blob || null;
};

function getStoryDisplaySpreads(story) {
  if (!story?.chapters?.length) return { layout: "spreads", spreads: [] };
  if (story.hasIllustrations && story.illustrationLayout !== "spreads") {
    return {
      layout: "chapters",
      spreads: story.chapters.map((chapter, index) => ({
        index,
        total: story.chapters.length,
        chapterIndex: index,
        chapterTitle: chapter.title || `Chapter ${index + 1}`,
        sceneInChapter: 0,
        scenesInChapter: 1,
        text: chapter.text || "",
      })),
    };
  }
  return { layout: "spreads", spreads: buildStorySpreads(story.chapters) };
}

function buildStorySpreads(chapters) {
  if (!Array.isArray(chapters) || chapters.length === 0) return [];
  const maxSpreads = 12;
  const clean = (value, max) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const desiredPerChapter = chapters.map((chapter) => {
    const text = clean(chapter?.text, 12000);
    return text.length >= 750 ? 3 : 2;
  });
  let totalPlanned = desiredPerChapter.reduce((sum, count) => sum + count, 0);
  while (totalPlanned > maxSpreads) {
    const longestIdx = desiredPerChapter.findIndex((count) => count === 3);
    if (longestIdx === -1) break;
    desiredPerChapter[longestIdx] = 2;
    totalPlanned -= 1;
  }

  const spreads = [];
  chapters.forEach((chapter, chapterIndex) => {
    const chapterTitle = clean(chapter?.title, 100) || `Chapter ${chapterIndex + 1}`;
    const text = clean(chapter?.text, 12000);
    const splitSentences = (raw) => {
      const parts = [];
      let current = "";
      for (const token of raw.split(/\s+/).filter(Boolean)) {
        current = current ? `${current} ${token}` : token;
        if (/[.!?]["”’'\])]*$/.test(token) && !/^(Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr)\.$/i.test(token)) {
          parts.push(current);
          current = "";
        }
      }
      if (current) parts.push(current);
      return parts;
    };
    const sentences = splitSentences(text);
    const parts = Math.max(1, Math.min(desiredPerChapter[chapterIndex], sentences.length || 1));
    const segments = [];
    if (parts === 1 || sentences.length <= 1) {
      segments.push(text);
    } else {
      const totalChars = sentences.reduce((sum, sentence) => sum + sentence.length, 0);
      let cursor = 0;
      for (let part = 0; part < parts; part += 1) {
        const remainingParts = parts - part;
        const remainingSentences = sentences.length - cursor;
        if (remainingParts === 1 || remainingSentences <= remainingParts) {
          segments.push(sentences.slice(cursor, part === parts - 1 ? sentences.length : cursor + 1).join(" "));
          cursor = part === parts - 1 ? sentences.length : cursor + 1;
          continue;
        }
        const targetChars = totalChars / parts;
        const group = [];
        let groupChars = 0;
        while (cursor < sentences.length - (remainingParts - 1)) {
          const next = sentences[cursor];
          if (group.length > 0 && groupChars + next.length * 0.5 > targetChars) break;
          group.push(next);
          groupChars += next.length;
          cursor += 1;
        }
        segments.push(group.join(" "));
      }
    }
    segments.filter(Boolean).forEach((segmentText, sceneInChapter, all) => {
      spreads.push({
        index: spreads.length,
        chapterIndex,
        chapterTitle,
        sceneInChapter,
        scenesInChapter: all.length,
        text: segmentText,
      });
    });
  });

  return spreads.map((spread) => ({ ...spread, total: spreads.length }));
}

async function getStoryIllustrations(storyId, count, layout = "spreads") {
  const results = await Promise.all(
    Array.from({ length: count }, (_, index) => getLocalIllustration(storyId, index, layout).catch(() => null))
  );
  return results;
}

async function deleteLocalStoryIllustrations(storyId) {
  const db = await openIllustrationDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(ILLUSTRATION_STORE_NAME, "readwrite");
    const store = transaction.objectStore(ILLUSTRATION_STORE_NAME);
    const prefix = `${storyId}:`;
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      if (typeof cursor.key === "string" && cursor.key.startsWith(prefix)) {
        cursor.delete();
      }
      cursor.continue();
    };
    cursorRequest.onerror = () => reject(cursorRequest.error);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error);
  });
}

function openMovieDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(MOVIE_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(MOVIE_STORE_NAME)) {
        request.result.createObjectStore(MOVIE_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function useMovieStore(mode, operation) {
  const db = await openMovieDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MOVIE_STORE_NAME, mode);
    const request = operation(transaction.objectStore(MOVIE_STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

const PENDING_MOVIE_JOBS_KEY = "storybox-pending-movie-jobs";
const MOVIE_NOTIFICATIONS_KEY = "storybox-movie-notifications-v1";
const activeMovieProgress = new Map();
let movieCompletionStoryId = "";
let movieToastReturnFocusEl = null;

function movieNotificationsStorageKey() {
  return `${MOVIE_NOTIFICATIONS_KEY}:${state.cloudOwner || "device"}`;
}

function readMovieNotifications() {
  try {
    const items = JSON.parse(localStorage.getItem(movieNotificationsStorageKey()) || "[]");
    return Array.isArray(items) ? items.slice(0, 20) : [];
  } catch {
    return [];
  }
}

function writeMovieNotifications(items) {
  try {
    localStorage.setItem(movieNotificationsStorageKey(), JSON.stringify(items.slice(0, 20)));
  } catch {}
}

function upsertMovieNotification(story, patch) {
  if (!story?.id) return;
  const items = readMovieNotifications();
  const existing = items.find((item) => item.storyId === story.id);
  const next = {
    storyId: story.id,
    title: story.title || "Your short film",
    status: "processing",
    completed: 0,
    total: 0,
    unread: false,
    updatedAt: Date.now(),
    ...(existing || {}),
    ...patch,
    updatedAt: Date.now(),
  };
  writeMovieNotifications([next, ...items.filter((item) => item.storyId !== story.id)]);
  renderMovieNotifications();
}

function formatMovieNotificationTime(timestamp) {
  const elapsed = Math.max(0, Date.now() - Number(timestamp || 0));
  if (elapsed < 60_000) return "Just now";
  if (elapsed < 60 * 60_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 24 * 60 * 60_000) return `${Math.floor(elapsed / (60 * 60_000))}h ago`;
  return `${Math.floor(elapsed / (24 * 60 * 60_000))}d ago`;
}

function openMovieNotification(storyId) {
  const items = readMovieNotifications().map((item) =>
    item.storyId === storyId ? { ...item, unread: false } : item
  );
  writeMovieNotifications(items);
  renderMovieNotifications();
  $("#notification-panel")?.classList.add("hidden");
  $("#notification-button")?.setAttribute("aria-expanded", "false");
  const story = getStories().find((item) => item.id === storyId);
  if (!story) return;
  renderStory(story);
  showView("create");
  window.setTimeout(() => {
    $("#movie-pilot-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, 50);
}

function renderMovieNotifications() {
  const list = $("#notification-list");
  const badge = $("#notification-badge");
  if (!list || !badge) return;
  const items = readMovieNotifications();
  const unreadCount = items.filter((item) => item.unread).length;
  badge.textContent = String(unreadCount);
  badge.classList.toggle("hidden", unreadCount === 0);
  $("#notification-button")?.setAttribute(
    "aria-label",
    unreadCount > 0 ? `Notifications (${unreadCount} unread)` : "Notifications"
  );
  if (!items.length) {
    list.innerHTML = '<p class="notification-empty">Movie progress and finished films will appear here.</p>';
    return;
  }
  list.innerHTML = items.map((item) => {
    const processing = item.status === "processing";
    const failed = item.status === "failed";
    const stateLabel = processing
      ? `${Number(item.completed || 0)}/${Number(item.total || 0)} scenes`
      : failed
        ? "Needs attention"
        : "Ready";
    const detail = processing
      ? "Creating your 1080p animated movie"
      : failed
        ? "A scene could not finish rendering"
        : "Your animated short film is ready to watch";
    return `
      <button type="button" class="notification-item${item.unread ? " unread" : ""}" data-movie-notification="${escapeHtml(item.storyId)}">
        <span class="notification-item-copy">
          <strong>${escapeHtml(item.title)}</strong>
          <span>${detail}</span>
          <span class="notification-item-time">${formatMovieNotificationTime(item.updatedAt)}</span>
        </span>
        <span class="notification-item-state">${stateLabel}</span>
      </button>
    `;
  }).join("");
  $$("[data-movie-notification]").forEach((button) =>
    button.addEventListener("click", () => openMovieNotification(button.dataset.movieNotification))
  );
}

function updateMovieProgressCard(story, completed, total, failed = 0) {
  if (story?.id) {
    if (total > 0 && completed + failed < total) {
      activeMovieProgress.set(story.id, { title: story.title || "your story", completed, total, failed });
    } else {
      activeMovieProgress.delete(story.id);
    }
  }
  const card = $("#movie-progress-card");
  if (!card) return;
  const currentId = state.currentStory?.id || "";
  const entry = currentId ? activeMovieProgress.get(currentId) : null;
  const active = Boolean(entry && entry.total > 0 && entry.completed + entry.failed < entry.total);
  card.classList.toggle("hidden", !active);
  if (!active) return;
  const finished = Math.min(entry.total, entry.completed + entry.failed);
  const percent = Math.max(4, Math.round((finished / entry.total) * 100));
  $("#movie-progress-title").textContent = `Creating “${entry.title}” as a movie`;
  $("#movie-progress-detail").textContent =
    finished === 0
      ? `Preparing ${entry.total} animated scene${entry.total === 1 ? "" : "s"} in 1080p…`
      : `Scene ${finished} of ${entry.total} finished${entry.failed ? ` · ${entry.failed} needs retry` : ""}`;
  $("#movie-progress-percent").textContent = `${percent}%`;
  $("#movie-progress-bar").style.width = `${percent}%`;
  const track = card.querySelector('[role="progressbar"]');
  track?.setAttribute("aria-valuenow", String(percent));
}

function removeMovieNotification(storyId) {
  if (!storyId) return;
  const items = readMovieNotifications().filter((item) => item.storyId !== storyId);
  writeMovieNotifications(items);
  activeMovieProgress.delete(storyId);
  if (movieCompletionStoryId === storyId) dismissMovieCompletionToast();
  renderMovieNotifications();
  updateMovieProgressCard();
}

function showMovieCompletionToast(story) {
  if (!story?.id) return;
  movieCompletionStoryId = story.id;
  $("#movie-complete-title").textContent = `“${story.title || "Your short film"}” is ready.`;
  const toast = $("#movie-complete-toast");
  toast?.classList.remove("hidden");
  const active = document.activeElement;
  const typing =
    active &&
    (active.tagName === "INPUT" ||
      active.tagName === "TEXTAREA" ||
      active.tagName === "SELECT" ||
      active.isContentEditable);
  if (!typing) {
    movieToastReturnFocusEl = active instanceof HTMLElement ? active : null;
    $("#movie-complete-watch")?.focus();
  } else {
    movieToastReturnFocusEl = null;
  }
}

function dismissMovieCompletionToast() {
  const wasInsideToast = $("#movie-complete-toast")?.contains(document.activeElement);
  movieCompletionStoryId = "";
  $("#movie-complete-toast")?.classList.add("hidden");
  if (wasInsideToast && movieToastReturnFocusEl && document.contains(movieToastReturnFocusEl)) {
    movieToastReturnFocusEl.focus();
  }
  movieToastReturnFocusEl = null;
}

function readPendingMovieJobs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(PENDING_MOVIE_JOBS_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writePendingMovieJob(storyId, spreadIndex, entry) {
  try {
    const jobs = readPendingMovieJobs();
    const key = `${storyId}:${spreadIndex}`;
    if (entry) jobs[key] = { ...entry, accountOwner: entry.accountOwner ?? (state.cloudOwner || "") };
    else delete jobs[key];
    localStorage.setItem(PENDING_MOVIE_JOBS_KEY, JSON.stringify(jobs));
  } catch {}
}

async function readJsonOrError(response, fallbackMessage) {
  const text = await response.text().catch(() => "");
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === "object" ? parsed : { error: fallbackMessage };
  } catch {
    return { error: fallbackMessage };
  }
}

function storyContentDigest(story) {
  if (!story) return "";
  const canonical = JSON.stringify({
    title: String(story.title || "").trim(),
    visual_bible: String(story.visual_bible || "").trim(),
    chapters: (story.chapters || []).map((ch) => ({
      title: String(ch?.title || "").trim(),
      text: String(ch?.text || "").trim(),
    })),
  });
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a:${(hash >>> 0).toString(16)}`;
}

const movieClipKey = (storyId, spreadIndex) => `${storyId}:clip:${spreadIndex}`;

const saveLocalMovieClip = (storyId, spreadIndex, blob, provenance = null) =>
  useMovieStore("readwrite", (store) =>
    store.put(
      provenance ? { blob, ...provenance } : blob,
      movieClipKey(storyId, spreadIndex)
    )
  );

const getLocalMovieClipRecord = async (storyId, spreadIndex, expectedContentDigest = null) => {
  const record = await useMovieStore("readonly", (store) =>
    store.get(movieClipKey(storyId, spreadIndex))
  );
  if (!record) return null;
  if (record instanceof Blob) return expectedContentDigest ? null : { blob: record, bridged: false };
  if (!(record.blob instanceof Blob)) return null;
  if (expectedContentDigest && record.contentDigest !== expectedContentDigest) return null;
  return record;
};

const getLocalMovieClip = async (storyId, spreadIndex, expectedContentDigest = null) => {
  const record = await getLocalMovieClipRecord(storyId, spreadIndex, expectedContentDigest);
  return record?.blob || null;
};

async function getStoryMovieClipRecords(storyId, count, expectedContentDigest = null) {
  return Promise.all(
    Array.from({ length: count }, (_, index) =>
      getLocalMovieClipRecord(storyId, index, expectedContentDigest).catch(() => null)
    )
  );
}

async function getStoryMovieClips(storyId, count, expectedContentDigest = null) {
  const records = await getStoryMovieClipRecords(storyId, count, expectedContentDigest);
  return records.map((rec) => rec?.blob || null);
}

async function deleteLocalStoryMovieClips(storyId) {
  const db = await openMovieDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(MOVIE_STORE_NAME, "readwrite");
    const store = transaction.objectStore(MOVIE_STORE_NAME);
    const prefix = `${storyId}:`;
    const cursorRequest = store.openCursor();
    cursorRequest.onsuccess = () => {
      const cursor = cursorRequest.result;
      if (!cursor) return;
      if (typeof cursor.key === "string" && cursor.key.startsWith(prefix)) {
        cursor.delete();
      }
      cursor.continue();
    };
    cursorRequest.onerror = () => reject(cursorRequest.error);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => reject(transaction.error);
  });
}

const MOVIE_VISUAL_MOTION_CUE_RE =
  /\b(lanterns?|glow(?:s|ed|ing)?|shimmer(?:s|ed|ing)?|rippl(?:e|es|ed|ing)|river|stream|breeze|wind|leaves|flutter(?:s|ed|ing)?|sail(?:s|ed|ing)?|drift(?:s|ed|ing)?|swirl(?:s|ed|ing)?|danc(?:e|es|ed|ing)|stars?|firefl(?:y|ies)|snow(?:ing|flakes?)?|rain(?:ing|drops?)?|sparkl(?:e|es|ed|ing)|waves?|clouds?)\b/gi;

function defaultMovieHeroShots(spreads) {
  if (!Array.isArray(spreads) || !spreads.length) return [];
  const bestByChapter = new Map();
  spreads.forEach((spread, index) => {
    const ch = typeof spread?.chapterIndex === "number" ? spread.chapterIndex : index;
    const text = String(spread?.text || "");
    const matches = text ? text.match(MOVIE_VISUAL_MOTION_CUE_RE) : null;
    const score = matches ? matches.length : 0;
    const existing = bestByChapter.get(ch);
    if (!existing || score > existing.score) {
      bestByChapter.set(ch, { index, score });
    }
  });
  return [...bestByChapter.values()]
    .map((item) => item.index)
    .sort((a, b) => a - b);
}

const SUPPORTED_MOVIE_LENGTHS = [3, 5, 8, 10];

function getStoryMovieTargetMinutes(story) {
  const explicit = Number(story?.movieTargetMinutes);
  if (SUPPORTED_MOVIE_LENGTHS.includes(explicit)) return explicit;
  const est = Number(story?.estimated_minutes);
  if (SUPPORTED_MOVIE_LENGTHS.includes(est)) return est;
  return 5;
}

function getStoryMovieShots(story, spreads) {
  if ((story?.movieApproved === true || story?.hasMovie === true) && Array.isArray(story.movieHeroShots)) {
    const preserved = story.movieHeroShots.filter(
      (idx) => Number.isInteger(idx) && idx >= 0 && idx < spreads.length
    );
    if (preserved.length) return preserved;
  }
  return defaultMovieHeroShots(spreads);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Could not read illustration."));
    reader.readAsDataURL(blob);
  });
}

async function compressIllustrationBlob(blob) {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return blob;
  try {
    const bitmap = await createImageBitmap(blob);
    const maxWidth = 1280;
    const scale = bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return blob;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const compressed = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.84));
    return compressed && compressed.size > 0 && compressed.size < blob.size ? compressed : blob;
  } catch {
    return blob;
  }
}

function decodeBase64UrlHeader(value, json = false) {
  if (!value) return json ? null : "";
  try {
    const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
    const decoded = new TextDecoder().decode(bytes);
    return json ? JSON.parse(decoded) : decoded;
  } catch {
    return json ? null : "";
  }
}

async function readErrorMessage(response, fallback) {
  try {
    const result = await response.json();
    if (typeof result?.error === "string" && result.error.trim()) return result.error.trim();
  } catch {
    // Non-JSON gateway/timeout page (e.g. Netlify 504).
  }
  if (response.status === 504) {
    return "That request took too long on the server. Please try again.";
  }
  return fallback;
}

function parseWavBuffer(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 44) throw new Error("Audio response was incomplete.");
  const tag = (offset) =>
    String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") {
    throw new Error("Audio response was not a valid WAV file.");
  }
  let fmt = null;
  let pcm = null;
  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const chunkId = tag(offset);
    const chunkSize = view.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > buffer.byteLength) {
      throw new Error("Audio response was truncated. Please try creating audio again.");
    }
    if (chunkId === "fmt " && chunkSize >= 16) {
      fmt = {
        audioFormat: view.getUint16(dataStart, true),
        numChannels: view.getUint16(dataStart + 2, true),
        sampleRate: view.getUint32(dataStart + 4, true),
        byteRate: view.getUint32(dataStart + 8, true),
        blockAlign: view.getUint16(dataStart + 12, true),
        bitsPerSample: view.getUint16(dataStart + 14, true),
      };
    } else if (chunkId === "data") {
      pcm = new Uint8Array(buffer, dataStart, chunkSize);
    }
    offset = dataEnd + (chunkSize % 2);
  }
  if (!fmt || !pcm || pcm.byteLength === 0) {
    throw new Error("Audio response was missing WAV audio data.");
  }
  const blockAlign = fmt.blockAlign || Math.max(1, (fmt.numChannels * fmt.bitsPerSample) / 8);
  if (fmt.sampleRate < 8000 || fmt.numChannels < 1 || pcm.byteLength % blockAlign !== 0) {
    throw new Error("Audio response was incomplete. Please try creating audio again.");
  }
  return { fmt, pcm };
}

function stitchWavBuffers(buffers, pauseSeconds = 0.75) {
  if (!buffers.length) throw new Error("No chapter audio was returned.");
  const parsed = buffers.map(parseWavBuffer);
  const { fmt } = parsed[0];
  for (let i = 1; i < parsed.length; i += 1) {
    const other = parsed[i].fmt;
    if (
      other.audioFormat !== fmt.audioFormat ||
      other.numChannels !== fmt.numChannels ||
      other.sampleRate !== fmt.sampleRate ||
      other.bitsPerSample !== fmt.bitsPerSample
    ) {
      throw new Error("Chapter audio formats did not match.");
    }
  }
  const blockAlign = fmt.blockAlign || Math.max(1, (fmt.numChannels * fmt.bitsPerSample) / 8);
  const pauseFrames = Math.max(0, Math.round(fmt.sampleRate * pauseSeconds));
  const pauseBytes = pauseFrames * blockAlign;
  const totalPcmBytes =
    parsed.reduce((sum, item) => sum + item.pcm.byteLength, 0) +
    pauseBytes * Math.max(0, parsed.length - 1);

  const output = new ArrayBuffer(44 + totalPcmBytes);
  const view = new DataView(output);
  const writeTag = (pos, str) => {
    for (let i = 0; i < 4; i += 1) view.setUint8(pos + i, str.charCodeAt(i));
  };
  writeTag(0, "RIFF");
  view.setUint32(4, 36 + totalPcmBytes, true);
  writeTag(8, "WAVE");
  writeTag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, fmt.audioFormat, true);
  view.setUint16(22, fmt.numChannels, true);
  view.setUint32(24, fmt.sampleRate, true);
  view.setUint32(28, fmt.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, fmt.bitsPerSample, true);
  writeTag(36, "data");
  view.setUint32(40, totalPcmBytes, true);

  const outBytes = new Uint8Array(output, 44);
  const chapterStarts = [];
  let cursor = 0;
  const byteRate = fmt.sampleRate * blockAlign || 1;
  parsed.forEach((item, index) => {
    chapterStarts.push(Math.round((cursor / byteRate) * 1000) / 1000);
    outBytes.set(item.pcm, cursor);
    cursor += item.pcm.byteLength;
    if (index < parsed.length - 1) cursor += pauseBytes;
  });

  return {
    blob: new Blob([output], { type: "audio/wav" }),
    chapterStarts,
    totalDuration: Math.round((cursor / byteRate) * 1000) / 1000,
  };
}

function getAnonymousFunnelIdentity() {
  try {
    let visitorId = localStorage.getItem("storybox-anonymous-visitor");
    let firstSeen = localStorage.getItem("storybox-first-seen");
    if (!visitorId) {
      visitorId = crypto.randomUUID();
      localStorage.setItem("storybox-anonymous-visitor", visitorId);
    }
    if (!firstSeen) {
      firstSeen = new Date().toISOString();
      localStorage.setItem("storybox-first-seen", firstSeen);
    }
    return { visitorId, firstSeen };
  } catch {
    return { visitorId: "", firstSeen: "" };
  }
}

function trackPilotEvent(eventName) {
  const { visitorId } = getAnonymousFunnelIdentity();
  return fetch("/api/pilot-metrics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event: eventName, visitor_id: visitorId }),
    keepalive: true,
  }).catch(() => null);
}

function trackFunnelVisit() {
  const { firstSeen } = getAnonymousFunnelIdentity();
  trackPilotEvent("landing_visit");
  if (firstSeen && Date.now() - Date.parse(firstSeen) >= 7 * 24 * 60 * 60 * 1000) {
    trackPilotEvent("seven_day_return");
  }
}

function observeCreateFormVisit() {
  const form = $("#story-form");
  if (!form || typeof IntersectionObserver !== "function") return;
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      trackPilotEvent("create_opened");
      observer.disconnect();
    },
    { threshold: 0.2 }
  );
  observer.observe(form);
}

const firstStorySparks = {
  waldkindergarten: {
    label: "Swiss Waldkindergarten",
    age: "4-5",
    interests: "Swiss forest trails, mossy stones, pine cones, animal tracks, and wondering how rain helps the woods grow",
    characters: "A curious woodland explorer and a gentle red squirrel",
    lesson: "Slowing down to notice nature with patience and wonder",
    mood: "gentle adventure",
  },
  "pattern-detective": {
    label: "Massachusetts Inquiry",
    age: "6-7",
    interests: "spotting patterns in leaves and stepping stones, following clues, testing clever ideas, and solving a gentle mystery",
    characters: "An observant young inventor and a methodical badger",
    lesson: "Asking curious questions, testing ideas, and trying again",
    mood: "gentle adventure",
  },
  "pestalozzi-courage": {
    label: "Pestalozzi Head, Heart & Hand",
    age: "4-5",
    interests: "noticing how a shy friend feels, lending a helping hand, and crafting a cozy lantern shelter together",
    characters: "A warm-hearted hedgehog and a brave little robin",
    lesson: "Using head, heart, and hands to care for others",
    mood: "cozy and sleepy",
  },
  "world-words": {
    label: "Swiss Multilingual",
    age: "4-5",
    interests: "wandering an Alpine meadow village, trading friendly greetings like Bonjour, Ciao, and Hallo, and sharing warm bread",
    characters: "A cheerful mountain goat and a friendly traveling songbird",
    lesson: "Curiosity and kindness welcome every voice",
    mood: "silly and playful",
  },
  moon: {
    label: "Bedtime Calm",
    age: "4-5",
    interests: "moonlight, helping animals, and finding the way home",
    characters: "A small fox and a patient lantern owl",
    lesson: "Asking for help is brave",
    mood: "cozy and sleepy",
  },
  garden: {
    label: "See–Think–Wonder",
    age: "4-5",
    interests: "secret gardens, tiny doors, and growing flowers",
    characters: "A curious rabbit and a shy bumblebee",
    lesson: "Friendship grows when we listen",
    mood: "gentle adventure",
  },
  space: {
    label: "Playful Discovery",
    age: "6-7",
    interests: "friendly robots, colorful planets, and collecting moon rocks",
    characters: "A kind repair robot and a bold little comet",
    lesson: "Mistakes can lead to discoveries",
    mood: "silly and playful",
  },
};

let invitedAgePreset = "";

function applyFirstStorySpark(sparkName) {
  const spark = firstStorySparks[sparkName];
  if (!spark) return;
  $("#age").value = invitedAgePreset || spark.age;
  $("#interests").value = spark.interests;
  $("#characters").value = spark.characters;
  $("#lesson").value = spark.lesson;
  const mood = $(`input[name="mood"][value="${spark.mood}"]`);
  const shortLength = $('input[name="minutes"][value="3"]');
  if (mood) mood.checked = true;
  if (shortLength) shortLength.checked = true;
  if ($("#parent-confirm")) $("#parent-confirm").checked = false;
  $$("[data-story-spark]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.storySpark === sparkName));
  });
  const ideasDisclosure = $("#create-ideas-disclosure");
  if (ideasDisclosure) ideasDisclosure.open = false;
  const moreOptions = $("#create-more-options");
  if (moreOptions && (spark.characters || spark.lesson)) moreOptions.open = true;
  setStatus(
    $("#form-status"),
    `${spark.label || "Starting point"} idea ready. Add a nickname if you want, review the details, then confirm you are the parent or guardian.`
  );
  trackPilotEvent("onboarding_recipe_used");
  $("#nickname").focus();
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

const ALLOWED_INVITE_AGES = ["1-2", "2-3", "4-5", "6-7", "8-10"];
const INVITE_AGE_LABELS = {
  "1-2": "1–2 years",
  "2-3": "2–3 years",
  "4-5": "4–5 years",
  "6-7": "6–7 years",
  "8-10": "8–10 years",
};

function parseLandingPresetParams(search, validSparkIds = Object.keys(firstStorySparks)) {
  const params = new URLSearchParams(typeof search === "string" ? search : "");
  const rawAge = (params.get("age") || "").trim();
  const rawSpark = (params.get("spark") || "").trim();
  const age = ALLOWED_INVITE_AGES.includes(rawAge) ? rawAge : "";
  const spark = Array.isArray(validSparkIds) && validSparkIds.includes(rawSpark) ? rawSpark : "";
  return { age, spark };
}

function buildParentInviteUrl(
  { origin = window.location.origin, age = "", spark = "" } = {},
  validSparkIds = Object.keys(firstStorySparks)
) {
  const base = new URL("/", origin);
  const safeAge = typeof age === "string" && ALLOWED_INVITE_AGES.includes(age.trim()) ? age.trim() : "";
  const safeSpark =
    typeof spark === "string" && Array.isArray(validSparkIds) && validSparkIds.includes(spark.trim())
      ? spark.trim()
      : "";
  if (safeAge) base.searchParams.set("age", safeAge);
  if (safeSpark) base.searchParams.set("spark", safeSpark);
  return base.toString();
}

function buildParentInviteMessage(
  { origin = window.location.origin, age = "", spark = "" } = {},
  validSparkIds = Object.keys(firstStorySparks)
) {
  const url = buildParentInviteUrl({ origin, age, spark }, validSparkIds);
  const safeAge = typeof age === "string" && ALLOWED_INVITE_AGES.includes(age.trim()) ? age.trim() : "";
  const shareText = safeAge
    ? `We’ve been making personalized watercolor bedtime stories on Storybox Studio—here’s a link set up for ${INVITE_AGE_LABELS[safeAge]}:`
    : "We’ve been making personalized watercolor bedtime stories on Storybox Studio—try making a story together here:";
  return {
    title: "Storybox Studio",
    url,
    shareText,
    text: `${shareText} ${url}`,
  };
}

function applyLandingPresetParams(search = window.location.search) {
  const { age, spark } = parseLandingPresetParams(search);
  if (!age && !spark) return false;
  invitedAgePreset = age;
  if (!$('.view[data-view="create"]')?.classList.contains("active")) {
    showView("create");
  }
  if (spark) {
    applyFirstStorySpark(spark);
    if (age && $("#age")) {
      $("#age").value = age;
      setStatus(
        $("#form-status"),
        `${firstStorySparks[spark].label || "Starting point"} spark ready for ${INVITE_AGE_LABELS[age]}. Add a nickname if you want, review the details, then confirm you are the parent or guardian.`
      );
    }
  } else if (age && $("#age")) {
    $("#age").value = age;
    setStatus(
      $("#form-status"),
      `Age preset ready (${INVITE_AGE_LABELS[age]}). Pick a spark or enter your own idea, then confirm you are the parent or guardian.`
    );
  }
  if ($("#parent-confirm")) $("#parent-confirm").checked = false;
  return true;
}

async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.className = "offscreen-copy-buffer";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) throw new Error("Copy failed");
}

function initParentInviteControl() {
  const ageSelect = $("#parent-invite-age");
  const copyBtn = $("#copy-parent-invite-btn");
  const shareBtn = $("#share-parent-invite-btn");
  const statusEl = $("#parent-invite-status");
  if (!ageSelect || !copyBtn) return;

  if (shareBtn && typeof navigator.share === "function") {
    shareBtn.classList.remove("hidden");
  }

  copyBtn.addEventListener("click", async () => {
    const invite = buildParentInviteMessage({
      origin: window.location.origin,
      age: ageSelect.value,
    });
    try {
      await copyTextToClipboard(invite.text);
      setStatus(statusEl, `Copied invite link (${invite.url}). Ready to paste in a message.`);
    } catch {
      setStatus(statusEl, `Share this clean link: ${invite.url}`);
    }
  });

  shareBtn?.addEventListener("click", async () => {
    const invite = buildParentInviteMessage({
      origin: window.location.origin,
      age: ageSelect.value,
    });
    try {
      await navigator.share({
        title: invite.title,
        text: invite.shareText,
        url: invite.url,
      });
      setStatus(statusEl, "Invite ready to send.");
    } catch (err) {
      if (err?.name === "AbortError") return;
      try {
        await copyTextToClipboard(invite.text);
        setStatus(statusEl, `Copied invite link (${invite.url}). Ready to paste in a message.`);
      } catch {
        setStatus(statusEl, `Share this clean link: ${invite.url}`);
      }
    }
  });
}

function showView(name) {
  if (name === "factory" && !state.youtubeFactoryAdmin) {
    name = "create";
  }
  if (storyCircleState.open) closeStoryCircle({ restoreFocus: false });
  $$(".view").forEach((view) => view.classList.toggle("active", view.dataset.view === name));
  $$("[data-view-link]").forEach((link) => link.classList.toggle("active", link.dataset.viewLink === name));
  if (name === "characters") {
    renderCharacterStage();
    renderCharactersGallery();
  }
  if (name === "learn") loadLearnCatalog();
  if (name === "library") renderLibrary();
  if (name === "factory") loadYouTubeFactoryCatalog();
  if (name === "create") trackPilotEvent("create_opened");
  else stopStoryCircleSpeech();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$("[data-view-link]").forEach((link) => link.addEventListener("click", () => showView(link.dataset.viewLink)));
$$("[data-go-create]").forEach((button) => button.addEventListener("click", () => showView("create")));
$$("[data-story-spark]").forEach((button) => {
  button.setAttribute("aria-pressed", "false");
  button.addEventListener("click", () => applyFirstStorySpark(button.dataset.storySpark));
});
$("#age")?.addEventListener("change", () => {
  invitedAgePreset = "";
});

function setStatus(element, message, loading = false) {
  element.textContent = message;
  element.classList.toggle("loading", loading);
}

const writingStages = [
  ["Planning an original story…", "Building the characters, setting, and gentle story arc for your review."],
  ["Writing the opening…", "Giving the adventure a clear beginning."],
  ["Building the adventure…", "Connecting each chapter while keeping the cast consistent."],
  ["Finishing the draft…", "Bringing the story home for your review."],
];

function showWritingStage(index, complete = false) {
  const safeIndex = Math.min(index, writingStages.length - 1);
  const stage = writingStages[safeIndex];
  $("#creation-studio-title").textContent = stage[0];
  $("#creation-studio-detail").textContent = stage[1];
  $$("#creation-studio .studio-steps span").forEach((step, stepIndex) => {
    step.classList.toggle("active", complete || stepIndex < safeIndex);
    step.classList.toggle("current", !complete && stepIndex === safeIndex);
  });
  $("#generation-progress")?.setAttribute("aria-valuenow", String(complete ? writingStages.length : safeIndex));
  setStatus($("#form-status"), `${stage[0]} ${stage[1]}`, true);
}

function startWritingStudio() {
  if (writingStudioTimer) window.clearInterval(writingStudioTimer);
  const studio = $("#creation-studio");
  studio.hidden = false;
  studio.setAttribute("aria-hidden", "false");
  $("#generation-recovery").hidden = true;
  showWritingStage(0);
  $("#generate-button span:first-child").textContent = "Creating your story…";
}

function stopWritingStudio() {
  if (writingStudioTimer) {
    window.clearInterval(writingStudioTimer);
    writingStudioTimer = null;
  }
  $("#creation-studio").hidden = true;
  $("#creation-studio").setAttribute("aria-hidden", "true");
  $("#generate-button span:first-child").textContent = "Create their story";
}

function preferencePayload(form = new FormData($("#story-form"))) {
  return {
    nickname: String(form.get("nickname") || ""),
    age: String(form.get("age") || ""),
    interests: String(form.get("interests") || ""),
    characters: String(form.get("characters") || ""),
    lesson: String(form.get("lesson") || ""),
    mood: String(form.get("mood") || "gentle adventure"),
    minutes: Number(form.get("minutes") || 5),
  };
}

function syncCreateMoreOptionsDisclosure() {
  const moreOptions = $("#create-more-options");
  if (!moreOptions) return;
  const hasOptionalValues = Boolean(
    state.selectedCharacterIds.size > 0 ||
    String($("#characters")?.value || "").trim() ||
    String($("#lesson")?.value || "").trim()
  );
  if (hasOptionalValues) moreOptions.open = true;
}

function applyPreferences(preferences) {
  if (!preferences) return;
  $("#nickname").value = preferences.nickname || "";
  $("#age").value = preferences.age || "";
  $("#interests").value = preferences.interests || "";
  $("#characters").value = preferences.characters || "";
  $("#lesson").value = preferences.lesson || "";
  const mood = $(`input[name="mood"][value="${CSS.escape(preferences.mood || "")}"]`);
  const minutes = $(`input[name="minutes"][value="${CSS.escape(String(preferences.minutes || ""))}"]`);
  if (mood) mood.checked = true;
  if (minutes) minutes.checked = true;
  state.preferences = preferences;
  syncCreateMoreOptionsDisclosure();
  $("#saved-preferences-panel").hidden = false;
}

function clearPreferenceFields() {
  $("#nickname").value = "";
  $("#age").value = "";
  $("#interests").value = "";
  $("#characters").value = "";
  $("#lesson").value = "";
  $('input[name="mood"][value="gentle adventure"]').checked = true;
  $('input[name="minutes"][value="5"]').checked = true;
}

function loadDevicePreferences() {
  try {
    const preferences = JSON.parse(localStorage.getItem(DEVICE_PREFERENCES_KEY) || "null");
    if (preferences) applyPreferences(preferences);
  } catch {
    localStorage.removeItem(DEVICE_PREFERENCES_KEY);
  }
}

async function savePreferences(preferences, { cloud = Boolean(state.account) } = {}) {
  state.preferences = preferences;
  $("#saved-preferences-panel").hidden = false;
  if (!state.account) {
    localStorage.setItem(DEVICE_PREFERENCES_KEY, JSON.stringify(preferences));
    return;
  }
  if (!cloud) return;
  const response = await fetch("/api/preferences", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ preferences }),
  });
  if (!response.ok) throw new Error("Your story was created, but the family preferences could not be saved.");
  const result = await response.json();
  state.preferences = result.preferences;
}

async function loadCloudPreferences() {
  let devicePreferences = null;
  try {
    devicePreferences = JSON.parse(localStorage.getItem(DEVICE_PREFERENCES_KEY) || "null");
  } catch {
    localStorage.removeItem(DEVICE_PREFERENCES_KEY);
  }
  state.preferences = null;
  $("#saved-preferences-panel").hidden = true;
  clearPreferenceFields();
  const response = await fetch("/api/preferences");
  if (!response.ok) {
    if (devicePreferences) applyPreferences(devicePreferences);
    return;
  }
  const result = await response.json();
  if (result.preferences) applyPreferences(result.preferences);
  else if (devicePreferences) applyPreferences(devicePreferences);
}

function getStories() {
  try {
    return JSON.parse(localStorage.getItem("storybox-stories") || "[]");
  } catch {
    return [];
  }
}

function getVisibleStories() {
  return getStories().flatMap((story) => {
    const canShowCloudStory =
      story._cloudOnly !== true ||
      (state.account && state.cloudOwner && story._cloudOwner === state.cloudOwner);
    if (canShowCloudStory) return [story];
    return story._deviceCopy ? [story._deviceCopy] : [];
  });
}

function saveDraft(story) {
  const owner = state.account && state.cloudOwner ? state.cloudOwner : "device";
  localStorage.setItem("storybox-draft", JSON.stringify({ ...story, _draftOwner: owner }));
  return story;
}

function getDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem("storybox-draft") || "null");
    if (!draft) return null;
    const owner = state.account && state.cloudOwner ? state.cloudOwner : "device";
    return draft._draftOwner === owner ? draft : null;
  } catch {
    localStorage.removeItem("storybox-draft");
    return null;
  }
}

function persistDraftEdits() {
  if (!state.currentStory || state.currentStory.approved) return;
  try {
    saveDraft(state.currentStory);
  } catch {
    setStatus($("#approval-status"), "Changes are visible, but this browser could not save them for later.");
  }
}

function saveStory(story) {
  const savedStory = { ...story, updatedAt: new Date().toISOString() };
  if (story._cloudOnly === true) {
    const {
      _cloudOnly,
      _cloudOwner,
      _deviceCopy,
      ...deviceCopy
    } = savedStory;
    savedStory._deviceCopy = deviceCopy;
  }
  const stories = getStories().filter((item) => item.id !== savedStory.id);
  stories.unshift(savedStory);
  const retainedStories = stories.slice(0, 20);
  localStorage.setItem("storybox-stories", JSON.stringify(retainedStories));
  stories.slice(20).forEach((evictedStory) => {
    deleteLocalStoryAudio(evictedStory.id).catch(() => {});
    deleteLocalStoryIllustrations(evictedStory.id).catch(() => {});
    const isSyncedCloudStory =
      evictedStory._cloudOnly === true ||
      state.cloudStories.has(evictedStory.id) ||
      state.cloudStoryIds.has(evictedStory.id);
    if (!isSyncedCloudStory) {
      saveLocalPdfDedication(evictedStory.id, "");
      const familyApi = getFamilyVoiceApi();
      if (familyApi) {
        familyApi.deleteFamilyVoice(evictedStory.id).catch(() => {});
        familyApi.setStoryVoicePreference(evictedStory.id, "");
      }
    }
  });
  return savedStory;
}

async function saveCloudStory(story) {
  if (!state.account) return false;
  const response = await fetch("/api/library", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ story }),
  });
  if (!response.ok) {
    const error = new Error("The story could not be saved to your family library.");
    error.status = response.status;
    throw error;
  }
  const result = await response.json();
  return result.story;
}

async function deleteCloudStory(storyId) {
  if (!state.account) return;
  const response = await fetch(`/api/library?id=${encodeURIComponent(storyId)}`, { method: "DELETE" });
  if (!response.ok) throw new Error("The story could not be deleted from your family library.");
}

async function deleteCloudAudio(storyId) {
  if (!state.account) return;
  await fetch(`/api/library-audio?id=${encodeURIComponent(storyId)}`, { method: "DELETE" });
}

async function uploadCloudAudio(story, blob) {
  if (!state.account || !blob || !story?.approvalToken) return false;
  const chunkSize = 3 * 1024 * 1024;
  const total = Math.ceil(blob.size / chunkSize);
  if (total < 1 || total > 16) throw new Error("This audio file is too large to sync.");
  for (let part = 0; part < total; part += 1) {
    const response = await fetch(
      `/api/library-audio?id=${encodeURIComponent(story.id)}&part=${part}&total=${total}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/octet-stream",
          "X-Storybox-Approval": story.approvalToken,
        },
        body: blob.slice(part * chunkSize, Math.min(blob.size, (part + 1) * chunkSize)),
      }
    );
    if (!response.ok) throw new Error("The audio could not be added to your family library.");
  }
  const finish = await fetch(
    `/api/library-audio?id=${encodeURIComponent(story.id)}&part=finish&total=${total}`,
    {
      method: "POST",
      headers: { "X-Storybox-Approval": story.approvalToken },
    }
  );
  if (!finish.ok) throw new Error("The audio could not be added to your family library.");
  return true;
}

async function getStoryAudio(storyId) {
  const localBlob = await getLocalStoryAudio(storyId);
  if (localBlob || !state.account) return localBlob;
  const response = await fetch(`/api/library-audio?id=${encodeURIComponent(storyId)}`);
  if (!response.ok) return null;
  const cloudBlob = await response.blob();
  await saveLocalStoryAudio(storyId, cloudBlob).catch(() => {});
  return cloudBlob;
}

async function deleteStoryAudio(storyId, cloud = false) {
  await deleteLocalStoryAudio(storyId).catch(() => {});
  if (cloud) await deleteCloudAudio(storyId).catch(() => {});
}

function hasSameStoryContent(left, right) {
  return Boolean(left && right)
    && left.id === right.id
    && left.title === right.title
    && (left.visual_bible || "") === (right.visual_bible || "")
    && JSON.stringify(left.learning_guide || null) === JSON.stringify(right.learning_guide || null)
    && JSON.stringify(left.chapters) === JSON.stringify(right.chapters);
}

function isSameApprovedStory(left, right) {
  return hasSameStoryContent(left, right)
    && left.approved === true
    && left.approvalToken === right.approvalToken;
}

function feedbackStorageKey(storyId) {
  return `storybox-feedback-${storyId}`;
}

function feedbackNoteStorageKey(storyId) {
  return `storybox-feedback-note-${storyId}`;
}

function getStoryFeedback(storyId) {
  if (storyFeedbackResponses.has(storyId)) return storyFeedbackResponses.get(storyId);
  try {
    return localStorage.getItem(feedbackStorageKey(storyId)) || "";
  } catch {
    return "";
  }
}

function hasSentStoryFeedbackNote(storyId) {
  if (storyFeedbackNotesSent.has(storyId)) return true;
  try {
    return localStorage.getItem(feedbackNoteStorageKey(storyId)) === "1";
  } catch {
    return false;
  }
}

function updateFirstStorySteps(story = state.currentStory) {
  const activeStep = story?.approved ? "keep" : story ? "review" : "spark";
  $$("[data-first-story-step]").forEach((step) => {
    const active = step.dataset.firstStoryStep === activeStep;
    step.classList.toggle("active", active);
    if (active) step.setAttribute("aria-current", "step");
    else step.removeAttribute("aria-current");
  });
}

function renderStoryFeedback(story = state.currentStory) {
  const panel = $("#story-feedback");
  if (!panel) return;
  const visible = Boolean(story?.approved);
  panel.classList.toggle("hidden", !visible);
  const noteInput = $("#story-feedback-note");
  if (!visible) {
    feedbackNoteStoryId = "";
    if (noteInput) noteInput.value = "";
    return;
  }
  const feedback = getStoryFeedback(story.id);
  const noteSent = hasSentStoryFeedbackNote(story.id);
  $$("#story-feedback [data-story-feedback]").forEach((button) => {
    button.hidden = Boolean(feedback);
  });
  const noteForm = $("#story-feedback-note-form");
  const noteCount = $("#story-feedback-note-count");
  if (noteForm) {
    const showNoteForm = Boolean(feedback) && !noteSent;
    noteForm.classList.toggle("hidden", !showNoteForm);
    if ((!showNoteForm || feedbackNoteStoryId !== story.id) && noteInput) {
      noteInput.value = "";
    }
    if (noteCount) {
      noteCount.textContent = `${String(noteInput?.value || "").length} / 500`;
    }
    feedbackNoteStoryId = story.id;
  }
  setStatus(
    $("#story-feedback-status"),
    feedback && noteSent
      ? "Thank you. Your anonymous feedback and note were recorded."
      : feedback
        ? "Thank you. Your anonymous feedback was recorded. You can add an optional note below."
        : ""
  );
}

function renderApproval(message, loading = false) {
  const story = state.currentStory;
  const approved = story?.approved;
  $("#story-state").textContent = approved ? "Approved by parent" : "Draft · Ready for parent review";
  const approveButton = $("#approve-button");
  const audioUnavailable = Boolean(state.config && state.config.audioEnabled === false);
  const illustrationsUnavailable = state.config?.illustrationsEnabled !== true;
  approveButton.textContent =
    !audioUnavailable || !illustrationsUnavailable
      ? "Approve story & create book"
      : "Approve story";
  approveButton.classList.toggle("primary-button", !approved);
  approveButton.classList.toggle("secondary-button", Boolean(approved));
  approveButton.disabled = !story || state.generating || approved || state.approvingStory === story;
  $("#discard-draft-button").classList.toggle("hidden", !story || approved);
  $("#discard-draft-button").disabled = state.generating || Boolean(state.approvingStory);
  $("#narrate-button").disabled = !approved || audioUnavailable || state.generating || Boolean(state.approvingStory) || state.narratingStory?.id === story?.id;
  if (approved && audioUnavailable && !state.audioUrl) {
    setStatus($("#audio-status"), "Audio narration is not enabled on this preview yet.");
  }
  $("#illustrate-button").disabled =
    !approved ||
    illustrationsUnavailable ||
    state.generating ||
    Boolean(state.approvingStory) ||
    state.illustratingStory?.id === story?.id;
  $("#print-book-button")?.classList.toggle("hidden", !approved);
  if (approved && illustrationsUnavailable && !story?.hasIllustrations) {
    setStatus($("#illustration-status"), "Story illustrations are not enabled on this preview yet.");
  }
  if (message !== undefined) {
    setStatus($("#approval-status"), message, loading);
  } else if (
    state.autoMedia &&
    state.autoMedia.storyId === story?.id &&
    state.narratingStory?.id !== story.id &&
    state.illustratingStory?.id !== story.id
  ) {
    const { audio, illustrations } = state.autoMedia;
    state.autoMedia = null;
    const missing = [
      audio && !story.hasAudio ? "narration" : "",
      illustrations && !story.hasIllustrations ? "illustrations" : "",
    ].filter(Boolean);
    setStatus(
      $("#approval-status"),
      missing.length
        ? `Approved. Retry ${missing.join(" or ")} below if needed.`
        : "Approved and ready below.",
      false
    );
  }
  updateFirstStorySteps(story);
  renderStoryFeedback(story);
  renderFamilyVoicePanel(story);
  renderMoviePilotStudio(story).catch(() => {});
}

function startApprovedStoryMedia(story) {
  if (!isSameApprovedStory(state.currentStory, story)) return;
  const createAudio = !story.hasAudio && state.config?.audioEnabled !== false;
  const createIllustrations = !story.hasIllustrations && state.config?.illustrationsEnabled === true;
  const media = [
    createAudio ? "narration" : "",
    createIllustrations ? "watercolor storybook" : "",
  ].filter(Boolean);
  if (!media.length) return;
  state.autoMedia = { storyId: story.id, audio: createAudio, illustrations: createIllustrations };
  setStatus(
    $("#approval-status"),
    `Approved. Creating ${media.join(" and ")} automatically…`,
    true
  );
  if (createAudio) $("#narrate-button").click();
  if (createIllustrations) $("#illustrate-button").click();
}

async function restoreApprovedStoryMedia(story) {
  if (!isSameApprovedStory(state.currentStory, story)) return;
  if (story.hasAudio && !state.audioUrl) {
    const blob = await getStoryAudio(story.id).catch(() => null);
    if (blob && isSameApprovedStory(state.currentStory, story)) {
      showAudio(blob, state.currentStory, "Saved audio is ready to play or download.");
    }
  }
  if (story.hasIllustrations && isSameApprovedStory(state.currentStory, story)) {
    const count = await renderPreviewIllustrations(state.currentStory).catch(() => 0);
    if (count > 0 && isSameApprovedStory(state.currentStory, story)) {
      setStatus($("#illustration-status"), `${count} watercolor scene${count === 1 ? "" : "s"} saved for this storybook.`);
    }
  }
}

function clearPreviewIllustrations() {
  previewIllustrationUrls.forEach((url) => URL.revokeObjectURL(url));
  previewIllustrationUrls.clear();
  const strip = $("#illustration-strip");
  strip.innerHTML = "";
  strip.classList.add("hidden");
  $("#watch-storybook-button").classList.add("hidden");
  setStatus($("#illustration-status"), "");
}

async function renderPreviewIllustrations(story) {
  const renderId = ++previewIllustrationRenderId;
  previewIllustrationUrls.forEach((url) => URL.revokeObjectURL(url));
  previewIllustrationUrls.clear();
  const strip = $("#illustration-strip");
  strip.innerHTML = "";
  const painting = state.illustratingStory?.id === story?.id;
  const { layout, spreads } = painting
    ? { layout: "spreads", spreads: buildStorySpreads(story?.chapters || []) }
    : getStoryDisplaySpreads(story);
  if (!story || !spreads.length) {
    strip.classList.add("hidden");
    $("#watch-storybook-button").classList.add("hidden");
    return 0;
  }
  const blobs = await getStoryIllustrations(story.id, spreads.length, layout);
  if (renderId !== previewIllustrationRenderId || state.currentStory?.id !== story.id) return 0;
  const paintedCount = blobs.filter(Boolean).length;
  if (!paintedCount && !painting) {
    strip.classList.add("hidden");
    $("#watch-storybook-button").classList.add("hidden");
    return 0;
  }
  blobs.forEach((blob, index) => {
    const spread = spreads[index];
    if (!blob) {
      if (painting) {
        const placeholder = document.createElement("div");
        placeholder.className = "painting-placeholder";
        placeholder.setAttribute("aria-label", `Painting scene ${index + 1}`);
        const label = document.createElement("span");
        label.textContent = `Painting scene ${index + 1}…`;
        placeholder.append(label);
        strip.append(placeholder);
      }
      return;
    }
    const url = URL.createObjectURL(blob);
    previewIllustrationUrls.add(url);
    const tile = document.createElement("button");
    tile.type = "button";
    tile.setAttribute("aria-label", `Open book from scene ${index + 1}`);
    tile.addEventListener("click", () =>
      openStorybookModal(state.currentStory || story, index, tile, { preferMovie: false })
    );
    tile.className = "illustration-thumb";
    const img = document.createElement("img");
    img.src = url;
    img.alt = `Scene ${index + 1}: ${spread.chapterTitle} watercolor illustration`;
    const label = document.createElement("span");
    label.textContent = `${index + 1}. Ch. ${spread.chapterIndex + 1} · ${spread.chapterTitle}`;
    const excerpt = document.createElement("small");
    excerpt.className = "illustration-excerpt";
    excerpt.textContent = spread.text.length > 105 ? `${spread.text.slice(0, 102).trim()}…` : spread.text;
    tile.append(img, label, excerpt);
    strip.append(tile);
  });
  strip.classList.remove("hidden");
  const complete = paintedCount === spreads.length;
  $("#watch-storybook-button").classList.toggle("hidden", !complete);
  renderMoviePilotStudio(story).catch(() => {});
  return paintedCount;
}

async function renderMoviePilotStudio(story = state.currentStory) {
  const box = $("#movie-pilot-box");
  if (!box) return;
  const badge = $("#movie-pilot-badge");
  const signinLink = $("#movie-signin-link");
  const createBtn = $("#create-movie-button");
  const buyCreditsBtn = $("#buy-movie-credits-button");
  const approveBtn = $("#approve-movie-button");
  const watchBtn = $("#watch-movie-button");
  const downloadBtn = $("#download-movie-button");
  const shareBtn = $("#share-movie-button");
  const pilot = state.moviePilot;
  const storyDigest = story?.id ? storyContentDigest(story) : "";
  const hasPendingMovieJob = Boolean(
    story?.id &&
      Object.values(readPendingMovieJobs()).some(
        (item) =>
          item?.storyId === story.id &&
          item?.contentDigest === storyDigest &&
          (!state.account || !item?.accountOwner || item.accountOwner === state.cloudOwner) &&
          typeof item?.jobToken === "string" &&
          Date.now() - Number(item.savedAt || 0) < 30 * 60 * 1000
      )
  );
  const canBuyCredits = canBuyMovieCredits();
  if (buyCreditsBtn) {
    buyCreditsBtn.classList.toggle("hidden", !canBuyCredits);
    buyCreditsBtn.textContent =
      (pilot?.remainingClips || 0) > 0 ? "Buy more credits" : "Buy movie credits";
  }
  renderMovieCreditPacks();
  const hasMovieAccess = Boolean(
    pilot?.invited ||
      pilot?.unlimited ||
      (pilot?.remainingClips || 0) > 0 ||
      canBuyCredits ||
      story?.hasMovie ||
      story?.movieApproved ||
      hasPendingMovieJob
  );
  box.classList.toggle("hidden", !hasMovieAccess);
  if (!hasMovieAccess) return;
  const busy = state.creatingMovieStory?.id === story?.id;
  updateMovieProgressCard();

  badge.classList.remove("unlimited");
  if (pilot?.unlimited) {
    badge.textContent = "Unlimited studio access";
    badge.classList.add("unlimited");
  } else if (state.account && pilot && pilot.remainingClips > 0) {
    badge.textContent = `${pilot.remainingClips} movie credit${pilot.remainingClips === 1 ? "" : "s"} left`;
  } else if (canBuyCredits) {
    badge.textContent = "Movie credits";
  } else if (state.account && pilot && !pilot.invited) {
    badge.textContent = "Invite-only pilot";
  } else if (state.account && pilot) {
    badge.textContent = "0 movie credits left";
  } else {
    badge.textContent = "Movie credits";
  }

  const needsSignIn = !state.account && state.config.accountEnabled;
  signinLink.classList.toggle("hidden", !needsSignIn);

  const { layout, spreads } = story ? getStoryDisplaySpreads(story) : { layout: "spreads", spreads: [] };
  const artBlobs =
    story?.approved && story?.hasIllustrations === true && state.illustratingStory?.id !== story.id && spreads.length
      ? await getStoryIllustrations(story.id, spreads.length, layout)
      : [];
  if (story && state.currentStory?.id !== story.id) return;
  const artworkReady = artBlobs.length === spreads.length && artBlobs.length > 0 && artBlobs.every(Boolean);
  if (!story || !story.approved || !artworkReady) {
    createBtn.disabled = true;
    createBtn.textContent = "Create short film";
    approveBtn.classList.add("hidden");
    watchBtn.classList.add("hidden");
    if (downloadBtn) downloadBtn.classList.add("hidden");
    if (shareBtn) shareBtn.classList.add("hidden");
    if (story?.approved && !artworkReady) {
      setStatus(
        $("#movie-status"),
        state.illustratingStory?.id === story.id
          ? "Finishing storybook illustrations above before creating your short film…"
          : "Illustrate the storybook above first to create your short film."
      );
    } else {
      setStatus($("#movie-status"), "");
    }
    return;
  }

  const heroShots = getStoryMovieShots(story, spreads);
  const savedClipRecords = await getStoryMovieClipRecords(story.id, spreads.length, storyContentDigest(story));
  const savedClips = savedClipRecords.map((rec) => rec?.blob || null);
  if (state.currentStory?.id !== story.id) return;
  resumePendingMovieJobs(story).catch(() => {});

  const readyHeroCount = heroShots.filter((idx) => Boolean(savedClips[idx])).length;
  const allHeroReady = heroShots.length > 0 && readyHeroCount === heroShots.length;
  const neededCredits = Math.max(0, heroShots.length - readyHeroCount);
  const hasEnoughCredits = Boolean(
    pilot?.unlimited || (typeof pilot?.remainingClips === "number" && pilot.remainingClips >= (neededCredits || heroShots.length))
  );
  if (buyCreditsBtn && canBuyCredits) {
    buyCreditsBtn.classList.toggle("primary-button", !hasEnoughCredits);
    buyCreditsBtn.classList.toggle("secondary-button", hasEnoughCredits);
  }
  const canGenerate =
    Boolean(state.account) &&
    (Boolean(pilot?.eligible) || canBuyCredits) &&
    state.config.moviePilotEnabled !== false &&
    heroShots.length > 0 &&
    !busy &&
    !state.generating &&
    !state.approvingStory;

  createBtn.disabled = !canGenerate;
  createBtn.textContent = busy
    ? "Generating movie…"
    : readyHeroCount > 0 && !allHeroReady
      ? `Generate remaining ${heroShots.length - readyHeroCount} scene${heroShots.length - readyHeroCount === 1 ? "" : "s"}`
      : allHeroReady
        ? "Regenerate short film"
        : `Generate short film (${heroShots.length} chapter${heroShots.length === 1 ? "" : "s"})`;

  approveBtn.classList.toggle("hidden", !allHeroReady || story.movieApproved === true || busy);
  watchBtn.classList.toggle("hidden", !allHeroReady || busy);
  const canExport = allHeroReady && story.movieApproved === true && !busy;
  const cachedMovieReady = Boolean(getCachedExportedMovieSync(story));
  if (downloadBtn) {
    downloadBtn.classList.toggle("hidden", !allHeroReady || story.movieApproved !== true || busy);
    downloadBtn.disabled = !canExport || (activeMovieExport && activeMovieExportButton !== downloadBtn);
    if (!activeMovieExport) downloadBtn.textContent = "Download film";
  }
  if (shareBtn) {
    shareBtn.classList.toggle("hidden", !allHeroReady || story.movieApproved !== true || busy);
    shareBtn.disabled = !canExport || (activeMovieExport && activeMovieExportButton !== shareBtn);
    if (!activeMovieExport) {
      shareBtn.textContent = cachedMovieReady ? "Tap to share film" : "Share film";
    }
  }
  watchBtn.textContent = story.movieApproved === true ? "Watch film" : "Preview film";

  const revisionBox = $("#movie-revision-box");
  const revisionNotes = $("#movie-revision-notes");
  const revisionTarget = $("#movie-revision-target");
  const reviseBtn = $("#revise-movie-button");
  const canRevise = Boolean(
    story.approved === true &&
      story.hasIllustrations === true &&
      allHeroReady &&
      state.account &&
      pilot?.eligible &&
      !busy
  );
  if (revisionBox) {
    if (revisionBox.dataset.storyId !== story.id) {
      revisionBox.dataset.storyId = story.id;
      if (revisionNotes) revisionNotes.value = "";
      if (revisionTarget) revisionTarget.value = "all";
    }
    revisionBox.classList.toggle("hidden", !canRevise);
    if (canRevise && revisionTarget) {
      const prevVal = revisionTarget.value;
      revisionTarget.innerHTML = "";
      const allOpt = document.createElement("option");
      allOpt.value = "all";
      allOpt.textContent = `All ${heroShots.length} hero scenes`;
      revisionTarget.append(allOpt);
      heroShots.forEach((idx) => {
        const sp = spreads[idx];
        const opt = document.createElement("option");
        opt.value = String(idx);
        opt.textContent = `Scene ${idx + 1}: ${sp?.chapterTitle || `Chapter ${(sp?.chapterIndex || 0) + 1}`}`;
        revisionTarget.append(opt);
      });
      if ([...revisionTarget.options].some((o) => o.value === prevVal)) {
        revisionTarget.value = prevVal;
      }
    }
    if (reviseBtn) reviseBtn.disabled = !canRevise;
  }

  if (!busy && !$("#movie-status").textContent) {
    if (needsSignIn) {
      setStatus(
        $("#movie-status"),
        "Sign in with your parent account to animate your approved hero scenes in the free pilot."
      );
    } else if (state.account && pilot && !pilot.invited) {
      setStatus(
        $("#movie-status"),
        "This parent account is not on the invite-only movie pilot list yet."
      );
    } else if (story.movieApproved === true && allHeroReady) {
      setStatus(
        $("#movie-status"),
        "Hybrid movie approved and saved on this device. Watch it here or from My stories."
      );
    } else if (allHeroReady) {
      setStatus(
        $("#movie-status"),
        "All hero clips are ready. Preview the hybrid movie and approve it to add it to My stories."
      );
    }
  }
}

function getFamilyVoiceApi() {
  return globalThis.StoryboxFamilyVoice || null;
}

function clearAudioElementOnly() {
  $("#audio-result").classList.add("hidden");
  const player = $("#audio-player");
  if (state.audioUrl) {
    player.pause();
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(state.audioUrl);
    state.audioUrl = null;
  }
  $("#download-audio-button").removeAttribute("href");
  $("#download-audio-button").setAttribute("download", "");
}

function clearAudio() {
  clearAudioElementOnly();
  previewAudioState.storyId = state.currentStory?.id || null;
  previewAudioState.aiBlob = null;
  previewAudioState.aiMessage = "";
  previewAudioState.activeSource = null;
  const toggle = $("#preview-voice-toggle");
  if (toggle) toggle.classList.add("hidden");
  setStatus($("#audio-status"), "");
}

function syncPreviewVoicePlayback(story, { aiMessage } = {}) {
  const api = getFamilyVoiceApi();
  if (!story || state.currentStory?.id !== story.id) return;
  if (aiMessage !== undefined) previewAudioState.aiMessage = aiMessage;
  const hasAiAudio = Boolean(previewAudioState.aiBlob && previewAudioState.storyId === story.id);
  const familyRecord = previewAudioState.familyRecord && previewAudioState.familyRecord.storyId === story.id
    ? previewAudioState.familyRecord
    : null;
  const hasFamilyAudio = Boolean(familyRecord?.blob);
  const preferred = api ? api.getStoryVoicePreference(story.id) : "";
  const resolved = api
    ? api.resolveVoiceSource({ preferred, hasAiAudio, hasFamilyAudio })
    : {
        active: hasAiAudio ? "ai" : null,
        showToggle: false,
        canUseAi: hasAiAudio,
        canUseFamily: false,
      };

  const toggle = $("#preview-voice-toggle");
  const aiBtn = $("#preview-voice-ai");
  const familyBtn = $("#preview-voice-family");
  if (toggle && aiBtn && familyBtn) {
    toggle.classList.toggle("hidden", !resolved.showToggle);
    aiBtn.disabled = !resolved.canUseAi;
    familyBtn.disabled = !resolved.canUseFamily;
    aiBtn.setAttribute("aria-pressed", String(resolved.active === "ai"));
    familyBtn.setAttribute("aria-pressed", String(resolved.active === "family"));
    familyBtn.textContent = familyRecord?.readerLabel
      ? `Family voice (${familyRecord.readerLabel})`
      : "Family voice";
  }

  clearAudioElementOnly();
  previewAudioState.activeSource = resolved.active;
  const filename = (story.title || "story").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "story";
  const download = $("#download-audio-button");

  if (resolved.active === "family" && familyRecord?.blob) {
    state.audioUrl = URL.createObjectURL(familyRecord.blob);
    $("#audio-player").src = state.audioUrl;
    const ext = api ? api.fileExtensionForMimeType(familyRecord.mimeType || familyRecord.blob.type) : "webm";
    download.href = state.audioUrl;
    download.download = `${filename}-family-voice.${ext}`;
    download.textContent = "Download family voice";
    $("#audio-result").classList.remove("hidden");
    const readerPart = familyRecord.readerLabel ? ` (${familyRecord.readerLabel})` : "";
    setStatus(
      $("#audio-status"),
      `Playing your private family voice${readerPart}. Saved only on this device.`
    );
  } else if (resolved.active === "ai" && previewAudioState.aiBlob) {
    state.audioUrl = URL.createObjectURL(previewAudioState.aiBlob);
    $("#audio-player").src = state.audioUrl;
    download.href = state.audioUrl;
    download.download = `${filename}.wav`;
    download.textContent = "Download WAV";
    $("#audio-result").classList.remove("hidden");
    setStatus(
      $("#audio-status"),
      previewAudioState.aiMessage || "Ready to listen. Play it here or download the WAV."
    );
  }
}

function showAudio(blob, story, message = "Ready to listen. Play it here or download the WAV.") {
  previewAudioState.storyId = story.id;
  previewAudioState.aiBlob = blob;
  previewAudioState.aiMessage = message;
  syncPreviewVoicePlayback(story, { aiMessage: message });
}

function clearFamilyVoiceDraft() {
  const player = $("#family-voice-draft-player");
  if (player) {
    player.pause();
    player.removeAttribute("src");
    player.load();
  }
  if (familyRecorderUi.draftUrl) {
    URL.revokeObjectURL(familyRecorderUi.draftUrl);
    familyRecorderUi.draftUrl = null;
  }
  familyRecorderUi.draftBlob = null;
  familyRecorderUi.draftDuration = 0;
  familyRecorderUi.draftMimeType = "";
  familyRecorderUi.draftStoryId = null;
}

function cancelFamilyVoiceRecording() {
  if (familyRecorderUi.controller) {
    familyRecorderUi.controller.cancel();
  }
}

function renderFamilyVoicePanel(story = state.currentStory) {
  const api = getFamilyVoiceApi();
  const box = $("#family-voice-box");
  if (!box) return;
  const supported = Boolean(api && api.isRecordingSupported());
  const unsupportedEl = $("#family-voice-unsupported");
  const controlsEl = $("#family-voice-controls");
  const recordBtn = $("#family-voice-record-btn");
  const idleEl = $("#family-voice-idle-actions");
  const liveEl = $("#family-voice-live");
  const draftEl = $("#family-voice-draft");
  const savedEl = $("#family-voice-saved");
  const savedMetaEl = $("#family-voice-saved-meta");
  const pauseBtn = $("#family-voice-pause-btn");
  const dotEl = $("#family-voice-dot");
  const liveStateEl = $("#family-voice-live-state");
  const timerEl = $("#family-voice-timer");
  const readerInput = $("#family-voice-reader");

  if (unsupportedEl) unsupportedEl.classList.toggle("hidden", supported);
  if (controlsEl) controlsEl.classList.toggle("hidden", !supported);
  if (!supported) return;

  const approved = Boolean(story?.approved);
  const busy = Boolean(state.generating || state.approvingStory);
  const recState = familyRecorderUi.controller ? familyRecorderUi.controller.getState() : { status: "idle", elapsedSeconds: 0, canPause: true };
  const isLive = recState.status === "requesting" || recState.status === "recording" || recState.status === "paused";
  const hasDraft = Boolean(familyRecorderUi.draftBlob && story && familyRecorderUi.draftStoryId === story.id);
  const savedRecord = previewAudioState.familyRecord && story && previewAudioState.familyRecord.storyId === story.id
    ? previewAudioState.familyRecord
    : null;

  if (recordBtn) {
    recordBtn.disabled = !approved || busy || isLive;
    recordBtn.textContent = savedRecord ? "Re-record family voice" : "Record family voice";
  }
  if (readerInput) {
    readerInput.disabled = !approved || busy || isLive;
  }

  if (liveEl) liveEl.classList.toggle("hidden", !isLive);
  if (draftEl) draftEl.classList.toggle("hidden", isLive || !hasDraft);
  if (savedEl) savedEl.classList.toggle("hidden", isLive || hasDraft || !savedRecord);
  if (idleEl) idleEl.classList.toggle("hidden", isLive || hasDraft || Boolean(savedRecord));

  if (isLive) {
    const familyDisclosure = $("#family-voice-disclosure");
    if (familyDisclosure && !familyDisclosure.open) familyDisclosure.open = true;
    if (liveStateEl) {
      liveStateEl.textContent =
        recState.status === "requesting"
          ? "Requesting microphone…"
          : recState.status === "paused"
            ? "Paused"
            : "Recording";
    }
    if (dotEl) dotEl.classList.toggle("is-paused", recState.status !== "recording");
    if (timerEl && api) timerEl.textContent = api.formatRecordingTimer(recState.elapsedSeconds);
    if (pauseBtn) {
      pauseBtn.classList.toggle("hidden", recState.status === "requesting" || !recState.canPause);
      pauseBtn.textContent = recState.status === "paused" ? "Resume" : "Pause";
    }
    const stopBtn = $("#family-voice-stop-btn");
    if (stopBtn) stopBtn.disabled = recState.status === "requesting";
  }

  if (savedRecord && savedMetaEl && api) {
    const durationPart = savedRecord.durationSeconds > 0 ? ` · ${api.formatRecordingTimer(savedRecord.durationSeconds)}` : "";
    const readerPart = savedRecord.readerLabel ? ` · ${savedRecord.readerLabel}` : "";
    savedMetaEl.textContent = `Saved on this device${durationPart}${readerPart}`;
  }
}

async function loadStoryFamilyVoiceForPreview(story) {
  const api = getFamilyVoiceApi();
  previewAudioState.familyRecord = null;
  if (!api || !story?.id) {
    renderFamilyVoicePanel(story);
    return;
  }
  try {
    const record = await api.getFamilyVoice(story.id);
    if (state.currentStory?.id !== story.id) return;
    previewAudioState.familyRecord = record || null;
    const readerInput = $("#family-voice-reader");
    if (readerInput && record?.readerLabel && !readerInput.value) {
      readerInput.value = record.readerLabel;
    }
    syncPreviewVoicePlayback(story);
    renderFamilyVoicePanel(story);
  } catch {
    if (state.currentStory?.id === story.id) {
      renderFamilyVoicePanel(story);
    }
  }
}

function invalidateApproval(message) {
  state.currentStory = {
    ...state.currentStory,
    approved: false,
    approvalToken: null,
    hasAudio: false,
    hasIllustrations: false,
    illustrationsApproved: false,
    hasMovie: false,
    movieApproved: false,
  };
  clearAudio();
  clearPreviewIllustrations();
  renderApproval(message);
}

function renderLearningGuide(story) {
  const panel = $("#learning-guide-panel");
  if (!panel) return;
  const guide = story?.learning_guide && typeof story.learning_guide === "object" ? story.learning_guide : null;
  const questions = Array.isArray(guide?.wonder_questions)
    ? guide.wonder_questions.map((q) => String(q || "").trim()).filter(Boolean).slice(0, 3)
    : [];
  const words = Array.isArray(guide?.story_words)
    ? guide.story_words
        .map((item) => ({
          word: String(item?.word || "").trim(),
          meaning: String(item?.meaning || "").trim(),
        }))
        .filter((item) => item.word && item.meaning)
        .slice(0, 3)
    : [];
  const activity = typeof guide?.hands_on_activity === "string" ? guide.hands_on_activity.trim() : "";
  if (!questions.length && !words.length && !activity) {
    panel.classList.add("hidden");
    return;
  }
  panel.classList.remove("hidden");
  const qBlock = $("#learning-guide-questions-block");
  const qList = $("#learning-guide-questions");
  if (qBlock && qList) {
    qBlock.classList.toggle("hidden", !questions.length);
    qList.innerHTML = questions.map((q) => `<li>${escapeHtml(q)}</li>`).join("");
  }
  const wBlock = $("#learning-guide-words-block");
  const wList = $("#learning-guide-words");
  if (wBlock && wList) {
    wBlock.classList.toggle("hidden", !words.length);
    wList.innerHTML = words
      .map((item) => `<dt>${escapeHtml(item.word)}</dt><dd>${escapeHtml(item.meaning)}</dd>`)
      .join("");
  }
  const aBlock = $("#learning-guide-activity-block");
  const aText = $("#learning-guide-activity");
  if (aBlock && aText) {
    aBlock.classList.toggle("hidden", !activity);
    aText.textContent = activity;
  }
  const removeBtn = $("#remove-learning-guide-button");
  if (removeBtn) {
    removeBtn.onclick = () => {
      if (!state.currentStory) return;
      delete state.currentStory.learning_guide;
      renderLearningGuide(state.currentStory);
      invalidateApproval(editedStoryMessage);
      persistDraftEdits();
    };
  }
}

function renderStory(story) {
  const approved = story.approved === true && typeof story.approvalToken === "string" && !!story.approvalToken;
  const switchedStory = state.currentStory?.id !== story.id;
  if (switchedStory) {
    cancelFamilyVoiceRecording();
    clearFamilyVoiceDraft();
    const readerInput = $("#family-voice-reader");
    if (readerInput) readerInput.value = "";
    setStatus($("#family-voice-status"), "");
  }
  state.currentStory = { ...story, approved, approvalToken: approved ? story.approvalToken : null };
  clearAudio();
  clearPreviewIllustrations();
  renderApproval(approved
    ? state.account
      ? "Saved in your private family library."
      : "Saved in My stories on this device."
    : "Review and approve this draft to save it and create audio.");
  $("#empty-preview").classList.add("hidden");
  $("#story-preview").classList.remove("hidden");
  $("#story-title").value = story.title;
  $("#story-summary").textContent = story.summary;
  $("#visual-bible").value = story.visual_bible || "";
  $("#parent-note").textContent = story.parent_note || "Review the full story before creating audio.";
  renderLearningGuide(story);
  $("#visual-bible").oninput = (event) => {
    state.currentStory.visual_bible = event.target.value;
    invalidateApproval(editedStoryMessage);
    persistDraftEdits();
  };
  $("#chapter-list").innerHTML = story.chapters.map((chapter, index) => `
    <article class="chapter open">
      <button type="button" aria-expanded="true">
        <span class="chapter-heading">${index + 1}. ${escapeHtml(chapter.title)}</span>
        <span class="toggle" aria-hidden="true">−</span>
      </button>
      <div class="chapter-editor">
        <label class="story-editor-label" for="chapter-title-${index}">Chapter title</label>
        <input id="chapter-title-${index}" type="text" maxlength="100">
        <label class="story-editor-label" for="chapter-text-${index}">Chapter text</label>
        <textarea id="chapter-text-${index}" maxlength="12000"></textarea>
      </div>
    </article>
  `).join("");

  $$(".chapter button").forEach((button, index) => {
    const heading = button.querySelector(".chapter-heading");
    const title = $(`#chapter-title-${index}`);
    const text = $(`#chapter-text-${index}`);
    title.value = story.chapters[index].title;
    text.value = story.chapters[index].text;

    title.addEventListener("input", () => {
      state.currentStory.chapters[index].title = title.value;
      heading.textContent = `${index + 1}. ${title.value || "Untitled chapter"}`;
      invalidateApproval(editedStoryMessage);
      persistDraftEdits();
    });
    text.addEventListener("input", () => {
      state.currentStory.chapters[index].text = text.value;
      invalidateApproval(editedStoryMessage);
      persistDraftEdits();
    });
    button.addEventListener("click", () => {
      const chapter = button.closest(".chapter");
      const open = chapter.classList.toggle("open");
      button.setAttribute("aria-expanded", String(open));
      button.querySelector(".toggle").textContent = open ? "−" : "+";
    });
  });

  if (story.hasAudio) {
    getStoryAudio(story.id).then((blob) => {
      if (blob && state.currentStory?.id === story.id && state.currentStory.hasAudio) {
        showAudio(blob, state.currentStory, "Saved audio is ready to play or download.");
      }
    }).catch(() => {
      if (state.currentStory?.id === story.id) {
        setStatus($("#audio-status"), "Saved audio could not be opened on this device.");
      }
    });
  }

  loadStoryFamilyVoiceForPreview(state.currentStory);

  if (story.hasIllustrations) {
    renderPreviewIllustrations(story).then((count) => {
      if (count > 0 && state.currentStory?.id === story.id) {
        setStatus($("#illustration-status"), `${count} watercolor scene${count === 1 ? "" : "s"} saved for this storybook.`);
      }
    }).catch(() => {});
  }
}

$("#story-title").addEventListener("input", (event) => {
  state.currentStory.title = event.target.value;
  invalidateApproval(editedStoryMessage);
  persistDraftEdits();
});

$("#age")?.addEventListener("change", (event) => {
  if (event.target.value === "1-2") {
    const shortLength = $('input[name="minutes"][value="3"]');
    if (shortLength) shortLength.checked = true;
  }
});

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Configuration unavailable.");
    state.config = await response.json();
    state.configError = false;
    $("#voice-select").innerHTML = state.config.voices.map((voice) =>
      `<option value="${escapeHtml(voice.id)}">${escapeHtml(voice.id)} · ${escapeHtml(voice.description)}</option>`
    ).join("");
  } catch {
    state.configError = true;
    state.config = {
      voices: [{ id: "Kore", description: "Warm and reassuring" }],
      audioEnabled: false,
      illustrationsEnabled: false,
      accountEnabled: false,
    };
    $("#voice-select").innerHTML = '<option value="Kore">Kore · Warm and reassuring</option>';
  } finally {
    renderApproval();
  }
}

async function accountFingerprint(accountId) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(accountId));
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function removeCloudOnlyStories(keepOwner = null) {
  const stories = getStories();
  const cloudOnlyStories = stories.filter(
    (story) => story._cloudOnly === true && story._cloudOwner !== keepOwner
  );
  if (!cloudOnlyStories.length) return;
  const retainedStories = stories.flatMap((story) =>
    story._cloudOnly === true
      ? story._deviceCopy
        ? [story._deviceCopy]
        : []
      : [story]
  );
  localStorage.setItem(
    "storybox-stories",
    JSON.stringify(retainedStories)
  );
  await Promise.all([
    ...cloudOnlyStories
      .filter((story) => !story._deviceCopy?.hasAudio || !hasSameStoryContent(story, story._deviceCopy))
      .map((story) => deleteLocalStoryAudio(story.id).catch(() => {})),
    ...cloudOnlyStories
      .filter((story) => !story._deviceCopy?.hasIllustrations || !hasSameStoryContent(story, story._deviceCopy))
      .map((story) => deleteLocalStoryIllustrations(story.id).catch(() => {})),
    ...cloudOnlyStories
      .filter((story) => !story._deviceCopy?.hasMovie)
      .map((story) => deleteLocalStoryMovieClips(story.id).catch(() => {})),
  ]);
}

async function mergeCloudStories(cloudStories, cloudOwner) {
  const stories = new Map(getStories().map((story) => [story.id, story]));
  state.cloudStoryIds = new Set(cloudStories.map((story) => story.id));
  state.cloudStories = new Map(cloudStories.map((story) => [story.id, story]));
  const staleAudioIds = [];
  cloudStories.forEach((cloudStory) => {
    const localStory = stories.get(cloudStory.id);
    const localUpdated = localStory?.updatedAt || localStory?.createdAt || "";
    const cloudUpdated = cloudStory.updatedAt || cloudStory.createdAt || "";
    if (!localStory || cloudUpdated >= localUpdated) {
      const sameContent = hasSameStoryContent(localStory, cloudStory);
      const localStarts = Array.isArray(localStory?.chapterAudioStarts) ? localStory.chapterAudioStarts : null;
      const cloudStarts = Array.isArray(cloudStory.chapterAudioStarts) ? cloudStory.chapterAudioStarts : null;
      const timingChanged =
        cloudStory.hasAudio === true &&
        Boolean(cloudStarts) &&
        (!localStarts ||
          localStarts.length !== cloudStarts.length ||
          cloudStarts.some((sec, index) => Math.abs(sec - Number(localStarts[index])) > 0.01));
      if (localStory?.hasAudio && (!sameContent || timingChanged)) staleAudioIds.push(cloudStory.id);
      if (localStory?._cloudOnly === true && !localStory?._deviceCopy && localStory?.hasIllustrations && !sameContent) {
        deleteLocalStoryIllustrations(cloudStory.id).catch(() => {});
      }
      stories.set(cloudStory.id, {
        ...cloudStory,
        _cloudOnly: true,
        _cloudOwner: cloudOwner,
        _deviceCopy: localStory?._cloudOnly ? localStory._deviceCopy : localStory,
        approvalToken: cloudStory.approvalToken || (sameContent ? localStory.approvalToken : null),
        hasAudio: cloudStory.hasAudio === true || (sameContent && localStory?.hasAudio === true),
        chapterAudioStarts:
          cloudStory.chapterAudioStarts || (sameContent ? localStory?.chapterAudioStarts : undefined),
        hasIllustrations: sameContent && localStory?.hasIllustrations === true,
        illustrationLayout: sameContent ? localStory?.illustrationLayout : undefined,
        illustrationsApproved: sameContent && localStory?.illustrationsApproved === true,
        hasMovie: sameContent && localStory?.hasMovie === true,
        movieApproved: sameContent && localStory?.movieApproved === true,
        movieHeroShots: sameContent && Array.isArray(localStory?.movieHeroShots) ? localStory.movieHeroShots : undefined,
        movieTargetMinutes:
          cloudStory.movieTargetMinutes || (sameContent ? localStory?.movieTargetMinutes : undefined),
      });
    }
  });
  const merged = [...stories.values()]
    .sort((left, right) =>
      String(right.updatedAt || right.createdAt).localeCompare(String(left.updatedAt || left.createdAt))
    )
    .slice(0, 20);
  localStorage.setItem("storybox-stories", JSON.stringify(merged));
  await Promise.all(staleAudioIds.map((storyId) => deleteLocalStoryAudio(storyId).catch(() => {})));
}

function renderAccount() {
  const controls = $("#account-controls");
  controls.hidden = !state.config.accountEnabled;
  if (!state.config.accountEnabled) return;
  const signedIn = Boolean(state.account);
  $("#sign-in-link").hidden = signedIn;
  $("#account-name").hidden = !signedIn;
  $("#sign-out-form").hidden = !signedIn;
  $("#cloud-library-panel").classList.toggle("hidden", !signedIn);
  $("#account-name").textContent = signedIn
    ? state.account.firstName || state.account.email
    : "";
  $("#library-description").textContent = signedIn
    ? "Your private family library is available on every device where you sign in."
    : "Approved stories are saved on this device. Sign in as a parent to use them across devices.";
  renderMoviePilotStudio(state.currentStory).catch(() => {});
}

async function loadAccount() {
  state.cloudStoryIds = new Set();
  state.cloudStories = new Map();
  if (!state.config.accountEnabled) {
    if (!state.configError) await removeCloudOnlyStories();
    renderAccount();
    if (state.configError) {
      $("#library-description").textContent =
        "Parent accounts could not be checked. Showing the last stories saved on this device.";
    }
    return;
  }
  let accountError = false;
  try {
    const response = await fetch("/api/account");
    if (!response.ok) throw new Error("Account unavailable.");
    const result = await response.json();
    state.account = result.authenticated ? result.user : null;
    state.moviePilot = result.authenticated ? result.moviePilot || null : null;
    state.youtubeFactoryAdmin = Boolean(result.authenticated && result.youtubeFactoryAdmin);
    if (!state.youtubeFactoryAdmin) {
      state.youtubeFactoryCatalog = null;
    }
    if (state.account) {
      const cloudOwner = await accountFingerprint(state.account.id);
      state.cloudOwner = cloudOwner;
      await removeCloudOnlyStories(cloudOwner);
      const libraryResponse = await fetch("/api/library");
      if (libraryResponse.ok) {
        const library = await libraryResponse.json();
        await removeCloudOnlyStories();
        await mergeCloudStories(library.stories || [], cloudOwner);
      } else {
        $("#cloud-library-status").textContent =
          "The cloud library could not be refreshed. Showing the last copy saved on this device.";
      }
      await loadCloudPreferences();
    } else {
      state.cloudOwner = null;
      state.moviePilot = null;
      state.youtubeFactoryAdmin = false;
      state.youtubeFactoryCatalog = null;
      try {
        const storedDraft = JSON.parse(localStorage.getItem("storybox-draft") || "null");
        if (storedDraft?._draftOwner && storedDraft._draftOwner !== "device") {
          localStorage.removeItem("storybox-draft");
        }
      } catch {
        localStorage.removeItem("storybox-draft");
      }
      try {
        const storedRecovery = JSON.parse(sessionStorage.getItem(GENERATION_RECOVERY_KEY) || "null");
        if (storedRecovery?.owner && storedRecovery.owner !== "device") {
          sessionStorage.removeItem(GENERATION_RECOVERY_KEY);
        }
      } catch {
        sessionStorage.removeItem(GENERATION_RECOVERY_KEY);
      }
      if (state.generationRecovery?.owner && state.generationRecovery.owner !== "device") {
        state.generationRecovery = null;
      }
      await removeCloudOnlyStories();
    }
  } catch {
    accountError = true;
  }
  state.accountLoaded = true;
  renderAccount();
  renderMovieNotifications();
  updateYouTubeFactoryNav();
  if (accountError) {
    $("#library-description").textContent =
      "Parent account and cloud library could not be refreshed. Showing the last stories saved on this device.";
  }
}

$("#sync-device-stories").addEventListener("click", async () => {
  if (!state.account) return;
  const stories = getStories().filter((story) => {
    const cloudStory = state.cloudStories.get(story.id);
    if (!cloudStory) return true;
    if (!hasSameStoryContent(story, cloudStory)) return false;
    const localUpdated = story.updatedAt || story.createdAt || "";
    const cloudUpdated = cloudStory.updatedAt || cloudStory.createdAt || "";
    return localUpdated > cloudUpdated || (story.hasAudio === true && cloudStory.hasAudio !== true);
  });
  const status = $("#cloud-library-status");
  if (!stories.length) {
    status.textContent = "There are no device-only stories to add yet.";
    return;
  }
  if (!window.confirm(`Add ${stories.length} saved ${stories.length === 1 ? "story" : "stories"} from this device to your private family library?`)) return;
  status.textContent = "Adding this device's stories…";
  let added = 0;
  let needsApproval = 0;
  let failed = 0;
  for (const story of stories) {
    try {
      const audio = story.hasAudio ? await getLocalStoryAudio(story.id).catch(() => null) : null;
      let cloudStory = await saveCloudStory({ ...story, hasAudio: false });
      if (audio) await uploadCloudAudio(story, audio);
      cloudStory = await saveCloudStory({ ...story, hasAudio: Boolean(audio) });
      state.cloudStoryIds.add(story.id);
      state.cloudStories.set(story.id, cloudStory);
      added += 1;
    } catch (error) {
      if (error.status === 403) {
        const updatedStories = getStories().map((item) =>
          item.id === story.id
            ? { ...item, approved: false, approvalToken: null }
            : item
        );
        localStorage.setItem("storybox-stories", JSON.stringify(updatedStories));
        if (state.currentStory?.id === story.id) {
          state.currentStory = { ...state.currentStory, approved: false, approvalToken: null };
          renderApproval("Approval expired. Review and approve this story again before adding it.");
        }
        needsApproval += 1;
      } else {
        failed += 1;
      }
    }
  }
  await renderLibrary();
  if (needsApproval) {
    status.textContent = `${added} added. ${needsApproval} ${needsApproval === 1 ? "story needs" : "stories need"} renewed parent approval before syncing.`;
  } else if (failed) {
    status.textContent = `${added} added. ${failed} could not be added; please try again.`;
  } else {
    status.textContent = "This device's stories and saved audio are now in your private family library.";
  }
});

$("#generate-another").addEventListener("click", () => {
  if (!$("#parent-confirm").checked) {
    setStatus($("#form-status"), "Confirm that you are the parent or guardian, then make another story.");
    $("#parent-confirm").focus();
    $("#parent-confirm").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  const firstStoryGuide = $("#first-story-guide");
  if (firstStoryGuide) firstStoryGuide.hidden = true;
  writeGenerationRecovery(null);
  state.repeatSubmission = true;
  $("#story-form").requestSubmit();
});

$("#export-library").addEventListener("click", () => {
  const stories = getStories().map(({
    approvalToken,
    _cloudOnly,
    _deviceCopy,
    _familyPreferences,
    ...story
  }) => story);
  const exportBlob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), stories }, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(exportBlob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "storybox-family-library.json";
  link.click();
  URL.revokeObjectURL(url);
});

$("#delete-cloud-library").addEventListener("click", async () => {
  if (state.generating) {
    $("#cloud-library-status").textContent =
      "Wait for the current story to finish before deleting the cloud library.";
    return;
  }
  if (!state.account || !window.confirm("Delete every cloud story, audio file, synced character, and saved family setup? Copies saved only on this device will remain.")) return;
  const status = $("#cloud-library-status");
  status.textContent = "Deleting cloud library…";
  const response = await fetch("/api/library", { method: "DELETE" });
  if (response.ok) {
    await removeCloudOnlyStories();
    state.cloudStoryIds = new Set();
    state.cloudStories = new Map();
    state.preferences = null;
    $("#saved-preferences-panel").hidden = true;
    clearPreferenceFields();
    state.characters = state.characters.filter((c) => !c.synced);
    state.selectedCharacterIds = new Set(
      [...state.selectedCharacterIds].filter((id) => state.characters.some((c) => c.id === id))
    );
    await renderCreateCastPicker();
    await renderCharactersGallery();
    await renderLibrary();
    status.textContent = "Cloud library, saved family setup, and synced characters deleted. Stories saved on this device remain here.";
  } else {
    status.textContent = "The cloud library could not be deleted. Please try again.";
  }
});

$("#story-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (state.generating) return;
  const form = new FormData(event.currentTarget);
  const button = $("#generate-button");
  const status = $("#form-status");
  const selectedCharacters = getSelectedCastCharacters();
  const castPromptSummary = composeSelectedCharactersPrompt(selectedCharacters, form.get("characters"));
  const castVisualBible = composeSelectedCharactersVisualBible(selectedCharacters);
  const activeSequel = state.pendingSequel;
  const payload = {
    nickname: form.get("nickname"),
    age: form.get("age"),
    interests: form.get("interests"),
    characters: castPromptSummary,
    lesson: form.get("lesson"),
    learning_focus: form.get("learning_focus") || "whole-child",
    mood: form.get("mood"),
    minutes: Number(form.get("minutes")),
    parent_confirmed: $("#parent-confirm").checked,
    ...(activeSequel
      ? {
          series_context: {
            series_title: activeSequel.seriesTitle,
            part_number: activeSequel.partNumber,
            prior_title: activeSequel.priorTitle,
            prior_summary: activeSequel.priorSummary,
            prior_visual_bible: activeSequel.priorVisualBible,
          },
        }
      : {}),
  };
  const pendingDraft = getDraft();
  if (
    pendingDraft &&
    pendingDraft.id !== state.currentStory?.id &&
    !window.confirm("Replace the unfinished draft saved on this device?")
  ) {
    return;
  }
  const payloadSignature = JSON.stringify(payload);
  const recoveryOwner = state.account && state.cloudOwner ? state.cloudOwner : "device";
  const availableRecovery = state.generationRecovery || readGenerationRecovery();
  const recovery =
    availableRecovery?.owner === recoveryOwner &&
    availableRecovery?.payloadSignature === payloadSignature &&
    Date.now() - Number(availableRecovery.savedAt || 0) < 23 * 60 * 60 * 1000
      ? availableRecovery
      : null;
  state.retryingGeneration = false;
  if (!recovery) writeGenerationRecovery(null);
  trackPilotEvent("story_submitted");
  button.disabled = true;
  state.generating = true;
  startWritingStudio();

  try {
    let outline = recovery?.outline;
    if (!outline) {
      setStatus(status, "Planning the story…", true);
      const outlineResponse = await fetch("/api/generate-story", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, stage: payload.minutes === 3 ? undefined : "outline" }),
      });
      if (!outlineResponse.ok) {
        const err = new Error(await readErrorMessage(outlineResponse, "We could not plan that story."));
        err.status = outlineResponse.status;
        throw err;
      }
      outline = await outlineResponse.json();
    }
    showWritingStage(1);
    let result;
    const completeChapters =
      Array.isArray(outline.chapters) &&
      outline.chapters.length > 0 &&
      outline.chapters.every((chapter) => String(chapter?.text || "").trim());
    if (completeChapters) {
      result = outline;
      showWritingStage(3, true);
    } else {
      if (!Array.isArray(outline.chapters) || outline.chapters.length !== 4) {
        throw new Error("The story plan came back incomplete. Please try again.");
      }
      const chapters = recovery?.chapters ? structuredClone(recovery.chapters) : [];
      const reviewNotes = recovery?.reviewNotes ? [...recovery.reviewNotes] : [];
      writeGenerationRecovery({
        owner: recoveryOwner,
        payloadSignature,
        savedAt: Date.now(),
        outline,
        chapters: structuredClone(chapters),
        reviewNotes: [...reviewNotes],
      });
      for (let chapterIndex = chapters.length; chapterIndex < outline.chapters.length; chapterIndex += 1) {
        showWritingStage(chapterIndex < 2 ? 1 : chapterIndex < 3 ? 2 : 3);
        setStatus(status, `Writing chapter ${chapterIndex + 1} of ${outline.chapters.length}…`, true);
        const chapterResponse = await fetch("/api/generate-story", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            stage: "chapter",
            outline,
            outline_token: outline.outline_token,
            chapter_index: chapterIndex,
            prior_chapter_text: chapters.at(-1)?.text?.slice(-1500) || "",
          }),
        });
        if (!chapterResponse.ok) {
          const err = new Error(await readErrorMessage(chapterResponse, `We could not write chapter ${chapterIndex + 1}.`));
          err.status = chapterResponse.status;
          err.resetGenerationRecovery = chapterResponse.status === 400;
          throw err;
        }
        const chapter = await chapterResponse.json();
        chapters.push({ title: chapter.title, text: chapter.text });
        if (chapter.review_note && !/^none[.!]?$/i.test(chapter.review_note.trim())) {
          reviewNotes.push(chapter.review_note.trim().slice(0, 180));
        }
        writeGenerationRecovery({
          owner: recoveryOwner,
          payloadSignature,
          savedAt: Date.now(),
          outline,
          chapters: structuredClone(chapters),
          reviewNotes: [...reviewNotes],
        });
      }
      showWritingStage(3, true);
      result = {
        ...outline,
        chapters,
        parent_note: [String(outline.parent_note || "").slice(0, 250), ...reviewNotes].filter(Boolean).join(" "),
      };
    }
    const storyPreferences = preferencePayload(form);
    const story = {
      ...result,
      visual_bible:
        state.pendingFactoryPresetSignature &&
        state.pendingFactoryPresetSignature === currentFactoryPresetSignature()
          ? state.pendingFactoryVisualBible
          : (() => {
              const sources = [
                { value: castVisualBible, weight: 3 },
                { value: activeSequel?.priorVisualBible, weight: 1 },
                { value: result.visual_bible, weight: 1 },
              ]
                .filter((source) => source.value)
                .map((source) => ({ ...source, value: String(source.value) }));
              const joined = sources.map((source) => source.value).join(" ");
              if (joined.length <= 600) return joined;
              let remaining = 600 - Math.max(0, sources.length - 1);
              const budgets = new Array(sources.length).fill(0);
              const unallocated = new Set(sources.map((_, idx) => idx));
              while (unallocated.size) {
                const weightSum = [...unallocated].reduce((sum, idx) => sum + sources[idx].weight, 0);
                let settled = false;
                for (const idx of [...unallocated]) {
                  const share = Math.floor((remaining * sources[idx].weight) / weightSum);
                  if (sources[idx].value.length <= share) {
                    budgets[idx] = sources[idx].value.length;
                    remaining -= budgets[idx];
                    unallocated.delete(idx);
                    settled = true;
                  }
                }
                if (!settled) {
                  for (const idx of unallocated) {
                    budgets[idx] = Math.max(1, Math.floor((remaining * sources[idx].weight) / weightSum));
                  }
                  break;
                }
              }
              return sources
                .map((source, idx) => clipVisualBibleSource(source.value, budgets[idx]))
                .join(" ")
                .slice(0, 600);
            })(),
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      nickname: payload.nickname || "",
      characterIds: selectedCharacters.map((c) => c.id).slice(0, MAX_SELECTED_CAST_CHARACTERS),
      ...(activeSequel
        ? {
            seriesId: activeSequel.seriesId,
            seriesTitle: activeSequel.seriesTitle,
            partNumber: activeSequel.partNumber,
            parentStoryId: activeSequel.parentStoryId,
          }
        : {}),
      approved: false,
      approvalToken: null,
      hasIllustrations: false,
      _familyPreferences: state.account ? storyPreferences : undefined,
    };
    state.pendingFactoryVisualBible = "";
    state.pendingFactoryPresetSignature = "";
    writeGenerationRecovery(null);
    clearPendingSequel();
    const wasRepeat = state.repeatSubmission;
    state.repeatSubmission = false;
    trackPilotEvent("story_created");
    if (wasRepeat) trackPilotEvent("story_repeated");
    let draftSaved = true;
    try {
      saveDraft(story);
    } catch {
      draftSaved = false;
    }
    renderStory(story);
    try {
      await savePreferences(storyPreferences, { cloud: false });
      setStatus(
        status,
        draftSaved
          ? "Draft ready. Review every chapter, then approve the story."
          : "Draft ready, but this browser could not save it for later. Review and approve it before leaving."
      );
    } catch (error) {
      setStatus(status, `Draft ready, but your family setup was not saved. ${error.message}`);
    }
    if (window.innerWidth < 900) $("#preview-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    if (error?.resetGenerationRecovery) writeGenerationRecovery(null);
    setStatus(status, error.message);
    const rateLimited = error?.status === 429;
    $("#retry-generation").hidden = rateLimited;
    const recoveryCopy = $("#generation-recovery p");
    if (recoveryCopy) {
      recoveryCopy.textContent = rateLimited
        ? state.generationRecovery
          ? "This connection reached the hourly story limit. Your completed chapters are saved here. Wait a little, then press Create their story to continue."
          : "This connection reached the hourly story limit. Your details are still in the form—try again a little later."
        : "Try again now, or adjust the story ingredients first.";
    }
    $("#generation-recovery").hidden = false;
    trackPilotEvent("generation_failed");
  } finally {
    state.generating = false;
    state.retryingGeneration = false;
    state.repeatSubmission = false;
    button.disabled = false;
    stopWritingStudio();
    renderApproval();
  }
});

$("#retry-generation").addEventListener("click", () => {
  $("#generation-recovery").hidden = true;
  state.retryingGeneration = true;
  $("#story-form").requestSubmit();
});

$("#edit-generation-details").addEventListener("click", () => {
  $("#generation-recovery").hidden = true;
  writeGenerationRecovery(null);
  $("#interests").focus();
});

$("#discard-draft-button").addEventListener("click", () => {
  const draft = getDraft();
  if (!draft || draft.id !== state.currentStory?.id || !window.confirm("Discard this unfinished draft?")) return;
  localStorage.removeItem("storybox-draft");
  state.currentStory = null;
  clearAudio();
  clearPreviewIllustrations();
  $("#story-preview").classList.add("hidden");
  $("#empty-preview").classList.remove("hidden");
});

$("#restore-draft-button").addEventListener("click", () => {
  if (!$("#parent-confirm").checked) {
    setStatus($("#form-status"), "Confirm that you are the parent or guardian before restoring the draft.");
    return;
  }
  const draft = getDraft();
  if (!draft) return;
  renderStory(draft);
  $("#restore-draft-button").classList.add("hidden");
  setStatus($("#form-status"), "Unfinished draft restored for parent review.");
});

$("#approve-button").addEventListener("click", async () => {
  const story = state.currentStory;
  if (!story || story.approved || state.generating || state.approvingStory === story) return;
  let approvedForAutomaticMedia = null;
  state.approvingStory = story;
  renderApproval("Approving story…", true);
  try {
    const response = await fetch("/api/approve-story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: story.title,
        chapters: story.chapters,
        visual_bible: story.visual_bible || "",
        ...(story.learning_guide ? { learning_guide: story.learning_guide } : {}),
        parent_confirmed: true,
      }),
    });
    if (!response.ok) {
      const errorMessage = await readErrorMessage(response, "We could not approve the story.");
      if (state.currentStory !== story) return;
      throw new Error(errorMessage);
    }
    const result = await response.json();
    if (state.currentStory !== story) return;
    if (!result.approval_token) throw new Error("We could not approve the story.");
    const savedStory = getStories().find((item) => item.id === story.id);
    const contentChanged = Boolean(savedStory) && !hasSameStoryContent(story, savedStory);
    const spokenTextChanged =
      Boolean(savedStory) &&
      (story.title !== savedStory.title || JSON.stringify(story.chapters) !== JSON.stringify(savedStory.chapters));
    const approvedStory = {
      ...story,
      approved: true,
      approvalToken: result.approval_token,
      hasAudio: hasSameStoryContent(story, savedStory) && savedStory.hasAudio === true,
      hasIllustrations: hasSameStoryContent(story, savedStory) && savedStory.hasIllustrations === true,
      illustrationLayout: hasSameStoryContent(story, savedStory) ? savedStory.illustrationLayout : undefined,
      illustrationsApproved:
        hasSameStoryContent(story, savedStory) && savedStory.illustrationsApproved === true,
    };
    state.currentStory = saveStory(approvedStory);
    approvedForAutomaticMedia = structuredClone(state.currentStory);
    const firstStoryGuide = $("#first-story-guide");
    if (firstStoryGuide) firstStoryGuide.hidden = true;
    if (getDraft()?.id === approvedStory.id) localStorage.removeItem("storybox-draft");
    const approvedForSave = structuredClone(state.currentStory);
    trackPilotEvent("story_approved");
    if (state.account) {
      try {
        await saveCloudStory(approvedForSave);
        let cleanApprovedStory = approvedForSave;
        if (story._familyPreferences) {
          await savePreferences(story._familyPreferences, { cloud: true });
          const { _familyPreferences, ...approvedWithoutSetup } = approvedForSave;
          const currentSavedStory = getStories().find((item) => item.id === approvedForSave.id);
          if (
            currentSavedStory &&
            currentSavedStory.updatedAt === approvedForSave.updatedAt &&
            isSameApprovedStory(currentSavedStory, approvedForSave)
          ) {
            cleanApprovedStory = saveStory(approvedWithoutSetup);
          }
        }
        if (isSameApprovedStory(state.currentStory, approvedForSave)) {
          state.currentStory = cleanApprovedStory;
          renderApproval("Approved and saved in your private family library.");
        }
        state.cloudStoryIds.add(story.id);
      } catch {
        if (isSameApprovedStory(state.currentStory, approvedForSave)) {
          renderApproval("Approved and saved on this device, but the family library could not be updated.");
        }
      }
    } else {
      renderApproval("Approved and saved in My stories on this device.");
    }
    if (contentChanged) {
      await deleteStoryAudio(story.id, true).catch(() => {});
      await deleteLocalStoryIllustrations(story.id).catch(() => {});
      await deleteLocalStoryMovieClips(story.id).catch(() => {});
    }
    if (spokenTextChanged) {
      const familyApi = getFamilyVoiceApi();
      if (familyApi) {
        await familyApi.deleteFamilyVoice(story.id).catch(() => {});
        familyApi.setStoryVoicePreference(story.id, "");
      }
      if (previewAudioState.familyRecord?.storyId === story.id) {
        previewAudioState.familyRecord = null;
      }
    }
  } catch (error) {
    if (state.currentStory === story) renderApproval(error.message);
  } finally {
    if (state.approvingStory === story) state.approvingStory = null;
    renderApproval();
    if (approvedForAutomaticMedia) {
      await restoreApprovedStoryMedia(approvedForAutomaticMedia);
      startApprovedStoryMedia(approvedForAutomaticMedia);
    }
  }
});

$$("[data-story-feedback]").forEach((button) => {
  button.addEventListener("click", async () => {
    const story = state.currentStory;
    const feedback = button.dataset.storyFeedback;
    if (
      !story?.approved ||
      !["positive", "negative"].includes(feedback) ||
      getStoryFeedback(story.id) ||
      button.disabled
    ) {
      return;
    }
    const buttons = $$("#story-feedback [data-story-feedback]");
    buttons.forEach((btn) => {
      btn.disabled = true;
    });
    setStatus($("#story-feedback-status"), "Sending anonymous feedback…", true);
    try {
      const response = await fetch("/api/pilot-metrics", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event: `story_feedback_${feedback}` }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.counted === false) {
        throw new Error("Could not record feedback right now. Please try again.");
      }
      try {
        localStorage.setItem(feedbackStorageKey(story.id), feedback);
      } catch {}
      storyFeedbackResponses.set(story.id, feedback);
      if (state.currentStory?.id === story.id) {
        renderStoryFeedback(story);
        $("#story-feedback-note")?.focus();
      }
    } catch (error) {
      if (state.currentStory?.id === story.id) {
        setStatus(
          $("#story-feedback-status"),
          error?.message || "Could not record feedback right now. Please try again."
        );
      }
    } finally {
      buttons.forEach((btn) => {
        btn.disabled = false;
      });
    }
  });
});

$("#story-feedback-note")?.addEventListener("input", (event) => {
  const countEl = $("#story-feedback-note-count");
  if (countEl) {
    countEl.textContent = `${String(event.currentTarget?.value || "").length} / 500`;
  }
});

$("#story-feedback-note")?.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    $("#story-feedback-note-form")?.requestSubmit();
  }
});

$("#story-feedback-note-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const story = state.currentStory;
  const feedback = story ? getStoryFeedback(story.id) : "";
  const noteInput = $("#story-feedback-note");
  const submitBtn = $("#story-feedback-note-submit");
  if (!story?.approved || !feedback || hasSentStoryFeedbackNote(story.id) || submitBtn?.disabled) {
    return;
  }
  const note = String(noteInput?.value || "")
    .replace(/[\u0000-\u001F\u007F-\u009F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500)
    .trim();
  if (!note) {
    setStatus(
      $("#story-feedback-status"),
      "Add a short note first, or skip—your tap was already saved."
    );
    noteInput?.focus();
    return;
  }
  if (submitBtn) submitBtn.disabled = true;
  setStatus($("#story-feedback-status"), "Sending anonymous note…", true);
  try {
    const response = await fetch("/api/pilot-metrics", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "story_feedback_note", sentiment: feedback, note }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.counted === false) {
      throw new Error(data.error || "Could not send note right now. Please try again.");
    }
    try {
      localStorage.setItem(feedbackNoteStorageKey(story.id), "1");
    } catch {}
    storyFeedbackNotesSent.add(story.id);
    if (noteInput) noteInput.value = "";
    if (state.currentStory?.id === story.id) {
      renderStoryFeedback(story);
      $("#story-feedback-status")?.focus();
    }
  } catch (error) {
    if (state.currentStory?.id === story.id) {
      setStatus(
        $("#story-feedback-status"),
        error?.message || "Could not send note right now. Please try again."
      );
    }
  } finally {
    if (submitBtn) submitBtn.disabled = false;
  }
});

$("#narrate-button").addEventListener("click", async () => {
  const activeStory = state.currentStory;
  if (!activeStory?.approved || state.generating || state.narratingStory?.id === activeStory.id) return;
  const story = structuredClone(activeStory);
  const status = $("#audio-status");
  const voice = $("#voice-select").value;
  state.narratingStory = story;
  clearAudio();
  renderApproval();

  try {
    const narratableIndexes = story.chapters
      .map((chapter, index) => (String(chapter?.text || "").trim() ? index : -1))
      .filter((index) => index >= 0);
    if (!narratableIndexes.length) {
      throw new Error("Add story text before creating audio.");
    }
    const chapterBuffers = [];
    for (let step = 0; step < narratableIndexes.length; step += 1) {
      const chapterIndex = narratableIndexes[step];
      if (!isSameApprovedStory(state.currentStory, story)) return;
      setStatus(
        status,
        `Narrating chapter ${step + 1} of ${narratableIndexes.length}…`,
        true
      );
      const response = await fetch("/api/narrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: story.title,
          chapters: story.chapters,
          visual_bible: story.visual_bible || "",
          ...(story.learning_guide ? { learning_guide: story.learning_guide } : {}),
          approval_token: story.approvalToken,
          voice,
          story_id: story.id,
          chapter_index: chapterIndex,
        }),
      });
      if (!response.ok) {
        const errorMessage = await readErrorMessage(response, "We could not create the audio.");
        if (!isSameApprovedStory(state.currentStory, story)) return;
        if (response.status === 403) {
          invalidateApproval(errorMessage || "Please approve the story again.");
          return;
        }
        throw new Error(errorMessage);
      }
      chapterBuffers.push(await response.arrayBuffer());
    }
    if (!isSameApprovedStory(state.currentStory, story)) return;
    const { blob, chapterStarts: spokenStarts, totalDuration } = stitchWavBuffers(chapterBuffers);
    const spokenByIndex = new Map(narratableIndexes.map((idx, i) => [idx, spokenStarts[i]]));
    let nextStart = totalDuration;
    const chapterStarts = new Array(story.chapters.length);
    for (let idx = story.chapters.length - 1; idx >= 0; idx -= 1) {
      if (spokenByIndex.has(idx)) nextStart = spokenByIndex.get(idx);
      chapterStarts[idx] = nextStart;
    }
    trackPilotEvent("audio_created");
    showAudio(blob, state.currentStory);
    try {
      await saveLocalStoryAudio(story.id, blob);
    } catch {
      if (isSameApprovedStory(state.currentStory, story)) {
        setStatus(status, "Ready to listen and download, but this browser could not save the audio in My stories.");
      }
      return;
    }
    if (!isSameApprovedStory(state.currentStory, story)) {
      const savedStory = getStories().find((item) => item.id === story.id);
      if (isSameApprovedStory(savedStory, story)) {
        const updatedStory = saveStory({ ...savedStory, hasAudio: true, chapterAudioStarts: chapterStarts });
        await saveCloudStory(updatedStory).catch(() => {});
      } else {
        await deleteStoryAudio(story.id, true).catch(() => {});
      }
      return;
    }
    const storyWithAudio = saveStory({
      ...state.currentStory,
      hasAudio: true,
      chapterAudioStarts: chapterStarts,
    });
    state.currentStory = storyWithAudio;
    let message = "Ready to listen. Play it here or from My stories, or download the WAV.";
    if (state.account) {
      try {
        setStatus(status, "Saving narration to your private family library…", true);
        const stillExistsLocally = () => getStories().some((item) => item.id === storyWithAudio.id);
        if (stillExistsLocally() && !state.cloudStoryIds.has(storyWithAudio.id)) {
          await saveCloudStory({ ...storyWithAudio, hasAudio: false });
        }
        if (stillExistsLocally()) {
          await uploadCloudAudio(storyWithAudio, blob);
        }
        if (stillExistsLocally()) {
          await saveCloudStory(storyWithAudio);
          state.cloudStoryIds.add(storyWithAudio.id);
        } else {
          await deleteCloudStory(storyWithAudio.id).catch(() => {});
          state.cloudStoryIds.delete(storyWithAudio.id);
        }
      } catch {
        message = "Ready to listen and saved on this device, but the family library could not be updated.";
      }
    }
    if (isSameApprovedStory(state.currentStory, story)) {
      showAudio(blob, storyWithAudio, message);
    }
  } catch (error) {
    if (state.currentStory?.id === story.id) setStatus(status, error.message);
  } finally {
    if (state.narratingStory?.id === story.id) state.narratingStory = null;
    renderApproval();
  }
});

$("#illustrate-button").addEventListener("click", async () => {
  const activeStory = state.currentStory;
  if (!activeStory?.approved || state.generating || state.illustratingStory?.id === activeStory.id) return;
  const story = structuredClone(activeStory);
  const status = $("#illustration-status");
  state.illustratingStory = story;
  renderApproval();
  await renderPreviewIllustrations(state.currentStory);
  const controller = new AbortController();

  try {
    const spreads = buildStorySpreads(story.chapters);
    const existingRecords = await Promise.all(
      spreads.map((_, index) => getLocalIllustrationRecord(story.id, index, "spreads").catch(() => null))
    );
    const characterReferences = await collectStoryCharacterReferences(story);
    const currentRefSignature = characterReferences.map((r) => `${r.name}:${r.image_data_url.length}`).join("|");
    const isIllustrationTokenFresh = (token) => {
      if (typeof token !== "string" || !token.includes(".")) return false;
      try {
        const [payloadB64] = token.split(".", 2);
        const normalized = payloadB64.replace(/-/g, "+").replace(/_/g, "/");
        const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
        const parsed = JSON.parse(atob(padded));
        const ageSeconds = Math.floor(Date.now() / 1000) - Number(parsed?.iat || 0);
        return Number.isFinite(ageSeconds) && ageSeconds >= -60 && ageSeconds < 60 * 60 * 24 * 29;
      } catch {
        return false;
      }
    };
    const needsMovieToken = Boolean(
      state.config.moviePilotEnabled && (state.moviePilot?.eligible || state.moviePilot?.canPurchaseCredits)
    );
    const needsRefresh = (record) =>
      !record?.blob ||
      (characterReferences.length > 0 && record.referenceSignature !== currentRefSignature) ||
      (needsMovieToken && !isIllustrationTokenFresh(record.illustrationToken));
    const reanchorBook = needsRefresh(existingRecords[0]);
    const shouldPaintSpread = (record, index) => (reanchorBook && index > 0) || needsRefresh(record);
    let painted = existingRecords.filter((record, index) => !shouldPaintSpread(record, index)).length;
    const pending = existingRecords
      .map((record, index) => (shouldPaintSpread(record, index) ? index : null))
      .filter((index) => index !== null);
    let cursor = 0;
    let lockDowngradedCount = 0;
    let styleAnchorDowngradedCount = 0;
    const lockLabel = characterReferences.length
      ? ` · Visual Character Lock (${characterReferences.map((r) => r.name).join(", ")})`
      : "";

    let anchorBlob = !needsRefresh(existingRecords[0]) ? existingRecords[0]?.blob || null : null;
    let styleAnchor = null;

    const paintSpread = async (index, activeStyleAnchor = null) => {
      if (!isSameApprovedStory(state.currentStory, story)) return null;
      const anchorTag = activeStyleAnchor ? " · Style Lock" : "";
      setStatus(
        status,
        index === 0 && pending.length > 1
          ? `Painting Scene 1 of ${spreads.length} to anchor your book's watercolor style${lockLabel}…`
          : `Two watercolor brushes are working · ${painted} of ${spreads.length} scenes ready${lockLabel}${anchorTag}…`,
        true
      );
      const response = await fetch("/api/illustrate-chapter", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          title: story.title,
          chapters: story.chapters,
          visual_bible: story.visual_bible || "",
          ...(story.learning_guide ? { learning_guide: story.learning_guide } : {}),
          spread_index: index,
          approval_token: story.approvalToken,
          ...(characterReferences.length ? { character_references: characterReferences } : {}),
          ...(activeStyleAnchor ? { style_anchor: activeStyleAnchor } : {}),
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        if (!isSameApprovedStory(state.currentStory, story)) return null;
        if (response.status === 403) {
          invalidateApproval(result.error || "Please approve the story again.");
          return null;
        }
        throw new Error(result.error || "We could not paint that chapter illustration.");
      }
      const rawBlob = await response.blob();
      const appliedLockCount = Number(response.headers.get("X-Storybox-Character-Lock-Count") || "0");
      const appliedStyleAnchor = response.headers.get("X-Storybox-Style-Anchor-Applied") === "1";
      if (characterReferences.length > 0 && appliedLockCount === 0) {
        lockDowngradedCount += 1;
      }
      if (activeStyleAnchor && !appliedStyleAnchor) {
        styleAnchorDowngradedCount += 1;
      }
      const provenance = {
        model: response.headers.get("X-Storybox-Image-Model") || "",
        aspectRatio: response.headers.get("X-Storybox-Image-Aspect-Ratio") || "16:9",
        endpoint: response.headers.get("X-Storybox-Image-Endpoint") || "images",
        characterLockCount: appliedLockCount,
        styleAnchorApplied: appliedStyleAnchor,
        referenceHashes: (response.headers.get("X-Storybox-Reference-Hashes") || "").split(",").filter(Boolean),
        referenceSignature: appliedLockCount > 0 ? currentRefSignature : "",
        storyDigest: response.headers.get("X-Storybox-Story-Digest") || "",
        illustrationToken: response.headers.get("X-Storybox-Illustration-Token") || "",
        movieKeyframeBlob: rawBlob,
        prompt: decodeBase64UrlHeader(response.headers.get("X-Storybox-Image-Prompt")),
        inputReview: decodeBase64UrlHeader(response.headers.get("X-Storybox-Input-Review"), true),
        artifactReview: decodeBase64UrlHeader(response.headers.get("X-Storybox-Artifact-Review"), true),
        createdAt: new Date().toISOString(),
      };
      const storedBlob = await compressIllustrationBlob(rawBlob);
      if (!isSameApprovedStory(state.currentStory, story)) return null;
      await saveLocalIllustration(story.id, index, storedBlob, provenance, "spreads");
      state.currentStory = saveStory({
        ...state.currentStory,
        hasIllustrations: true,
        illustrationLayout: "spreads",
        illustrationsApproved: false,
      });
      painted += 1;
      await renderPreviewIllustrations(state.currentStory);
      return { storedBlob, rawBlob };
    };

    if (pending.includes(0)) {
      const firstPainted = await paintSpread(0, null);
      if (!isSameApprovedStory(state.currentStory, story)) return;
      anchorBlob = firstPainted?.storedBlob || firstPainted?.rawBlob || null;
    }

    const remainingPending = pending.filter((index) => index !== 0);
    if (remainingPending.length > 0 && anchorBlob) {
      styleAnchor = await buildStyleAnchorFromBlob(anchorBlob, 0);
    }

    const paintNext = async () => {
      while (cursor < remainingPending.length) {
        const index = remainingPending[cursor];
        cursor += 1;
        if (!isSameApprovedStory(state.currentStory, story)) return;
        await paintSpread(index, styleAnchor);
      }
    };

    const brushCount = Math.min(2, Math.max(1, remainingPending.length));
    if (remainingPending.length > 0) {
      await Promise.all(Array.from({ length: brushCount }, () => paintNext()));
    }
    if (!isSameApprovedStory(state.currentStory, story)) return;
    state.currentStory = saveStory({
      ...state.currentStory,
      hasIllustrations: true,
      illustrationLayout: "spreads",
      illustrationsApproved: true,
    });
    trackPilotEvent("storybook_illustrated");
    await renderPreviewIllustrations(state.currentStory);
    renderLibrary();
    const downgradeNotes = [];
    if (lockDowngradedCount > 0) {
      downgradeNotes.push(
        `${lockDowngradedCount} scene(s) fell back to text-only painting because multimodal portrait lock was temporarily unavailable.`
      );
    }
    if (styleAnchorDowngradedCount > 0) {
      downgradeNotes.push(
        `${styleAnchorDowngradedCount} scene(s) fell back to text-only painting because Spread 1 style lock was temporarily unavailable.`
      );
    }
    const downgradeNote = downgradeNotes.length ? ` Note: ${downgradeNotes.join(" ")}` : "";
    setStatus(
      status,
      `All ${painted} watercolor scenes are ready. Open the book, print a PDF, or create a short film.${downgradeNote}`
    );
  } catch (error) {
    controller.abort();
    if (error.name !== "AbortError" && state.currentStory?.id === story.id) {
      setStatus(status, error.message);
    }
  } finally {
    if (state.illustratingStory?.id === story.id) state.illustratingStory = null;
    if (state.currentStory?.id === story.id) {
      await renderPreviewIllustrations(state.currentStory);
    }
    renderApproval();
  }
});

$("#print-book-button")?.addEventListener("click", (event) => {
  if (!state.currentStory || state.currentStory.approved !== true) return;
  printStorybookPdf(state.currentStory, {
    statusEl: $("#illustration-status"),
    buttonEl: event.currentTarget,
  });
});

$("#watch-storybook-button").addEventListener("click", (event) => {
  if (state.currentStory) openStorybookModal(state.currentStory, 0, event.currentTarget, { preferMovie: false });
});

const activeMoviePolls = new Set();

async function pollMovieJobToCompletion(story, spreadIndex, jobToken, directorNotes = "", bridged = false) {
  const key = `${story.id}:${spreadIndex}`;
  if (activeMoviePolls.has(key)) return null;
  activeMoviePolls.add(key);
  state.movieShotStates.set(key, { status: "pending", directorNotes });
  renderMoviePilotStudio(state.currentStory).catch(() => {});

  try {
    const maxPolls = 45;
    for (let attempt = 0; attempt < maxPolls; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 4000));
      const pollRes = await fetch(`/api/movie-clip?job_token=${encodeURIComponent(jobToken)}`);
      const contentType = (pollRes.headers.get("content-type") || "").toLowerCase();
      if (pollRes.ok && contentType.startsWith("video/")) {
        const clipBlob = await pollRes.blob();
        await saveLocalMovieClip(story.id, spreadIndex, clipBlob, {
          contentDigest: storyContentDigest(story),
          model: pollRes.headers.get("X-Storybox-Movie-Model") || state.moviePilot?.model || "google/veo-3.1-fast",
          resolution: state.moviePilot?.resolution || "1080p",
          durationSeconds: state.moviePilot?.clipDurationSeconds || 8,
          bridged: Boolean(bridged),
          directorNotes: directorNotes || null,
          costUsd: pollRes.headers.get("X-Storybox-Movie-Cost-Usd") || null,
          spreadIndex,
          createdAt: new Date().toISOString(),
        });
        writePendingMovieJob(story.id, spreadIndex, null);
        state.movieShotStates.set(key, { status: "ready" });
        return clipBlob;
      }
      const pollData = await readJsonOrError(pollRes, "Could not check movie clip status.");
      if (state.moviePilot && !state.moviePilot.unlimited && typeof pollData.remaining_clips === "number") {
        state.moviePilot.remainingClips = pollData.remaining_clips;
        state.moviePilot.eligible = pollData.remaining_clips > 0;
      }
      if (!pollRes.ok) {
        if (pollRes.status === 400 || pollRes.status === 401 || pollRes.status === 403) {
          writePendingMovieJob(story.id, spreadIndex, null);
        }
        throw new Error(pollData.error || "Could not check movie clip status.");
      }
      if (pollData.status === "failed") {
        writePendingMovieJob(story.id, spreadIndex, null);
        throw new Error(pollData.error || "Movie clip generation failed.");
      }
    }
    throw new Error("Movie clip timed out while rendering. Please retry this clip.");
  } finally {
    activeMoviePolls.delete(key);
  }
}

async function resumePendingMovieJobs(story) {
  if (!story?.id || !story.approved || !state.account) return;
  if (state.creatingMovieStory?.id === story.id) return;
  const jobs = readPendingMovieJobs();
  const digest = storyContentDigest(story);
  const entries = Object.values(jobs).filter(
    (item) =>
      item?.storyId === story.id &&
      item?.contentDigest === digest &&
      (!item?.accountOwner || item.accountOwner === state.cloudOwner) &&
      typeof item?.jobToken === "string" &&
      Date.now() - Number(item.savedAt || 0) < 30 * 60 * 1000
  );
  const toResume = entries.filter((entry) => !activeMoviePolls.has(`${story.id}:${entry.spreadIndex}`));
  if (!toResume.length) return;
  const { spreads } = getStoryDisplaySpreads(story);
  const heroShots = getStoryMovieShots(story, spreads);
  const totalScenes = heroShots.length || toResume.length;
  const savedBefore = await getStoryMovieClips(story.id, spreads.length, digest);
  const initialReady = heroShots.filter((idx) => Boolean(savedBefore[idx])).length;
  let resumedFailed = 0;

  upsertMovieNotification(story, {
    status: "processing",
    completed: initialReady,
    total: totalScenes,
    unread: false,
  });
  updateMovieProgressCard(story, initialReady, totalScenes);
  if (state.currentStory?.id === story.id) {
    setStatus($("#movie-status"), "Resuming your in-progress movie clip from before reload…", true);
  }

  await Promise.all(
    toResume.map((entry) => {
      const key = `${story.id}:${entry.spreadIndex}`;
      return pollMovieJobToCompletion(
        story,
        entry.spreadIndex,
        entry.jobToken,
        entry.directorNotes || "",
        Boolean(entry.bridged)
      )
        .then(async () => {
          const stillStored = getStories().find((item) => item.id === story.id);
          if (!stillStored || storyContentDigest(stillStored) !== digest) return;
          const refreshed = await getStoryMovieClips(story.id, spreads.length, digest);
          const readyCount = heroShots.filter((idx) => Boolean(refreshed[idx])).length;
          updateMovieProgressCard(story, readyCount, totalScenes, resumedFailed);
          upsertMovieNotification(story, {
            status: "processing",
            completed: readyCount,
            total: totalScenes,
            unread: false,
          });
        })
        .catch((err) => {
          resumedFailed += 1;
          state.movieShotStates.set(key, {
            status: "failed",
            error: err?.message || "Clip failed.",
            directorNotes: entry.directorNotes || "",
          });
        });
    })
  );

  const refreshed = await getStoryMovieClips(story.id, spreads.length, digest);
  const storedAfterLookup = getStories().find((item) => item.id === story.id);
  if (!storedAfterLookup || storyContentDigest(storedAfterLookup) !== digest) {
    removeMovieNotification(story.id);
    return;
  }
  const readyCount = heroShots.filter((idx) => Boolean(refreshed[idx])).length;
  const allReady = heroShots.length > 0 && readyCount === heroShots.length && resumedFailed === 0;
  updateMovieProgressCard(story, totalScenes, totalScenes);

  if (readyCount > 0) {
    const updatedStory = saveStory({ ...storedAfterLookup, hasMovie: true, movieApproved: false });
    if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, storedAfterLookup)) {
      state.currentStory = updatedStory;
    }
  }
  if (allReady) {
    upsertMovieNotification(storedAfterLookup, {
      status: "ready",
      completed: readyCount,
      total: totalScenes,
      unread: true,
    });
    showMovieCompletionToast(storedAfterLookup);
    if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, storedAfterLookup)) {
      setStatus($("#movie-status"), "Your movie is ready! Watch the animated short film, then approve it for My stories.");
      renderMoviePilotStudio(state.currentStory).catch(() => {});
    }
  } else if (resumedFailed > 0) {
    upsertMovieNotification(storedAfterLookup, {
      status: "failed",
      completed: readyCount,
      total: totalScenes,
      unread: true,
    });
    if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, storedAfterLookup)) {
      setStatus($("#movie-status"), "Some resumed movie scenes could not finish. Tap Generate remaining scenes to retry.");
      renderMoviePilotStudio(state.currentStory).catch(() => {});
    }
  } else {
    removeMovieNotification(story.id);
    if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, storedAfterLookup)) {
      setStatus(
        $("#movie-status"),
        `${readyCount} of ${totalScenes} movie scene${totalScenes === 1 ? "" : "s"} finished before reload. Tap Generate remaining scenes to finish the movie.`
      );
      renderMoviePilotStudio(state.currentStory).catch(() => {});
    }
  }
}

function resumeAllPendingMovieJobs() {
  if (!state.account) return;
  const jobs = readPendingMovieJobs();
  const storyIds = new Set(
    Object.values(jobs)
      .filter(
        (item) =>
          item?.storyId &&
          (!item?.accountOwner || item.accountOwner === state.cloudOwner) &&
          typeof item?.jobToken === "string" &&
          Date.now() - Number(item.savedAt || 0) < 30 * 60 * 1000
      )
      .map((item) => item.storyId)
  );
  const storiesById = new Map(getVisibleStories().map((story) => [story.id, story]));
  for (const storyId of storyIds) {
    const story = storiesById.get(storyId);
    if (story?.approved) resumePendingMovieJobs(story).catch(() => {});
  }
}

async function animateSingleMovieClip(story, spreadIndex, layout, directorNotes = "") {
  const key = `${story.id}:${spreadIndex}`;
  state.movieShotStates.set(key, { status: "pending" });
  renderMoviePilotStudio(state.currentStory).catch(() => {});

  const record = await getLocalIllustrationRecord(story.id, spreadIndex, layout);
  const keyframeBlob = record?.movieKeyframeBlob instanceof Blob ? record.movieKeyframeBlob : record?.blob;
  if (!keyframeBlob || !record?.illustrationToken) {
    throw new Error(`Re-illustrate scene ${spreadIndex + 1} so Storybox can verify its watercolor artwork first.`);
  }
  const frameDataUrl = await blobToDataUrl(keyframeBlob);
  const { spreads } = getStoryDisplaySpreads(story);
  let nextFrameDataUrl = "";
  let nextIllustrationToken = "";
  if (spreadIndex + 1 < spreads.length) {
    const nextRecord = await getLocalIllustrationRecord(story.id, spreadIndex + 1, layout);
    const nextBlob =
      nextRecord?.movieKeyframeBlob instanceof Blob ? nextRecord.movieKeyframeBlob : nextRecord?.blob;
    if (nextBlob && nextRecord?.illustrationToken) {
      nextFrameDataUrl = await blobToDataUrl(nextBlob);
      nextIllustrationToken = nextRecord.illustrationToken;
    }
  }
  const submitRes = await fetch("/api/movie-clip", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      title: story.title,
      chapters: story.chapters,
      visual_bible: story.visual_bible || "",
      ...(story.learning_guide ? { learning_guide: story.learning_guide } : {}),
      spread_index: spreadIndex,
      approval_token: story.approvalToken,
      illustration_token: record.illustrationToken,
      frame_data_url: frameDataUrl,
      ...(nextFrameDataUrl && nextIllustrationToken
        ? {
            next_frame_data_url: nextFrameDataUrl,
            next_illustration_token: nextIllustrationToken,
          }
        : {}),
      ...(directorNotes ? { director_notes: directorNotes } : {}),
    }),
  });
  const submitData = await readJsonOrError(submitRes, "Could not start movie clip generation.");
  if (!submitRes.ok) {
    throw new Error(submitData.error || "Could not start movie clip generation.");
  }
  if (state.moviePilot && !submitData.unlimited && typeof submitData.remaining_clips === "number") {
    state.moviePilot.remainingClips = submitData.remaining_clips;
    state.moviePilot.eligible = submitData.remaining_clips > 0;
  }

  const jobToken = submitData.job_token;
  const isBridged = Boolean(submitData.bridged);
  writePendingMovieJob(story.id, spreadIndex, {
    storyId: story.id,
    spreadIndex,
    jobToken,
    bridged: isBridged,
    directorNotes: directorNotes || "",
    contentDigest: storyContentDigest(story),
    savedAt: Date.now(),
  });
  return pollMovieJobToCompletion(story, spreadIndex, jobToken, directorNotes, isBridged);
}

async function runMovieClipBatch(story, targetIndices = null, { directorNotes = "" } = {}) {
  if (!story?.approved || story.hasIllustrations !== true || state.illustratingStory?.id === story.id) return;
  if (!state.account) return;
  const trimmedNotes = String(directorNotes || "").trim().slice(0, 280);
  const { layout, spreads } = getStoryDisplaySpreads(story);
  const heroShots = getStoryMovieShots(story, spreads);
  const savedClips = await getStoryMovieClips(story.id, spreads.length, storyContentDigest(story));
  const queue = targetIndices
    ? targetIndices.filter((idx) => Number.isInteger(idx) && idx >= 0 && idx < spreads.length)
    : heroShots.filter((idx) => !savedClips[idx]);
  const toRun = queue.length > 0 ? queue : heroShots;
  if (!toRun.length) return;
  if (
    !state.moviePilot?.unlimited &&
    (typeof state.moviePilot?.remainingClips !== "number" || toRun.length > state.moviePilot.remainingClips)
  ) {
    const have = Math.max(0, Number(state.moviePilot?.remainingClips || 0));
    const canBuyCredits = canBuyMovieCredits();
    setStatus(
      $("#movie-status"),
      `This ${toRun.length}-chapter short film needs ${toRun.length} movie credit${toRun.length === 1 ? "" : "s"}, and you have ${have}.${canBuyCredits ? " Choose a one-time credit pack below." : ""}`
    );
    if (canBuyCredits) {
      openMovieCreditsDrawer();
    }
    return;
  }

  const startedStory = saveStory({ ...story, movieHeroShots: heroShots, movieApproved: false });
  if (state.currentStory?.id === story.id) state.currentStory = startedStory;
  invalidateExportedMovieCache(story.id);
  state.creatingMovieStory = startedStory;
  upsertMovieNotification(startedStory, {
    status: "processing",
    completed: 0,
    total: toRun.length,
    unread: false,
  });
  updateMovieProgressCard(startedStory, 0, toRun.length);
  setStatus(
    $("#movie-status"),
    trimmedNotes
      ? `Generating your movie again with your notes across ${toRun.length} chapter${toRun.length === 1 ? "" : "s"}…`
      : `Generating your 1080p movie from ${toRun.length} chapter${toRun.length === 1 ? "" : "s"}…`,
    true
  );
  await renderMoviePilotStudio(story);

  let completed = 0;
  let failed = 0;
  let lastErrorMessage = "";
  let cursor = 0;
  const concurrency = Math.min(2, toRun.length);
  async function worker() {
    while (cursor < toRun.length) {
      const spreadIndex = toRun[cursor++];
      try {
        await animateSingleMovieClip(story, spreadIndex, layout, trimmedNotes);
        completed += 1;
      } catch (err) {
        failed += 1;
        lastErrorMessage = err?.message || "Clip failed.";
        state.movieShotStates.set(`${story.id}:${spreadIndex}`, {
          status: "failed",
          error: lastErrorMessage,
          directorNotes: trimmedNotes,
        });
      }
      const stillStored = getStories().find((item) => item.id === story.id);
      const stillMatches =
        stillStored &&
        stillStored.approved === true &&
        storyContentDigest(stillStored) === storyContentDigest(startedStory);
      if (stillMatches) {
        upsertMovieNotification(startedStory, {
          status: "processing",
          completed,
          total: toRun.length,
          unread: false,
        });
        updateMovieProgressCard(startedStory, completed, toRun.length, failed);
      }
      if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, startedStory)) {
        setStatus(
          $("#movie-status"),
          `Generated ${completed} of ${toRun.length} movie scenes${failed ? ` (${failed} needs retry)` : ""}…`,
          completed + failed < toRun.length
        );
        await renderMoviePilotStudio(state.currentStory);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  state.creatingMovieStory = null;

  const refreshedClips = await getStoryMovieClips(story.id, spreads.length, storyContentDigest(story));
  const anyReady = heroShots.some((idx) => Boolean(refreshedClips[idx]));
  const latestStoredStory = getStories().find((item) => item.id === story.id);
  const storyStillExists = Boolean(latestStoredStory);
  if (!storyStillExists) {
    removeMovieNotification(story.id);
    return;
  }
  const sameApprovedContent =
    latestStoredStory.approved === true &&
    storyContentDigest(latestStoredStory) === storyContentDigest(startedStory);
  if (!sameApprovedContent) {
    removeMovieNotification(story.id);
    return;
  }
  if (anyReady) {
    const completedStory = saveStory({
      ...latestStoredStory,
      hasMovie: true,
      movieHeroShots: heroShots,
      movieApproved: false,
    });
    if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, latestStoredStory)) {
      state.currentStory = completedStory;
    }
    if (failed === 0) {
      trackPilotEvent("movie_created");
    }
  }
  updateMovieProgressCard(startedStory, toRun.length, toRun.length);
  if (failed === 0) {
    upsertMovieNotification(latestStoredStory, {
      status: "ready",
      completed: toRun.length,
      total: toRun.length,
      unread: true,
    });
    showMovieCompletionToast(latestStoredStory);
  } else {
    upsertMovieNotification(latestStoredStory, {
      status: "failed",
      completed,
      total: toRun.length,
      unread: true,
    });
  }
  if (state.currentStory?.id === story.id && isSameApprovedStory(state.currentStory, latestStoredStory)) {
    setStatus(
      $("#movie-status"),
      failed > 0
        ? lastErrorMessage && completed === 0
          ? lastErrorMessage
          : `${completed} clip${completed === 1 ? "" : "s"} ready, ${failed} failed${lastErrorMessage ? ` (${lastErrorMessage})` : ""}. Tap “Generate remaining scenes” above to retry.`
        : "Your movie is ready! Watch the animated short film, then approve it for My stories."
    );
    await renderMoviePilotStudio(state.currentStory);
  }
}

function canBuyMovieCredits() {
  const pilot = state.moviePilot;
  return Boolean(state.account && pilot?.creditsEnabled && pilot.canPurchaseCredits &&
    !pilot.unlimited && Array.isArray(pilot.packs) && pilot.packs.length > 0);
}

function renderMovieCreditPacks() {
  const grid = $("#movie-credits-grid");
  if (!grid) return;
  if (!canBuyMovieCredits()) {
    closeMovieCreditsDrawer();
    grid.innerHTML = "";
    delete grid.dataset.renderedPacks;
    return;
  }
  const packs = state.moviePilot.packs;
  const signature = packs.map((p) => `${p.id}:${p.priceCents}:${p.credits}`).join("|");
  if (grid.dataset.renderedPacks === signature && grid.children.length === packs.length) {
    return;
  }
  grid.dataset.renderedPacks = signature;
  grid.innerHTML = "";
  packs.forEach((pack) => {
    const card = document.createElement("article");
    card.className = "movie-credit-pack";
    card.dataset.packId = pack.id;

    const top = document.createElement("div");
    top.className = "movie-credit-pack-top";
    const name = document.createElement("span");
    name.className = "movie-credit-pack-name";
    name.textContent = pack.name;
    top.append(name);
    if (pack.badge) {
      const badgeEl = document.createElement("span");
      badgeEl.className = "movie-credit-pack-badge";
      badgeEl.textContent = pack.badge;
      top.append(badgeEl);
    }

    const price = document.createElement("div");
    price.className = "movie-credit-pack-price";
    price.textContent = pack.priceLabel;

    const meta = document.createElement("div");
    meta.className = "movie-credit-pack-meta";
    meta.textContent = `${pack.credits} credits · ${pack.approxFilms} (${pack.perFilmLabel})`;

    const desc = document.createElement("p");
    desc.className = "movie-credit-pack-desc";
    desc.textContent = pack.description;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "secondary-button compact";
    btn.textContent = `Buy ${pack.name} · ${pack.priceLabel}`;
    btn.addEventListener("click", () => startMovieCreditsCheckout(pack.id, btn));

    card.append(top, price, meta, desc, btn);
    grid.append(card);
  });
}

function openMovieCreditsDrawer() {
  if (!canBuyMovieCredits()) {
    closeMovieCreditsDrawer();
    return;
  }
  renderMovieCreditPacks();
  const drawer = $("#movie-credits-drawer");
  if (!drawer) return;
  const affirmation = $("#movie-credits-adult-affirmation");
  affirmation.checked = false;
  setStatus($("#movie-credits-status"), "");
  drawer.classList.remove("hidden");
  $("#buy-movie-credits-button")?.setAttribute("aria-expanded", "true");
  affirmation.focus({ preventScroll: true });
  drawer.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeMovieCreditsDrawer() {
  const drawer = $("#movie-credits-drawer");
  if (!drawer) return;
  const active = document.activeElement;
  const hadFocus = Boolean(active && drawer.contains(active));
  drawer.classList.add("hidden");
  $("#buy-movie-credits-button")?.setAttribute("aria-expanded", "false");
  if (hadFocus) {
    const buyBtn = $("#buy-movie-credits-button");
    const target = buyBtn && !buyBtn.classList.contains("hidden") ? buyBtn : $("#create-movie-button");
    target?.focus?.();
  }
}

async function startMovieCreditsCheckout(packId, buttonEl) {
  if (!canBuyMovieCredits()) {
    closeMovieCreditsDrawer();
    return;
  }
  const status = $("#movie-credits-status");
  const affirmation = $("#movie-credits-adult-affirmation");
  if (!affirmation.checked) {
    setStatus(status, "Please confirm you are 18+ and the parent or legal guardian before checkout.");
    affirmation.focus();
    return;
  }
  const buttons = [...document.querySelectorAll("#movie-credits-grid button")];
  const originalLabel = buttonEl?.textContent || "";
  buttons.forEach((b) => {
    b.disabled = true;
  });
  if (buttonEl) buttonEl.textContent = "Opening Stripe…";
  setStatus(status, "Opening secure Stripe Checkout…", true);
  try {
    const response = await fetch("/api/movie-credits-checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pack_id: packId, parent_guardian_18_plus: true }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.checkoutUrl) {
      throw new Error(data?.error || "Could not start Stripe Checkout. Please try again.");
    }
    window.location.assign(data.checkoutUrl);
  } catch (err) {
    buttons.forEach((b) => {
      b.disabled = false;
    });
    if (buttonEl) buttonEl.textContent = originalLabel;
    setStatus(status, err?.message || "Could not start Stripe Checkout.");
  }
}

async function handleMovieCreditsCheckoutReturn(checkoutState, sessionId) {
  showView("create");
  if (checkoutState === "cancelled") {
    setStatus($("#movie-status"), "Checkout cancelled — no charge was made.");
    return;
  }
  if (checkoutState !== "success" || !sessionId) return;
  if (!state.account) {
    setStatus($("#movie-status"), "Sign in as a parent to finish adding your movie credits.");
    return;
  }
  setStatus($("#movie-status"), "Confirming your movie credits with Stripe…");
  try {
    const response = await fetch("/api/movie-credits-confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ session_id: sessionId }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data?.ok) {
      throw new Error(data?.error || "Could not confirm your credits yet. Refresh in a moment.");
    }
    if (data.moviePilot) {
      state.moviePilot = data.moviePilot;
    }
    closeMovieCreditsDrawer();
    await renderMoviePilotStudio(state.currentStory);
    setStatus(
      $("#movie-status"),
      data.creditsReversed > 0
        ? `This payment was refunded or disputed. ${data.credits} movie credits remain from this pack.`
        : data.duplicate
        ? `Your ${data.credits} movie credits from ${data.packName || "this pack"} are already in your family account.`
        : `Added ${data.credits} movie credits to your family account! Tap Generate short film whenever you’re ready.`
    );
    $("#movie-pilot-box")?.scrollIntoView({ behavior: "smooth", block: "center" });
  } catch (err) {
    setStatus($("#movie-status"), err?.message || "Could not confirm your movie credits yet.", true);
  }
}

$("#create-movie-button").addEventListener("click", () => {
  if (state.currentStory) runMovieClipBatch(state.currentStory).catch(() => {});
});

$("#buy-movie-credits-button")?.addEventListener("click", () => {
  const drawer = $("#movie-credits-drawer");
  if (!drawer) return;
  if (drawer.classList.contains("hidden")) {
    openMovieCreditsDrawer();
  } else {
    closeMovieCreditsDrawer();
  }
});

$("#close-movie-credits-button")?.addEventListener("click", () => {
  closeMovieCreditsDrawer();
});

$("#revise-movie-button")?.addEventListener("click", () => {
  const story = state.currentStory;
  if (!story) return;
  const notes = ($("#movie-revision-notes")?.value || "").trim();
  if (!notes) {
    setStatus($("#movie-status"), "Add a short note describing what you want to change first.");
    $("#movie-revision-notes")?.focus();
    return;
  }
  const targetVal = $("#movie-revision-target")?.value || "all";
  const { spreads } = getStoryDisplaySpreads(story);
  const heroShots = getStoryMovieShots(story, spreads);
  const targets = targetVal === "all" ? heroShots : [Number(targetVal)].filter((n) => Number.isInteger(n));
  runMovieClipBatch(story, targets, { directorNotes: notes }).catch(() => {});
});

$("#notification-button")?.addEventListener("click", () => {
  const panel = $("#notification-panel");
  const willOpen = panel?.classList.contains("hidden");
  panel?.classList.toggle("hidden", !willOpen);
  $("#notification-button")?.setAttribute("aria-expanded", String(Boolean(willOpen)));
  if (willOpen) {
    const items = readMovieNotifications().map((item) => ({ ...item, unread: false }));
    writeMovieNotifications(items);
    renderMovieNotifications();
  }
});

$("#close-notifications")?.addEventListener("click", () => {
  $("#notification-panel")?.classList.add("hidden");
  $("#notification-button")?.setAttribute("aria-expanded", "false");
});

$("#movie-complete-close")?.addEventListener("click", dismissMovieCompletionToast);
$("#movie-complete-dismiss")?.addEventListener("click", dismissMovieCompletionToast);
$("#movie-complete-watch")?.addEventListener("click", () => {
  const story = getStories().find((item) => item.id === movieCompletionStoryId);
  dismissMovieCompletionToast();
  if (!story) return;
  renderStory(story);
  showView("create");
  openStorybookModal(story, 0, $("#movie-complete-watch"), { preferMovie: true });
});

document.addEventListener("click", (event) => {
  const center = $("#notification-center");
  const panel = $("#notification-panel");
  if (!center || !panel || panel.classList.contains("hidden")) return;
  if (!center.contains(event.target)) {
    panel.classList.add("hidden");
    $("#notification-button")?.setAttribute("aria-expanded", "false");
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const panel = $("#notification-panel");
  if (panel && !panel.classList.contains("hidden")) {
    panel.classList.add("hidden");
    $("#notification-button")?.setAttribute("aria-expanded", "false");
    $("#notification-button")?.focus();
    return;
  }
  if (movieCompletionStoryId) dismissMovieCompletionToast();
});

renderMovieNotifications();

$("#approve-movie-button").addEventListener("click", async () => {
  const story = state.currentStory;
  if (!story?.approved || story.hasIllustrations !== true) return;
  const { spreads } = getStoryDisplaySpreads(story);
  const heroShots = getStoryMovieShots(story, spreads);
  const clips = await getStoryMovieClips(story.id, spreads.length, storyContentDigest(story));
  if (!heroShots.length || heroShots.some((idx) => !clips[idx])) {
    setStatus($("#movie-status"), "Finish every selected hero clip before approving the movie.");
    return;
  }
  state.currentStory = saveStory({
    ...story,
    hasMovie: true,
    movieHeroShots: heroShots,
    movieApproved: true,
  });
  invalidateExportedMovieCache(story.id);
  trackPilotEvent("movie_approved");
  await renderMoviePilotStudio(state.currentStory);
  renderLibrary();
  setStatus($("#movie-status"), "Hybrid movie approved and ready in My stories.");
});

$("#watch-movie-button").addEventListener("click", (event) => {
  if (state.currentStory) {
    openStorybookModal(state.currentStory, 0, event.currentTarget, { preferMovie: true });
  }
});

const exportedMovieCache = new Map();
const latestExportedMovieByStoryId = new Map();
let activeMovieExport = false;
let activeMovieExportButton = null;
let activeMovieExportStoryId = null;
let cancelMovieExportRequested = false;

function invalidateExportedMovieCache(storyId) {
  if (!storyId) return;
  latestExportedMovieByStoryId.delete(storyId);
  for (const key of exportedMovieCache.keys()) {
    if (key.startsWith(`${storyId}:`)) exportedMovieCache.delete(key);
  }
}

function getCachedExportedMovieSync(story) {
  if (!story?.id) return null;
  const entry = latestExportedMovieByStoryId.get(story.id);
  if (!entry) return null;
  if (
    entry.storyDigest !== storyContentDigest(story) ||
    entry.updatedAt !== (story.updatedAt || "") ||
    entry.targetMinutes !== getStoryMovieTargetMinutes(story) ||
    entry.scoreOn !== Boolean(cinemaScorePreferred)
  ) {
    latestExportedMovieByStoryId.delete(story.id);
    return null;
  }
  return entry.file;
}

function getExportedMovieCacheKey(story, heroShots, clips, audioBlob) {
  const digest = storyContentDigest(story);
  const clipSig = heroShots.map((idx) => `${idx}:${clips[idx]?.size || 0}`).join(",");
  return `${story.id}:${digest}:${story.updatedAt || ""}:${clipSig}:${audioBlob?.size || 0}:${getStoryMovieTargetMinutes(story)}:${cinemaScorePreferred ? "score1" : "score0"}`;
}

function movieFilenameBase(story) {
  const slug = String(story?.title || "storybox-movie")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${slug || "storybox-movie"}-movie`;
}

function triggerFileDownload(file) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function pickMovieExportMime() {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") return "";
  const candidates = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) || "";
}

async function exportApprovedMovieFile(story, statusEl, prewarmedAudioCtx = null) {
  let audioCtx = prewarmedAudioCtx || null;
  const closeUnusedAudioCtx = () => {
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  };
  if (!story?.approved || story.movieApproved !== true) {
    closeUnusedAudioCtx();
    throw new Error("Approve the movie before downloading or sharing it.");
  }
  const scoreAtExportStart = Boolean(cinemaScorePreferred);
  const { layout, spreads } = getStoryDisplaySpreads(story);
  const heroShots = getStoryMovieShots(story, spreads);
  const heroSet = new Set(heroShots);
  const digest = storyContentDigest(story);
  const [clipRecords, illustrations, audioBlob] = await Promise.all([
    getStoryMovieClipRecords(story.id, spreads.length, digest),
    getStoryIllustrations(story.id, spreads.length, layout),
    story.hasAudio ? getStoryAudio(story.id).catch(() => null) : Promise.resolve(null),
  ]);
  const clips = clipRecords.map((rec) => rec?.blob || null);
  if (story.hasAudio && !audioBlob) {
    closeUnusedAudioCtx();
    throw new Error("Narration audio could not be loaded for this story. Please try again or re-create audio first.");
  }
  if (!heroShots.length || heroShots.some((idx) => !clips[idx])) {
    closeUnusedAudioCtx();
    throw new Error(
      "This movie's clips are saved on the device where you created them. Open this story on that device or re-animate missing scenes here first."
    );
  }
  const cacheKey = getExportedMovieCacheKey(story, heroShots, clips, audioBlob);
  if (exportedMovieCache.has(cacheKey)) {
    closeUnusedAudioCtx();
    const cachedFile = exportedMovieCache.get(cacheKey);
    latestExportedMovieByStoryId.set(story.id, {
      file: cachedFile,
      storyDigest: digest,
      updatedAt: story.updatedAt || "",
      targetMinutes: getStoryMovieTargetMinutes(story),
      scoreOn: scoreAtExportStart,
    });
    return { file: cachedFile, fromCache: true };
  }

  const mimeType = pickMovieExportMime();
  const canvas = document.createElement("canvas");
  if (!mimeType || typeof canvas.captureStream !== "function") {
    closeUnusedAudioCtx();
    throw new Error("This browser cannot export a combined movie file yet. Try Safari 16+ or Chrome on desktop.");
  }

  canvas.width = 1920;
  canvas.height = 1080;
  const ctx = canvas.getContext("2d");
  const objectUrls = [];
  const makeUrl = (blob) => {
    const u = URL.createObjectURL(blob);
    objectUrls.push(u);
    return u;
  };

  let audioSource = null;
  let scoreSource = null;
  let recorder = null;
  let clipVideos = [];
  let imageBitmaps = [];
  let videoHost = null;
  const mediaStream = canvas.captureStream(30);
  const cinema = globalThis.StoryboxCinema;
  const mood = cinema ? cinema.inferStoryMood(story) : null;
  const particles = cinema ? cinema.createParticleField(mood, 30) : [];
  const INTRO_SEC = cinema ? 3 : 0;
  const OUTRO_SEC = cinema ? 4 : 0;
  const CROSSFADE_SEC = 0.7;
  let storyDurationSec = Math.max(spreads.length * 10, getStoryMovieTargetMinutes(story) * 60);

  try {
    let decodedNarration = null;
    const AudioCtxCtor = window.AudioContext || window.webkitAudioContext;
    if (AudioCtxCtor) {
      if (!audioCtx) audioCtx = new AudioCtxCtor();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      if (story.hasAudio && audioCtx.state !== "running") {
        throw new Error("Browser paused audio during export. Tap Share or Download again to export with narration.");
      }
      if (audioBlob) {
        decodedNarration = await audioCtx.decodeAudioData(await audioBlob.arrayBuffer());
        storyDurationSec = Math.max(1, decodedNarration.duration);
      }
    }
    const totalDurationSec = INTRO_SEC + storyDurationSec + OUTRO_SEC;
    const starts = spreadStartTimes(spreads, storyDurationSec, story.chapterAudioStarts);

    if (audioCtx) {
      const dest = audioCtx.createMediaStreamDestination();
      if (decodedNarration) {
        audioSource = audioCtx.createBufferSource();
        audioSource.buffer = decodedNarration;
        audioSource.connect(dest);
      }
      if (cinema && scoreAtExportStart) {
        try {
          const scoreStarts = starts.map((s) => INTRO_SEC + s);
          const scoreBuffer = await cinema.renderOfflineCinemaScoreBuffer(totalDurationSec, mood, scoreStarts);
          if (scoreBuffer) {
            scoreSource = audioCtx.createBufferSource();
            scoreSource.buffer = scoreBuffer;
            const scoreGain = audioCtx.createGain();
            scoreGain.gain.value = decodedNarration ? 0.34 : 0.75;
            scoreSource.connect(scoreGain);
            scoreGain.connect(dest);
          }
        } catch {
          if (statusEl) {
            setStatus(statusEl, "Exporting movie without background score (offline music mix unsupported in this browser)…", true);
          }
        }
      }
      if (audioSource || scoreSource) {
        dest.stream.getAudioTracks().forEach((track) => mediaStream.addTrack(track));
      }
    }

    imageBitmaps = await Promise.all(
      spreads.map(async (_, idx) => {
        const blob = illustrations[idx];
        if (!blob) return null;
        if (typeof createImageBitmap === "function") {
          try {
            return await createImageBitmap(blob);
          } catch {
            // Fall through to HTMLImageElement for Safari compatibility
          }
        }
        return await new Promise((resolve) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => resolve(null);
          img.src = makeUrl(blob);
        });
      })
    );
    videoHost = document.createElement("div");
    videoHost.setAttribute("aria-hidden", "true");
    videoHost.style.cssText =
      "position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;";
    document.body.append(videoHost);
    clipVideos = await Promise.all(
      spreads.map(async (_, idx) => {
        const blob = heroSet.has(idx) ? clips[idx] : null;
        if (!blob) return null;
        const vid = document.createElement("video");
        vid.muted = true;
        vid.loop = false;
        vid.playsInline = true;
        vid.preload = "auto";
        vid.setAttribute("playsinline", "");
        vid.setAttribute("webkit-playsinline", "");
        vid.src = makeUrl(blob);
        videoHost.append(vid);
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            resolve();
          };
          const timer = window.setTimeout(finish, 4000);
          vid.onloadeddata = finish;
          vid.oncanplay = finish;
          vid.onerror = finish;
          vid.load();
        });
        return vid;
      })
    );

    if (heroShots.some((idx) => !clipVideos[idx] || clipVideos[idx].readyState < 2)) {
      throw new Error("One or more animated clips could not load for export on this browser. Please try again.");
    }

    const chunks = [];
    const recorderOptions = {
      ...(mimeType ? { mimeType } : {}),
      videoBitsPerSecond: 10_000_000,
      audioBitsPerSecond: 192_000,
    };
    try {
      recorder = new MediaRecorder(mediaStream, recorderOptions);
    } catch {
      try {
        recorder = new MediaRecorder(mediaStream, mimeType ? { mimeType } : undefined);
      } catch {
        recorder = new MediaRecorder(mediaStream);
      }
    }
    const recordingDone = new Promise((resolve, reject) => {
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunks.push(event.data);
      };
      recorder.onerror = (event) => reject(event.error || new Error("Movie export failed."));
      recorder.onstop = () => resolve();
    });

    recorder.start(500);
    const audioStartAt = audioCtx ? audioCtx.currentTime + 0.05 : 0;
    if (scoreSource) scoreSource.start(audioStartAt);
    if (audioSource) audioSource.start(audioStartAt + INTRO_SEC);
    const startedAt = performance.now();
    let activeSceneIdx = -1;
    let startedBridgeIdx = -1;
    const BRIDGE_DISSOLVE_SEC = 0.45;
    const WASH_TRANSITION_SEC = 0.95;
    const BRIDGE_HANDOFF_SEC = 0.35;
    const getClipDuration = (vid) =>
      vid && Number.isFinite(vid.duration) && vid.duration > 0.5
        ? vid.duration
        : state.moviePilot?.clipDurationSeconds || 8;
    const drawSceneVisual = (idx, sceneElapsed, sceneLength, alpha = 1) => {
      const vid = clipVideos[idx];
      const bmp = imageBitmaps[idx];
      const clipDur = getClipDuration(vid);
      const hasBridgeVideo = Boolean(vid && vid.readyState >= 2);
      const bridgeStart = hasBridgeVideo ? Math.max(0, sceneLength - clipDur) : sceneLength;
      const inBridge = hasBridgeVideo && sceneElapsed >= bridgeStart;

      if (inBridge) {
        const bridgeElapsed = sceneElapsed - bridgeStart;
        if (bridgeStart > 0.25 && bridgeElapsed < BRIDGE_DISSOLVE_SEC && bmp) {
          const mix = Math.min(1, Math.max(0, bridgeElapsed / BRIDGE_DISSOLVE_SEC));
          if (cinema) {
            cinema.drawLivingWatercolorFrame(ctx, canvas.width, canvas.height, bmp, 1, idx, alpha * (1 - mix), {
              durationSec: bridgeStart,
              settleToFullFrame: true,
            });
          } else {
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, alpha * (1 - mix)));
            ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
            ctx.restore();
          }
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha * mix));
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          ctx.restore();
        } else {
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          ctx.restore();
        }
      } else if (bmp) {
        const watercolorLen = hasBridgeVideo ? Math.max(1, bridgeStart) : Math.max(1, sceneLength);
        const progress = Math.min(1, Math.max(0, sceneElapsed / watercolorLen));
        if (cinema) {
          cinema.drawLivingWatercolorFrame(ctx, canvas.width, canvas.height, bmp, progress, idx, alpha, {
            durationSec: watercolorLen,
            settleToFullFrame: hasBridgeVideo,
          });
        } else {
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
          ctx.restore();
        }
      }
    };

    if (statusEl) {
      const estSec = Math.round(totalDurationSec);
      const mins = Math.floor(estSec / 60);
      const secs = estSec % 60;
      const durLabel = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
      setStatus(statusEl, `Exporting ${durLabel} Cinema movie in real time — keep this tab open…`, true);
    }

    await new Promise((resolve, reject) => {
      const renderFrame = () => {
        if (cancelMovieExportRequested) {
          reject(new Error("Movie export cancelled."));
          return;
        }
        const elapsed = (performance.now() - startedAt) / 1000;
        if (elapsed >= totalDurationSec) {
          resolve();
          return;
        }
        ctx.fillStyle = "#181d26";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        if (elapsed < INTRO_SEC && cinema) {
          const fade = elapsed > INTRO_SEC - 0.6 ? (INTRO_SEC - elapsed) / 0.6 : 1;
          drawSceneVisual(0, 0, starts[1] || storyDurationSec, 1);
          cinema.drawTitleCard(ctx, canvas.width, canvas.height, story, fade, imageBitmaps[0]);
          cinema.drawAtmosphericParticles(ctx, canvas.width, canvas.height, particles, elapsed, mood);
          window.requestAnimationFrame(renderFrame);
          return;
        }

        if (elapsed >= INTRO_SEC + storyDurationSec && cinema) {
          const outroElapsed = elapsed - (INTRO_SEC + storyDurationSec);
          const fadeIn = Math.min(1, outroElapsed / 0.8);
          const lastIdx = spreads.length - 1;
          const lastStart = starts[lastIdx] || 0;
          const lastLen = Math.max(1, storyDurationSec - lastStart);
          drawSceneVisual(lastIdx, lastLen, lastLen, 1);
          cinema.drawEndCreditsCard(ctx, canvas.width, canvas.height, story, fadeIn, imageBitmaps[lastIdx]);
          cinema.drawAtmosphericParticles(ctx, canvas.width, canvas.height, particles, elapsed, mood);
          window.requestAnimationFrame(renderFrame);
          return;
        }

        const storyTime = Math.max(0, elapsed - INTRO_SEC);
        let sceneIdx = 0;
        for (let i = 0; i < starts.length; i += 1) {
          if (storyTime >= starts[i]) sceneIdx = i;
        }
        const sceneStart = starts[sceneIdx] || 0;
        const sceneEnd = starts[sceneIdx + 1] || storyDurationSec;
        const sceneElapsed = storyTime - sceneStart;
        const sceneLen = Math.max(1, sceneEnd - sceneStart);

        if (sceneIdx !== activeSceneIdx) {
          if (activeSceneIdx >= 0 && clipVideos[activeSceneIdx]) clipVideos[activeSceneIdx].pause();
          activeSceneIdx = sceneIdx;
          if (statusEl) {
            const pct = Math.min(99, Math.round((elapsed / totalDurationSec) * 100));
            setStatus(statusEl, `Exporting movie (${pct}% · scene ${sceneIdx + 1} of ${spreads.length})…`, true);
          }
        }
        const activeVid = clipVideos[sceneIdx];
        if (activeVid) {
          const clipDur = getClipDuration(activeVid);
          const bridgeStart = Math.max(0, sceneLen - clipDur);
          if (sceneElapsed >= bridgeStart && startedBridgeIdx !== sceneIdx) {
            startedBridgeIdx = sceneIdx;
            const fitRate = sceneLen < clipDur ? Math.min(1.6, clipDur / Math.max(1, sceneLen)) : 1;
            activeVid.playbackRate = Number.isFinite(fitRate) && fitRate > 1 ? fitRate : 1;
            activeVid.currentTime = 0;
            activeVid.play().catch(() => {
              if (!activeVid.muted) {
                activeVid.muted = true;
                activeVid.play().catch(() => {});
              }
            });
          }
        }

        const prevHadBridge = sceneIdx > 0 && Boolean(clipVideos[sceneIdx - 1] && clipRecords[sceneIdx - 1]?.bridged === true);
        const transitionSec = prevHadBridge ? BRIDGE_HANDOFF_SEC : cinema ? WASH_TRANSITION_SEC : CROSSFADE_SEC;
        if (sceneIdx > 0 && sceneElapsed < transitionSec) {
          const prevStart = starts[sceneIdx - 1] || 0;
          const prevLen = Math.max(1, sceneStart - prevStart);
          const mix = Math.min(1, Math.max(0, sceneElapsed / transitionSec));
          if (!prevHadBridge && cinema?.drawSceneTransition) {
            cinema.drawSceneTransition(
              ctx,
              canvas.width,
              canvas.height,
              (a) => drawSceneVisual(sceneIdx - 1, prevLen, prevLen, a),
              (a) => drawSceneVisual(sceneIdx, sceneElapsed, sceneLen, a),
              mix,
              sceneIdx
            );
          } else {
            drawSceneVisual(sceneIdx - 1, prevLen, prevLen, 1);
            drawSceneVisual(sceneIdx, sceneElapsed, sceneLen, mix);
          }
        } else {
          drawSceneVisual(sceneIdx, sceneElapsed, sceneLen, 1);
        }
        if (cinema) {
          cinema.drawWatercolorFilmGrade?.(ctx, canvas.width, canvas.height, mood, elapsed);
          const currentSpread = spreads[sceneIdx];
          if (currentSpread && currentSpread.sceneInChapter === 0 && sceneElapsed < 3.2) {
            const bannerAlpha =
              sceneElapsed < 0.5
                ? sceneElapsed / 0.5
                : sceneElapsed > 2.6
                  ? Math.max(0, (3.2 - sceneElapsed) / 0.6)
                  : 1;
            cinema.drawChapterBanner?.(
              ctx,
              canvas.width,
              canvas.height,
              (currentSpread.chapterIndex || 0) + 1,
              currentSpread.chapterTitle,
              bannerAlpha
            );
          }
          cinema.drawAtmosphericParticles(ctx, canvas.width, canvas.height, particles, elapsed, mood);
        }
        window.requestAnimationFrame(renderFrame);
      };
      window.requestAnimationFrame(renderFrame);
    });

    if (recorder.state !== "inactive") recorder.stop();
    await recordingDone;

    const actualMime = recorder.mimeType || mimeType || "video/mp4";
    const ext = actualMime.includes("mp4") ? "mp4" : "webm";
    const file = new File(chunks, `${movieFilenameBase(story)}.${ext}`, {
      type: ext === "mp4" ? "video/mp4" : "video/webm",
    });
    if (!file.size) {
      throw new Error("Movie export produced an empty file on this browser. Please try again.");
    }
    exportedMovieCache.set(cacheKey, file);
    latestExportedMovieByStoryId.set(story.id, {
      file,
      storyDigest: digest,
      updatedAt: story.updatedAt || "",
      targetMinutes: getStoryMovieTargetMinutes(story),
      scoreOn: scoreAtExportStart,
    });
    return { file, fromCache: false };
  } finally {
    clipVideos.forEach((vid) => vid?.pause());
    videoHost?.remove();
    imageBitmaps.forEach((bmp) => bmp?.close?.());
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        // Already stopped
      }
    }
    mediaStream.getTracks().forEach((track) => track.stop());
    if (scoreSource) {
      try {
        scoreSource.stop();
      } catch {
        // Already stopped
      }
    }
    if (audioSource) {
      try {
        audioSource.stop();
      } catch {
        // Already stopped
      }
    }
    if (audioCtx) audioCtx.close().catch(() => {});
    objectUrls.forEach((u) => URL.revokeObjectURL(u));
  }
}

async function downloadOrShareApprovedMovie(
  story,
  { share = false, statusEl = $("#movie-status"), buttonEl = null } = {}
) {
  if (!story) return;
  if (activeMovieExport) {
    const canCancel =
      !buttonEl ||
      buttonEl === activeMovieExportButton ||
      !activeMovieExportButton?.isConnected ||
      story.id === activeMovieExportStoryId;
    if (canCancel) {
      cancelMovieExportRequested = true;
      setStatus(statusEl, "Cancelling movie export…");
    } else {
      setStatus(statusEl, "A movie export is already running. Tap its button to cancel first.");
      statusEl?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    }
    return;
  }

  // Fast synchronous path: keep the user's tap gesture alive for iOS/desktop navigator.share()
  const cachedFile = getCachedExportedMovieSync(story);
  if (cachedFile) {
    const canShareFile =
      share &&
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files: [cachedFile] }));
    if (canShareFile) {
      try {
        await navigator.share({
          files: [cachedFile],
          title: story.title || "Storybox Studio movie",
          text: "Storybox Studio family movie",
        });
        setStatus(statusEl, "Shared via your device Share Sheet.");
        return;
      } catch (err) {
        if (err?.name === "AbortError") {
          setStatus(statusEl, "Share cancelled.");
          return;
        }
      }
    }
    triggerFileDownload(cachedFile);
    setStatus(
      statusEl,
      share
        ? `Saved ${cachedFile.name} to your device so you can share it from Files or Photos.`
        : `Downloaded ${cachedFile.name}.`
    );
    statusEl?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
    return;
  }

  // Unlock AudioContext synchronously during the tap gesture for iOS Safari export audio
  let prewarmedAudioCtx = null;
  const AudioCtxCtor = window.AudioContext || window.webkitAudioContext;
  if (AudioCtxCtor) {
    try {
      prewarmedAudioCtx = new AudioCtxCtor();
      if (prewarmedAudioCtx.state === "suspended") {
        prewarmedAudioCtx.resume().catch(() => {});
      }
    } catch {
      prewarmedAudioCtx = null;
    }
  }

  activeMovieExport = true;
  activeMovieExportButton = buttonEl;
  activeMovieExportStoryId = story.id;
  cancelMovieExportRequested = false;
  const originalButtonLabel = buttonEl ? buttonEl.textContent : "";
  if (buttonEl) buttonEl.textContent = "Preparing… (Cancel)";
  if (state.currentStory?.id === story.id) renderMoviePilotStudio(state.currentStory).catch(() => {});
  setStatus(statusEl, share ? "Preparing movie file for your device Share Sheet…" : "Preparing movie download…", true);
  statusEl?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });

  let readyToTapShare = false;
  try {
    const { file } = await exportApprovedMovieFile(story, statusEl, prewarmedAudioCtx);
    prewarmedAudioCtx = null;
    const canShareFile =
      share &&
      typeof navigator.share === "function" &&
      (!navigator.canShare || navigator.canShare({ files: [file] }));
    if (canShareFile) {
      readyToTapShare = true;
      setStatus(statusEl, "Movie ready! Tap Share again to open your device Share Sheet.");
      statusEl?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
      return;
    }
    triggerFileDownload(file);
    setStatus(
      statusEl,
      share
        ? `Saved ${file.name} to your device so you can share it from Files or Photos.`
        : `Downloaded ${file.name}.`
    );
    statusEl?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    if (prewarmedAudioCtx) prewarmedAudioCtx.close().catch(() => {});
    setStatus(statusEl, err?.message || "Could not export the movie right now.");
    statusEl?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  } finally {
    activeMovieExport = false;
    activeMovieExportButton = null;
    activeMovieExportStoryId = null;
    cancelMovieExportRequested = false;
    if (buttonEl) {
      buttonEl.textContent = readyToTapShare ? "Tap to share movie" : originalButtonLabel;
    }
    if (state.currentStory?.id === story.id) renderMoviePilotStudio(state.currentStory).catch(() => {});
  }
}

$("#download-movie-button")?.addEventListener("click", (event) => {
  if (state.currentStory) {
    downloadOrShareApprovedMovie(state.currentStory, {
      share: false,
      statusEl: $("#movie-status"),
      buttonEl: event.currentTarget,
    });
  }
});

$("#share-movie-button")?.addEventListener("click", (event) => {
  if (state.currentStory) {
    downloadOrShareApprovedMovie(state.currentStory, {
      share: true,
      statusEl: $("#movie-status"),
      buttonEl: event.currentTarget,
    });
  }
});

$("#storybook-download-movie")?.addEventListener("click", (event) => {
  if (modalState?.story) {
    downloadOrShareApprovedMovie(modalState.story, {
      share: false,
      statusEl: $("#storybook-status"),
      buttonEl: event.currentTarget,
    });
  }
});

$("#storybook-share-movie")?.addEventListener("click", (event) => {
  if (modalState?.story) {
    downloadOrShareApprovedMovie(modalState.story, {
      share: true,
      statusEl: $("#storybook-status"),
      buttonEl: event.currentTarget,
    });
  }
});

function spreadStartTimes(spreads, duration, chapterStarts = null) {
  if (Array.isArray(chapterStarts) && chapterStarts.length > 0) {
    const byChapter = new Map();
    spreads.forEach((spread) => {
      const list = byChapter.get(spread.chapterIndex) || [];
      list.push(spread);
      byChapter.set(spread.chapterIndex, list);
    });
    const starts = new Array(spreads.length).fill(0);
    byChapter.forEach((chapterSpreads, chapterIndex) => {
      const chStart = Number(chapterStarts[chapterIndex] ?? 0);
      const chEnd = Number(chapterStarts[chapterIndex + 1] ?? duration);
      const chDuration = Math.max(0.5, chEnd - chStart);
      const weights = chapterSpreads.map((spread) => Math.max(20, spread.text?.length || 0));
      const total = weights.reduce((sum, w) => sum + w, 0) || 1;
      let offset = 0;
      chapterSpreads.forEach((spread, idx) => {
        starts[spread.index] = chStart + offset;
        offset += (weights[idx] / total) * chDuration;
      });
    });
    return starts;
  }
  const weights = spreads.map((spread) =>
    Math.max(20, (spread.sceneInChapter === 0 ? (spread.chapterTitle?.length || 0) : 0) + (spread.text?.length || 0))
  );
  const total = weights.reduce((sum, w) => sum + w, 0) || 1;
  let elapsed = 0;
  return weights.map((weight) => {
    const start = elapsed;
    elapsed += (weight / total) * duration;
    return start;
  });
}

let modalBridgeTimer = null;

function stopStorybookAutoAdvance() {
  if (modalTimer) {
    clearInterval(modalTimer);
    modalTimer = null;
  }
  if (modalBridgeTimer) {
    clearTimeout(modalBridgeTimer);
    modalBridgeTimer = null;
  }
}

let modalCinemaScore = null;
let cinemaScorePreferred = true;
let readAlongPreferred = true;
let readAlongNoAudioTimer = null;

function stopReadAlongNoAudioTimer() {
  if (readAlongNoAudioTimer) {
    window.clearInterval(readAlongNoAudioTimer);
    readAlongNoAudioTimer = null;
  }
}

const PDF_DEDICATION_STORAGE_PREFIX = "storybox-pdf-dedication-v1:";
let pdfReadyState = null;
let pdfDedicationDebounceTimer = null;
let pdfRenderSeq = 0;

function loadLocalPdfDedication(storyId) {
  if (!storyId) return "";
  try {
    return localStorage.getItem(`${PDF_DEDICATION_STORAGE_PREFIX}${storyId}`) || "";
  } catch {
    return "";
  }
}

function saveLocalPdfDedication(storyId, value) {
  if (!storyId) return;
  try {
    const key = `${PDF_DEDICATION_STORAGE_PREFIX}${storyId}`;
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // Ignore storage errors (private browsing / quota).
  }
}

function updatePdfFormatUi(format, dedication) {
  const reader = globalThis.StoryboxBookReader;
  const spec = reader?.getPdfFormatSpec ? reader.getPdfFormatSpec(format) : { id: "letter" };
  const cleanDedication = reader?.sanitizePdfDedication ? reader.sanitizePdfDedication(dedication) : String(dedication || "").trim();
  const letterBtn = $("#pdf-format-letter");
  const squareBtn = $("#pdf-format-square");
  const noteEl = $("#pdf-format-note");
  if (letterBtn) letterBtn.setAttribute("aria-pressed", String(spec.id === "letter"));
  if (squareBtn) squareBtn.setAttribute("aria-pressed", String(spec.id === "keepsake-square"));
  if (noteEl) {
    if (spec.id === "keepsake-square") {
      noteEl.textContent =
        '8.25×8.25" print-ready PDF (8×8" trim + 0.125" bleed, 2475×2475 px page canvas) with a Dedication page right after the cover.';
    } else if (cleanDedication) {
      noteEl.textContent = '8.5×11" Letter PDF with your Dedication page right after the cover.';
    } else {
      noteEl.textContent = '8.5×11" Letter PDF for home printing or AirPrint.';
    }
  }
}

function setPdfReadyActionsBusy(busy) {
  const downloadLink = $("#pdf-ready-download");
  const shareBtn = $("#pdf-ready-share");
  const printBtn = $("#pdf-ready-print");
  if (downloadLink) {
    downloadLink.classList.toggle("is-busy", busy);
    downloadLink.setAttribute("aria-disabled", String(Boolean(busy)));
  }
  if (shareBtn) shareBtn.disabled = Boolean(busy);
  if (printBtn) printBtn.disabled = Boolean(busy);
}

function applyReadyPdfBlob(pdfBlob, { filename, format }) {
  if (!pdfReadyState) return false;
  const oldUrl = pdfReadyState.url;
  const pdfUrl = URL.createObjectURL(pdfBlob);
  const pdfFile = typeof File === "function" ? new File([pdfBlob], filename, { type: "application/pdf" }) : null;
  pdfReadyState.url = pdfUrl;
  pdfReadyState.file = pdfFile;
  pdfReadyState.filename = filename;
  pdfReadyState.format = format;
  if (oldUrl) URL.revokeObjectURL(oldUrl);

  const downloadLink = $("#pdf-ready-download");
  const shareBtn = $("#pdf-ready-share");
  if (downloadLink) {
    downloadLink.href = pdfUrl;
    downloadLink.download = filename;
  }
  const canShareFile =
    Boolean(pdfFile) &&
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    (typeof navigator.canShare !== "function" || navigator.canShare({ files: [pdfFile] }));
  if (shareBtn) shareBtn.classList.toggle("hidden", !canShareFile);
  return canShareFile;
}

async function regenerateReadyPdf({ format, dedication } = {}) {
  const reader = globalThis.StoryboxBookReader;
  if (!pdfReadyState || !reader) return;
  const stateRef = pdfReadyState;
  const prevFormat = stateRef.format;
  const prevDedication = stateRef.dedication;
  const spec = reader.getPdfFormatSpec(format ?? stateRef.pendingFormat ?? stateRef.format);
  const cleanDedication = reader.sanitizePdfDedication(dedication ?? stateRef.dedication);
  stateRef.pendingFormat = spec.id;
  saveLocalPdfDedication(stateRef.story?.id, cleanDedication);
  updatePdfFormatUi(spec.id, cleanDedication);

  const token = ++pdfRenderSeq;
  stateRef.renderToken = token;
  const statusEl = $("#pdf-ready-status");
  setPdfReadyActionsBusy(true);
  setStatus(statusEl, `Updating ${spec.shortLabel} PDF…`, true);
  try {
    const pdfBlob = await reader.renderStorybookPdfBlob(
      stateRef.story,
      stateRef.spreads,
      stateRef.dataUrls,
      { format: spec.id, dedication: cleanDedication }
    );
    if (pdfReadyState !== stateRef || stateRef.renderToken !== token) return;
    stateRef.format = spec.id;
    stateRef.pendingFormat = spec.id;
    stateRef.dedication = cleanDedication;
    const filename = `${stateRef.slug}-${spec.filenameSuffix}.pdf`;
    applyReadyPdfBlob(pdfBlob, { filename, format: spec.id });
    setPdfReadyActionsBusy(false);
    setStatus(statusEl, `Ready: ${spec.label} PDF updated.`);
  } catch (err) {
    if (pdfReadyState !== stateRef || stateRef.renderToken !== token) return;
    stateRef.pendingFormat = prevFormat;
    const prevSpec = reader.getPdfFormatSpec(prevFormat);
    const dedicationInput = $("#pdf-dedication-input");
    if (dedicationInput) dedicationInput.value = prevDedication;
    saveLocalPdfDedication(stateRef.story?.id, prevDedication);
    updatePdfFormatUi(prevFormat, prevDedication);
    setPdfReadyActionsBusy(false);
    setStatus(
      statusEl,
      `${err?.message || "Could not update PDF."} Kept your ready ${prevSpec.shortLabel} PDF.`
    );
  }
}

function closePdfReadyModal() {
  if (pdfDedicationDebounceTimer) {
    window.clearTimeout(pdfDedicationDebounceTimer);
    pdfDedicationDebounceTimer = null;
  }
  const modal = $("#pdf-ready-modal");
  if (modal) modal.classList.add("hidden");
  if (pdfReadyState?.url) {
    URL.revokeObjectURL(pdfReadyState.url);
  }
  const storyId = pdfReadyState?.story?.id || "";
  let trigger = pdfReadyState?.trigger || null;
  pdfReadyState = null;
  setPdfReadyActionsBusy(false);
  if (trigger && !trigger.isConnected && storyId) {
    trigger = $$("[data-print-book]").find((btn) => btn.dataset.printBook === storyId) || null;
  }
  trigger?.focus?.();
}

$("#close-pdf-ready")?.addEventListener("click", closePdfReadyModal);
$("#pdf-ready-modal")?.addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closePdfReadyModal();
});
document.addEventListener("keydown", (event) => {
  if (!pdfReadyState) return;
  if (event.key === "Escape") {
    event.stopImmediatePropagation();
    closePdfReadyModal();
    return;
  }
  if (event.key === "Tab") {
    const focusable = [
      ...$$("#pdf-ready-modal button, #pdf-ready-modal a[href], #pdf-ready-modal input"),
    ].filter((el) => !el.disabled && !el.classList.contains("hidden") && el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      event.stopImmediatePropagation();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      event.stopImmediatePropagation();
      first.focus();
    }
  }
});
$$("#pdf-ready-modal [data-pdf-format]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (!pdfReadyState) return;
    if (pdfDedicationDebounceTimer) {
      window.clearTimeout(pdfDedicationDebounceTimer);
      pdfDedicationDebounceTimer = null;
    }
    const nextFormat = btn.dataset.pdfFormat || "letter";
    const dedicationVal = $("#pdf-dedication-input")?.value ?? pdfReadyState.dedication;
    const activeFormat = pdfReadyState.pendingFormat ?? pdfReadyState.format;
    if (nextFormat === activeFormat && dedicationVal === pdfReadyState.dedication) return;
    regenerateReadyPdf({ format: nextFormat, dedication: dedicationVal });
  });
});
$("#pdf-dedication-input")?.addEventListener("input", (event) => {
  if (!pdfReadyState) return;
  const raw = event.currentTarget.value;
  const reader = globalThis.StoryboxBookReader;
  const clean = reader?.sanitizePdfDedication ? reader.sanitizePdfDedication(raw) : String(raw || "").trim();
  saveLocalPdfDedication(pdfReadyState.story?.id, clean);
  updatePdfFormatUi(pdfReadyState.pendingFormat ?? pdfReadyState.format, clean);
  pdfReadyState.renderToken = ++pdfRenderSeq;
  setPdfReadyActionsBusy(true);
  setStatus($("#pdf-ready-status"), "Updating PDF with your dedication…", true);
  if (pdfDedicationDebounceTimer) window.clearTimeout(pdfDedicationDebounceTimer);
  pdfDedicationDebounceTimer = window.setTimeout(() => {
    pdfDedicationDebounceTimer = null;
    regenerateReadyPdf({ dedication: raw });
  }, 320);
});
$("#pdf-dedication-input")?.addEventListener("keydown", (event) => {
  if (event.key !== "Enter" || !pdfReadyState) return;
  event.preventDefault();
  if (pdfDedicationDebounceTimer) {
    window.clearTimeout(pdfDedicationDebounceTimer);
    pdfDedicationDebounceTimer = null;
  }
  regenerateReadyPdf({ dedication: event.currentTarget.value });
});
$("#pdf-ready-download")?.addEventListener("click", (event) => {
  if (event.currentTarget.getAttribute("aria-disabled") === "true") {
    event.preventDefault();
  }
});
$("#pdf-ready-print")?.addEventListener("click", () => {
  if (!pdfReadyState?.url) return;
  const link = document.createElement("a");
  link.href = pdfReadyState.url;
  link.target = "_blank";
  link.rel = "noopener";
  link.click();
  setStatus(
    $("#pdf-ready-status"),
    "Your browser opened or downloaded the picture-book PDF. Print from the PDF viewer, or open the downloaded file to print."
  );
});
$("#pdf-ready-share")?.addEventListener("click", async () => {
  if (!pdfReadyState?.file) return;
  const status = $("#pdf-ready-status");
  try {
    await navigator.share({
      files: [pdfReadyState.file],
      title: pdfReadyState.title,
      text: "Private family picture book from Storybox Studio",
    });
    setStatus(status, "Shared your PDF picture book.");
  } catch (err) {
    if (err?.name === "AbortError") {
      setStatus(status, "Share canceled. You can still tap Download PDF or Open / download PDF to print.");
    } else {
      setStatus(status, "Could not open Share Sheet here — tap Download PDF instead.");
    }
  }
});

async function printStorybookPdf(story, { statusEl = null, buttonEl = null } = {}) {
  const reader = globalThis.StoryboxBookReader;
  if (!story || !reader) return;
  if (story.approved !== true) {
    if (statusEl) setStatus(statusEl, "Approve this story before printing a keepsake picture book.");
    return;
  }
  if (state.illustratingStory?.id === story.id) {
    if (statusEl) {
      setStatus(
        statusEl,
        "Watercolor illustrations are still painting — wait a moment for them to finish so all artwork appears in your PDF."
      );
    }
    return;
  }
  const originalLabel = buttonEl?.textContent || "";
  if (buttonEl) {
    buttonEl.disabled = true;
    buttonEl.textContent = "Preparing PDF…";
  }
  if (statusEl) setStatus(statusEl, "Formatting your printable watercolor picture book…", true);
  try {
    const { layout, spreads } = getStoryDisplaySpreads(story);
    const hasCurrentArt = story.hasIllustrations === true;
    const blobs = hasCurrentArt ? await getStoryIllustrations(story.id, spreads.length, layout) : [];
    let includeArt = hasCurrentArt;
    if (hasCurrentArt) {
      const missingBeforePrint = blobs.filter((blob) => !blob).length;
      if (missingBeforePrint > 0) {
        if (
          !window.confirm(
            `Only ${spreads.length - missingBeforePrint} of ${spreads.length} watercolor illustrations are finished on this device. Export a text-only PDF for now?`
          )
        ) {
          if (statusEl) {
            setStatus(
              statusEl,
              "PDF export paused. Finish painting every watercolor illustration before printing."
            );
          }
          return;
        }
        includeArt = false;
      }
    }
    let missingArtCount = 0;
    const dataUrls = await Promise.all(
      spreads.map(async (_, idx) => {
        const blob = includeArt ? blobs[idx] : null;
        if (!blob) {
          if (includeArt) missingArtCount += 1;
          return "";
        }
        try {
          return await blobToDataUrl(blob);
        } catch {
          if (includeArt) missingArtCount += 1;
          return "";
        }
      })
    );
    const missingArtNote =
      includeArt && missingArtCount > 0
        ? ` Note: ${missingArtCount} of ${spreads.length} approved watercolor illustrations are saved on another device and were omitted.`
        : !includeArt
          ? " Text-only edition (paint and approve artwork on this device to include watercolor illustrations in the PDF)."
          : "";
    if (
      includeArt &&
      missingArtCount > 0 &&
      !window.confirm(
        `${missingArtCount} of ${spreads.length} approved watercolor illustrations are not on this device. Continue with an incomplete picture book?`
      )
    ) {
      if (statusEl) setStatus(statusEl, "Printing canceled. Open this story on the device where its artwork was created.");
      return;
    }

    const slug = (story.title || "storybox-book").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "storybox-book";
    const initialFormat = "letter";
    const initialSpec = reader.getPdfFormatSpec(initialFormat);
    const initialDedication = reader.sanitizePdfDedication(loadLocalPdfDedication(story.id));
    const filename = `${slug}-${initialSpec.filenameSuffix}.pdf`;
    const pdfBlob = await reader.renderStorybookPdfBlob(story, spreads, dataUrls, {
      format: initialFormat,
      dedication: initialDedication,
    });

    if (pdfDedicationDebounceTimer) {
      window.clearTimeout(pdfDedicationDebounceTimer);
      pdfDedicationDebounceTimer = null;
    }
    if (pdfReadyState?.url) URL.revokeObjectURL(pdfReadyState.url);
    pdfReadyState = {
      url: "",
      file: null,
      filename,
      slug,
      format: initialFormat,
      pendingFormat: initialFormat,
      dedication: initialDedication,
      story,
      spreads,
      dataUrls,
      renderToken: ++pdfRenderSeq,
      title: `${story.title || "Storybox Story"} — Picture Book`,
      trigger: buttonEl || document.activeElement,
    };
    const canShareFile = applyReadyPdfBlob(pdfBlob, { filename, format: initialFormat });

    const modal = $("#pdf-ready-modal");
    const downloadLink = $("#pdf-ready-download");
    const shareBtn = $("#pdf-ready-share");
    const detailEl = $("#pdf-ready-detail");
    const modalTitle = $("#pdf-ready-title");
    const dedicationInput = $("#pdf-dedication-input");
    if (modalTitle) modalTitle.textContent = `${story.title || "Your picture book"} (PDF)`;
    if (detailEl) {
      detailEl.textContent = `Your keepsake picture book PDF is ready.${missingArtNote}`;
    }
    if (dedicationInput) dedicationInput.value = initialDedication;
    updatePdfFormatUi(initialFormat, initialDedication);
    setPdfReadyActionsBusy(false);
    setStatus($("#pdf-ready-status"), "");
    if (modal) {
      modal.classList.remove("hidden");
      (canShareFile ? shareBtn : downloadLink)?.focus?.();
    }

    if (statusEl) {
      setStatus(
        statusEl,
        `Keepsake PDF ready — download it, share/AirPrint it, or open the PDF to print.${missingArtNote}`
      );
    }
  } catch (err) {
    if (statusEl) setStatus(statusEl, err?.message || "Could not prepare printable book.");
  } finally {
    if (buttonEl) {
      buttonEl.disabled = false;
      buttonEl.textContent = originalLabel || "Print / PDF book";
    }
  }
}

function getModalChapterAudioStarts() {
  if (!modalState || modalState.voiceSource !== "ai") return null;
  return modalState.story?.chapterAudioStarts || null;
}

function getModalAudioDuration(audio) {
  if (audio && Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
  if (modalState?.voiceSource === "family" && Number.isFinite(modalState.familyDurationSeconds) && modalState.familyDurationSeconds > 0) {
    return modalState.familyDurationSeconds;
  }
  return 0;
}

function getModalSpreadWindow(index) {
  if (!modalState) return { start: 0, end: 10 };
  if (modalState.hasAudio) {
    const audio = $("#storybook-audio");
    const duration = getModalAudioDuration(audio);
    if (duration > 0) {
      const starts = spreadStartTimes(modalState.spreads, duration, getModalChapterAudioStarts());
      const start = starts[index] || 0;
      const end = starts[index + 1] ?? duration;
      return { start, end: Math.max(start + 0.5, end) };
    }
  }
  const stepSec = (modalState.autoAdvanceStepMs || 10000) / 1000;
  return { start: 0, end: stepSec };
}

function applyReadAlongHighlightIndex(activeIdx) {
  const container = $("#storybook-caption-text");
  if (!container) return;
  const spans = container.querySelectorAll(".read-along-sentence");
  spans.forEach((span, idx) => {
    span.classList.toggle("active", idx === activeIdx);
    span.classList.toggle("spoken", activeIdx >= 0 && idx < activeIdx);
  });
}

function getSpreadNarrationLeadIn(spread, index) {
  if (!modalState?.hasAudio || !spread) return "";
  const prev = index > 0 ? modalState.spreads?.[index - 1] : null;
  const isFirstOfChapter = !prev || prev.chapterIndex !== spread.chapterIndex;
  if (!isFirstOfChapter) return "";
  const title = String(spread.chapterTitle || "").trim();
  if (!title) return "";
  return /[.!?]$/.test(title) ? title : `${title}.`;
}

function updateReadAlongFromAudio() {
  if (!modalState || !readAlongPreferred || !modalState.hasAudio) return;
  const reader = globalThis.StoryboxBookReader;
  if (!reader || !modalState.sentenceTimings?.length) return;
  const audio = $("#storybook-audio");
  if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  const spread = modalState.spreads?.[modalState.index];
  const { start, end } = getModalSpreadWindow(modalState.index);
  const timings = reader.computeSentenceTimings(modalState.currentSentences || [], start, end, {
    leadInText: getSpreadNarrationLeadIn(spread, modalState.index),
  });
  modalState.sentenceTimings = timings;
  const activeIdx = reader.activeSentenceIndexAtTime(timings, audio.currentTime);
  applyReadAlongHighlightIndex(activeIdx);
}

function startNoAudioReadAlong(index) {
  stopReadAlongNoAudioTimer();
  applyReadAlongHighlightIndex(-1);
}

function renderStorybookCaptionText(spread, index) {
  const captionBox = $("#storybook-caption");
  const textEl = $("#storybook-caption-text");
  if (!textEl) return;
  const reader = globalThis.StoryboxBookReader;
  const rawText = spread?.text || "";
  if (!readAlongPreferred || !reader) {
    captionBox?.classList.remove("read-along-active");
    textEl.textContent = rawText;
    if (modalState) {
      modalState.currentSentences = [];
      modalState.sentenceTimings = [];
    }
    stopReadAlongNoAudioTimer();
    return;
  }
  captionBox?.classList.add("read-along-active");
  const sentences = reader.splitReadAlongSentences(rawText);
  const { start, end } = getModalSpreadWindow(index);
  const leadInText = getSpreadNarrationLeadIn(spread, index);
  const timings = reader.computeSentenceTimings(sentences, start, end, { leadInText });
  if (modalState) {
    modalState.currentSentences = sentences;
    modalState.sentenceTimings = timings;
  }
  const hadFocus = textEl.contains(document.activeElement);
  textEl.innerHTML = "";
  sentences.forEach((sentence, sIdx) => {
    const el = document.createElement(modalState?.hasAudio ? "button" : "span");
    if (modalState?.hasAudio) {
      el.type = "button";
      el.setAttribute("aria-label", `Read from: ${sentence}`);
    }
    el.className = `read-along-sentence${modalState?.hasAudio ? " clickable" : ""}`;
    el.dataset.sentenceIndex = String(sIdx);
    el.textContent = sentence;
    if (modalState?.hasAudio) {
      el.title = "Tap to hear from this sentence";
      el.addEventListener("click", () => {
        const audio = $("#storybook-audio");
        if (!modalState || !audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
        const win = getModalSpreadWindow(modalState.index);
        const curSpread = modalState.spreads?.[modalState.index];
        const freshTimings = reader.computeSentenceTimings(modalState.currentSentences || [], win.start, win.end, {
          leadInText: getSpreadNarrationLeadIn(curSpread, modalState.index),
        });
        const target = freshTimings[sIdx]?.start;
        if (Number.isFinite(target)) {
          audio.currentTime = Math.min(Math.max(0, audio.duration - 0.05), target + 0.02);
          applyReadAlongHighlightIndex(sIdx);
          audio.play()
            .then(() => setStorybookPlaying(true))
            .catch(() => setStatus($("#storybook-status"), "Playback could not start. Press Play to try again."));
        }
      });
    }
    textEl.append(el);
    if (sIdx < sentences.length - 1) textEl.append(document.createTextNode(" "));
  });
  if (hadFocus && modalState?.hasAudio) {
    textEl.querySelector(".read-along-sentence")?.focus({ preventScroll: true });
  }
  if (modalState?.hasAudio) {
    updateReadAlongFromAudio();
  } else if (modalState?.playing) {
    startNoAudioReadAlong(index);
  }
}
let modalFxRaf = 0;

function stopModalCinemaFx() {
  if (modalFxRaf) {
    window.cancelAnimationFrame(modalFxRaf);
    modalFxRaf = 0;
  }
  const fxCanvas = $("#storybook-fx-canvas");
  if (fxCanvas) {
    const ctx = fxCanvas.getContext("2d");
    if (ctx) ctx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
    fxCanvas.classList.add("hidden");
  }
}

function startModalCinemaFx() {
  const cinema = globalThis.StoryboxCinema;
  const fxCanvas = $("#storybook-fx-canvas");
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) return;
  if (!cinema || !fxCanvas || !modalState?.preferMovie || !modalState.playing) return;
  if (modalFxRaf) return;
  fxCanvas.classList.remove("hidden");
  const ctx = fxCanvas.getContext("2d");
  const startedAt = performance.now();
  const loop = () => {
    if (!modalState?.playing || !modalState.preferMovie) {
      modalFxRaf = 0;
      return;
    }
    const rect = fxCanvas.getBoundingClientRect();
    const targetW = Math.max(320, Math.round(rect.width || 640));
    const targetH = Math.max(180, Math.round(rect.height || 360));
    if (fxCanvas.width !== targetW || fxCanvas.height !== targetH) {
      fxCanvas.width = targetW;
      fxCanvas.height = targetH;
    }
    ctx.clearRect(0, 0, fxCanvas.width, fxCanvas.height);
    const t = (performance.now() - startedAt) / 1000;
    cinema.drawAtmosphericParticles(ctx, fxCanvas.width, fxCanvas.height, modalState.particles, t, modalState.mood);
    modalFxRaf = window.requestAnimationFrame(loop);
  };
  modalFxRaf = window.requestAnimationFrame(loop);
}

function setStorybookPlaying(playing) {
  if (!modalState) return;
  modalState.playing = playing;
  $("#storybook-play").textContent = playing ? "Pause" : "Play";
  $("#storybook-image").classList.toggle("paused", !playing);
  const video = $("#storybook-video");
  if (video && !video.classList.contains("hidden")) {
    if (playing) video.play().catch(() => {});
    else video.pause();
  }
  if (modalState.preferMovie) {
    if (playing) {
      modalCinemaScore?.start();
      startModalCinemaFx();
    } else {
      modalCinemaScore?.pause();
      if (modalFxRaf) {
        window.cancelAnimationFrame(modalFxRaf);
        modalFxRaf = 0;
      }
    }
  }
}

function scheduleNoAudioBridge() {
  if (modalBridgeTimer) {
    clearTimeout(modalBridgeTimer);
    modalBridgeTimer = null;
  }
  if (!modalState || !modalState.playing || !modalState.preferMovie || modalState.hasAudio) return;
  const idx = modalState.index;
  if (!modalState.movieUrls?.[idx]) return;
  if (modalState.bridgeStartedForIndex === idx) return;
  const stepMs = Number(modalState.autoAdvanceStepMs) || 10000;
  const video = $("#storybook-video");
  const clipSec =
    video && Number.isFinite(video.duration) && video.duration > 0.5
      ? video.duration
      : state.moviePilot?.clipDurationSeconds || 8;
  const bridgeMs = clipSec * 1000;
  const delayMs = Math.max(0, stepMs - bridgeMs);
  modalBridgeTimer = window.setTimeout(() => {
    if (modalState && modalState.playing && modalState.index === idx && modalState.bridgeStartedForIndex !== idx) {
      activateModalBridgeVideo(idx);
    }
  }, delayMs);
}

function activateModalBridgeVideo(clamped) {
  if (!modalState || modalState.index !== clamped) return;
  const movieUrl = modalState.preferMovie ? modalState.movieUrls?.[clamped] : null;
  const video = $("#storybook-video");
  const img = $("#storybook-image");
  const fallback = $("#storybook-fallback");
  if (!movieUrl || !video) return;
  modalState.bridgeStartedForIndex = clamped;
  video.loop = Boolean(modalState.preferMovie);
  video.muted = true;
  video.onerror = () => {
    if (modalState && modalState.index === clamped) {
      video.pause();
      video.classList.add("hidden");
      if (modalState.urls?.[clamped]) img.classList.remove("hidden");
    }
  };
  if (video.src !== movieUrl) {
    video.src = movieUrl;
    video.load();
  } else if (video.error) {
    return;
  }
  try {
    video.currentTime = 0;
  } catch {}
  fallback.classList.add("hidden");
  img.classList.add("hidden");
  video.classList.remove("hidden");
  if (modalState.playing) {
    video.play().catch(() => {
      if (!video.muted) {
        video.muted = true;
        video.play().catch(() => {
          if (modalState && modalState.index === clamped && video.error) {
            video.classList.add("hidden");
            if (modalState.urls?.[clamped]) img.classList.remove("hidden");
          }
        });
        return;
      }
      if (modalState && modalState.index === clamped && video.error) {
        video.classList.add("hidden");
        if (modalState.urls?.[clamped]) img.classList.remove("hidden");
      }
    });
  }
}

function renderStorybookWonderDrawer(spread, index) {
  const drawer = $("#storybook-wonder-drawer");
  const sc = globalThis.StoryboxStoryCircle;
  if (!drawer || !sc?.buildPauseAndWonderGuide || !modalState) return;
  const guide = sc.buildPauseAndWonderGuide({
    story: modalState.story,
    spread,
    spreadIndex: index,
    totalSpreads: modalState.spreads.length,
  });
  const focusEl = $("#storybook-wonder-focus");
  if (focusEl) {
    focusEl.textContent = guide.focusLabel || "Dialogic Reading Prompts";
  }
  const stwEl = $("#storybook-wonder-stw");
  if (stwEl) {
    stwEl.innerHTML = [
      { label: "See", text: guide.seeThinkWonder.see },
      { label: "Think", text: guide.seeThinkWonder.think },
      { label: "Wonder", text: guide.seeThinkWonder.wonder },
    ]
      .map(
        (item) =>
          `<div class="wonder-stw-row"><dt>${escapeHtml(item.label)}</dt><dd>${escapeHtml(item.text)}</dd></div>`
      )
      .join("");
  }
  const wordsEl = $("#storybook-wonder-words");
  if (wordsEl) {
    wordsEl.innerHTML = (guide.richWords || [])
      .map(
        (entry) =>
          `<li><strong>${escapeHtml(entry.word)}</strong><span>${escapeHtml(entry.meaning)}</span></li>`
      )
      .join("");
  }
  const activityEl = $("#storybook-wonder-activity");
  if (activityEl && guide.activity) {
    const hhhParts = [
      guide.activity.head ? `<span><strong>Head:</strong> ${escapeHtml(guide.activity.head)}</span>` : "",
      guide.activity.heart ? `<span><strong>Heart:</strong> ${escapeHtml(guide.activity.heart)}</span>` : "",
      guide.activity.hand ? `<span><strong>Hand:</strong> ${escapeHtml(guide.activity.hand)}</span>` : "",
    ]
      .filter(Boolean)
      .join("");
    activityEl.innerHTML = `
      <div class="wonder-activity-head">
        <span class="wonder-activity-badge">2-min screen-free · Head, Heart &amp; Hand</span>
        <h4>${escapeHtml(guide.activity.title)}</h4>
      </div>
      <p>${escapeHtml(guide.activity.description)}</p>
      ${hhhParts ? `<div class="wonder-hhh-grid">${hhhParts}</div>` : ""}
    `;
  }
}

function setStorybookWonderOpen(isOpen, { pauseIfPlaying = false } = {}) {
  const drawer = $("#storybook-wonder-drawer");
  const toggleBtn = $("#storybook-toggle-wonder");
  const noteEl = $("#storybook-wonder-note");
  if (!drawer || !toggleBtn) return;
  const nextOpen = Boolean(isOpen);
  drawer.classList.toggle("hidden", !nextOpen);
  toggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
  toggleBtn.classList.toggle("is-active", nextOpen);
  if (!nextOpen) {
    if (noteEl) {
      noteEl.classList.add("hidden");
    }
    return;
  }
  if (modalState) {
    const spread = modalState.spreads[modalState.index];
    renderStorybookWonderDrawer(spread, modalState.index);
    if (pauseIfPlaying && modalState.playing) {
      stopStorybookAutoAdvance();
      stopReadAlongNoAudioTimer();
      if (modalState.hasAudio) $("#storybook-audio")?.pause();
      setStorybookPlaying(false);
      if (noteEl) {
        const noteText = $("#storybook-wonder-note-text");
        if (noteText) noteText.textContent = "Paused for a quick chat — tap Resume story when you're ready.";
        noteEl.classList.remove("hidden");
      }
    } else if (noteEl) {
      noteEl.classList.add("hidden");
    }
  }
}

function renderStorybookChapter(index, { seekAudio = false } = {}) {
  if (!modalState) return;
  const { spreads, urls, movieUrls, preferMovie } = modalState;
  const prevIndex = modalState.index;
  const clamped = Math.max(0, Math.min(spreads.length - 1, index));
  modalState.index = clamped;
  if (clamped !== prevIndex || seekAudio) {
    modalState.bridgeStartedForIndex = -1;
  }
  if (preferMovie && modalState.playing && clamped !== prevIndex) {
    modalCinemaScore?.playTransitionChime();
  }
  const spread = spreads[clamped];
  const movieUrl = preferMovie ? movieUrls?.[clamped] : null;
  const bridgeBadge = movieUrl
    ? clamped < spreads.length - 1
      ? " · Animated scene bridge"
      : " · Animated closing clip"
    : "";
  $("#storybook-chapter-label").textContent = `Scene ${clamped + 1} of ${spreads.length} · Chapter ${spread.chapterIndex + 1}${bridgeBadge}`;
  $("#storybook-caption-title").textContent = spread.chapterTitle || `Chapter ${spread.chapterIndex + 1}`;
  renderStorybookCaptionText(spread, clamped);
  renderStorybookWonderDrawer(spread, clamped);
  $("#storybook-prev").disabled = clamped === 0;
  $("#storybook-next").disabled = clamped === spreads.length - 1;

  $$("#storybook-dots .storybook-dot").forEach((dot, dotIndex) => {
    dot.setAttribute("aria-selected", String(dotIndex === clamped));
  });

  const img = $("#storybook-image");
  const video = $("#storybook-video");
  const fallback = $("#storybook-fallback");
  const url = urls[clamped];
  if (preferMovie && movieUrl && video) {
    activateModalBridgeVideo(clamped);
  } else if (url) {
    if (video) {
      video.pause();
      video.loop = false;
      video.classList.add("hidden");
      if (movieUrl && video.src !== movieUrl) {
        video.src = movieUrl;
        video.load();
      }
    }
    fallback.classList.add("hidden");
    img.classList.remove("hidden");
    if (img.src !== url) {
      img.classList.add("fading");
      window.setTimeout(() => {
        if (!modalState || modalState.index !== clamped) return;
        img.src = url;
        img.alt = `Scene ${clamped + 1}: ${spread.chapterTitle} watercolor illustration`;
        img.className = `storybook-image motion-${clamped % 4}${modalState.playing ? "" : " paused"}`;
      }, 120);
    } else {
      img.className = `storybook-image motion-${clamped % 4}${modalState.playing ? "" : " paused"}`;
    }
  } else {
    if (video) {
      video.pause();
      video.classList.add("hidden");
    }
    img.classList.add("hidden");
    fallback.classList.remove("hidden");
  }

  if (seekAudio && modalState.hasAudio) {
    const audio = $("#storybook-audio");
    const duration = getModalAudioDuration(audio);
    if (duration > 0) {
      const starts = spreadStartTimes(spreads, duration, getModalChapterAudioStarts());
      const target = clamped === 0 ? 0 : Math.min(Math.max(0, duration - 0.05), (starts[clamped] || 0) + 0.05);
      audio.currentTime = target;
    }
  } else if (!modalState.hasAudio && modalState.playing && modalState.preferMovie) {
    scheduleNoAudioBridge();
  }

  if (clamped === spreads.length - 1 && !modalState.completedTracked) {
    modalState.completedTracked = true;
    trackPilotEvent("storybook_completed");
  }
}

async function openStorybookModal(story, startIndex = 0, triggerElement = null, { preferMovie = story?.movieApproved === true } = {}) {
  closeStorybookModal();
  modalTrigger = triggerElement;
  const { layout, spreads } = getStoryDisplaySpreads(story);
  const blobs = await getStoryIllustrations(story.id, spreads.length, layout);
  const urls = blobs.map((blob) => {
    if (!blob) return null;
    const url = URL.createObjectURL(blob);
    modalIllustrationUrls.add(url);
    return url;
  });
  const heroSet = new Set(getStoryMovieShots(story, spreads));
  const clipBlobs = preferMovie
    ? await getStoryMovieClips(story.id, spreads.length, storyContentDigest(story))
    : [];
  const movieUrls = clipBlobs.map((blob, index) => {
    if (!blob || !heroSet.has(index)) return null;
    const url = URL.createObjectURL(blob);
    modalMovieUrls.add(url);
    return url;
  });

  const familyApi = getFamilyVoiceApi();
  let audioBlob = null;
  if (story.hasAudio) {
    audioBlob = await getStoryAudio(story.id).catch(() => null);
  }
  let familyRecord = null;
  if (familyApi) {
    familyRecord = await familyApi.getFamilyVoice(story.id).catch(() => null);
  }
  if (audioBlob) {
    modalAudioUrl = URL.createObjectURL(audioBlob);
  }
  if (familyRecord?.blob) {
    modalFamilyAudioUrl = URL.createObjectURL(familyRecord.blob);
  }
  const preferredVoice = familyApi ? familyApi.getStoryVoicePreference(story.id) : "";
  const voiceResolution = familyApi
    ? familyApi.resolveVoiceSource({
        preferred: preferredVoice,
        hasAiAudio: Boolean(modalAudioUrl),
        hasFamilyAudio: Boolean(modalFamilyAudioUrl),
      })
    : {
        active: modalAudioUrl ? "ai" : null,
        showToggle: false,
        canUseAi: Boolean(modalAudioUrl),
        canUseFamily: false,
      };
  const activeModalUrl =
    voiceResolution.active === "family"
      ? modalFamilyAudioUrl
      : voiceResolution.active === "ai"
        ? modalAudioUrl
        : null;
  const audio = $("#storybook-audio");
  if (activeModalUrl) {
    audio.src = activeModalUrl;
    audio.load();
  } else {
    audio.removeAttribute("src");
    audio.load();
  }

  const cinema = globalThis.StoryboxCinema;
  const mood = cinema ? cinema.inferStoryMood(story) : null;
  modalState = {
    story,
    spreads,
    urls,
    movieUrls,
    preferMovie: Boolean(preferMovie && movieUrls.some(Boolean)),
    mood,
    particles: cinema ? cinema.createParticleField(mood, 24) : [],
    index: startIndex,
    playing: false,
    hasAudio: Boolean(activeModalUrl),
    voiceSource: voiceResolution.active,
    hasAiAudio: Boolean(modalAudioUrl),
    hasFamilyAudio: Boolean(modalFamilyAudioUrl),
    familyReaderLabel: familyRecord?.readerLabel || "",
    familyDurationSeconds: Number(familyRecord?.durationSeconds) || 0,
    completedTracked: false,
  };
  syncStorybookVoiceToggleUi();
  modalCinemaScore?.stop();
  modalCinemaScore = modalState.preferMovie && cinema ? cinema.createLiveCinemaScore(mood) : null;
  if (modalCinemaScore) modalCinemaScore.setEnabled(cinemaScorePreferred);
  const scoreBtn = $("#storybook-toggle-score");
  if (scoreBtn) {
    scoreBtn.classList.toggle("hidden", !modalCinemaScore);
    scoreBtn.textContent = cinemaScorePreferred ? "Music: On" : "Music: Off";
  }

  $("#storybook-title").textContent = story.title;
  $("#storybook-dots").innerHTML = spreads.map((spread, i) => `
    <button type="button" class="storybook-dot" role="tab" aria-selected="false" data-storybook-dot="${i}" aria-label="Scene ${i + 1}: Chapter ${spread.chapterIndex + 1}">
      ${i + 1}
    </button>
  `).join("");
  $$("#storybook-dots .storybook-dot").forEach((dot) => {
    dot.addEventListener("click", () => {
      renderStorybookChapter(Number(dot.dataset.storybookDot), { seekAudio: true });
    });
  });

  const hideCaptionInMovie = Boolean(modalState.preferMovie && modalState.hasAudio);
  $("#storybook-caption").classList.toggle("hidden", hideCaptionInMovie);
  $("#toggle-captions").textContent = hideCaptionInMovie ? "Show text" : "Hide text";
  setStorybookWonderOpen(false);
  const readAlongBtn = $("#storybook-toggle-read-along");
  if (readAlongBtn) {
    readAlongBtn.textContent = readAlongPreferred ? "Read-Along: On" : "Read-Along: Off";
    readAlongBtn.setAttribute("aria-pressed", readAlongPreferred ? "true" : "false");
  }
  const showModalMovieExport = Boolean(modalState.preferMovie && story.movieApproved === true);
  $("#storybook-download-movie")?.classList.toggle("hidden", !showModalMovieExport);
  $("#storybook-share-movie")?.classList.toggle("hidden", !showModalMovieExport);
  const optionsDisclosure = $("#storybook-options-disclosure");
  if (optionsDisclosure) optionsDisclosure.open = false;
  const alreadyVoted = localStorage.getItem("storybox-video-vote") === "1";
  if ($("#video-interest-yes")) $("#video-interest-yes").disabled = alreadyVoted;
  if ($("#video-interest-no")) $("#video-interest-no").disabled = alreadyVoted;
  if ($("#video-interest-status")) {
    setStatus(
      $("#video-interest-status"),
      alreadyVoted ? "Thanks — your free pilot vote has already been counted on this browser." : ""
    );
  }
  setStatus(
    $("#storybook-status"),
    modalState.preferMovie
      ? modalState.hasAudio
        ? "Animated short film mode. Press Play to watch your 1080p motion picture with narration."
        : "Animated short film mode. Press Play to watch your 1080p motion picture."
      : modalState.hasAudio
        ? modalState.voiceSource === "family"
          ? `Playing your private family voice${modalState.familyReaderLabel ? ` (${modalState.familyReaderLabel})` : ""}. Pages turn gently at an estimated pace—tap Next or Previous anytime.`
          : "Synced with your saved narration. Press Play to watch and listen together."
        : "Read-aloud picture book mode. Press Play for gentle page turns, or add narration in Create."
  );

  if (modalState.hasAudio && startIndex > 0) {
    const seekToStart = () => {
      const duration = getModalAudioDuration(audio);
      if (!modalState || duration <= 0) return;
      const starts = spreadStartTimes(spreads, duration, getModalChapterAudioStarts());
      const target = Math.min(Math.max(0, duration - 0.05), (starts[modalState.index] || 0) + 0.05);
      audio.currentTime = target;
    };
    if (audio.readyState >= 1) seekToStart();
    else audio.addEventListener("loadedmetadata", seekToStart, { once: true });
  }

  setBackgroundInert(true);
  $("#storybook-modal").classList.remove("hidden");
  document.body.style.overflow = "hidden";
  renderStorybookChapter(startIndex);
  if (modalState.preferMovie) {
    $("#storybook-play")?.click();
  }
  $("#close-storybook").focus();
}

function setBackgroundInert(isInert) {
  [".skip-link", "header", "main", "footer"].forEach((selector) => {
    const element = $(selector);
    if (element) element.inert = isInert;
  });
}

function closeStorybookModal() {
  stopStorybookAutoAdvance();
  stopReadAlongNoAudioTimer();
  stopModalCinemaFx();
  modalCinemaScore?.stop();
  modalCinemaScore = null;
  const audio = $("#storybook-audio");
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
  }
  const video = $("#storybook-video");
  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
    video.classList.add("hidden");
  }
  if (modalAudioUrl) {
    URL.revokeObjectURL(modalAudioUrl);
    modalAudioUrl = null;
  }
  if (modalFamilyAudioUrl) {
    URL.revokeObjectURL(modalFamilyAudioUrl);
    modalFamilyAudioUrl = null;
  }
  $("#storybook-voice-toggle")?.classList.add("hidden");
  modalIllustrationUrls.forEach((url) => URL.revokeObjectURL(url));
  modalIllustrationUrls.clear();
  modalMovieUrls.forEach((url) => URL.revokeObjectURL(url));
  modalMovieUrls.clear();
  modalState = null;
  setStorybookWonderOpen(false);
  $("#storybook-modal").classList.add("hidden");
  setBackgroundInert(false);
  document.body.style.overflow = "";
  if (modalTrigger && typeof modalTrigger.focus === "function") {
    modalTrigger.focus();
  }
  modalTrigger = null;
}

$("#close-storybook").addEventListener("click", closeStorybookModal);
$("#storybook-modal").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closeStorybookModal();
});
document.addEventListener("keydown", (event) => {
  if (!modalState || pdfReadyState) return;
  if (event.key === "Escape") {
    closeStorybookModal();
    return;
  }
  if (event.key === "Tab") {
    const focusable = [
      ...$("#storybook-modal").querySelectorAll(
        'button:not([disabled]):not(.hidden), [href], [tabindex]:not([tabindex="-1"])'
      ),
    ].filter((el) => el.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
    return;
  }
  if (event.key === "ArrowLeft") renderStorybookChapter(modalState.index - 1, { seekAudio: true });
  if (event.key === "ArrowRight") renderStorybookChapter(modalState.index + 1, { seekAudio: true });
});

$("#storybook-prev").addEventListener("click", () => {
  if (modalState) renderStorybookChapter(modalState.index - 1, { seekAudio: true });
});
$("#storybook-next").addEventListener("click", () => {
  if (modalState) renderStorybookChapter(modalState.index + 1, { seekAudio: true });
});
$("#toggle-captions").addEventListener("click", () => {
  const hidden = $("#storybook-caption").classList.toggle("hidden");
  $("#toggle-captions").textContent = hidden ? "Show text" : "Hide text";
});
$("#storybook-toggle-wonder")?.addEventListener("click", () => {
  const drawer = $("#storybook-wonder-drawer");
  if (!drawer) return;
  const shouldOpen = drawer.classList.contains("hidden");
  setStorybookWonderOpen(shouldOpen, { pauseIfPlaying: true });
  if (shouldOpen) drawer.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
});
$("#storybook-wonder-close")?.addEventListener("click", () => {
  setStorybookWonderOpen(false);
  $("#storybook-toggle-wonder")?.focus();
});
$("#storybook-wonder-resume")?.addEventListener("click", () => {
  setStorybookWonderOpen(false);
  if (modalState && !modalState.playing) {
    $("#storybook-play")?.click();
  }
  $("#storybook-play")?.focus();
});
$("#storybook-toggle-score")?.addEventListener("click", () => {
  if (!modalCinemaScore) return;
  const next = !modalCinemaScore.isEnabled();
  cinemaScorePreferred = next;
  modalCinemaScore.setEnabled(next);
  const video = $("#storybook-video");
  if (video) {
    video.muted = true;
  }
  $("#storybook-toggle-score").textContent = next ? "Music: On" : "Music: Off";
  if (modalState?.story?.id) invalidateExportedMovieCache(modalState.story.id);
});

$("#storybook-toggle-read-along")?.addEventListener("click", () => {
  readAlongPreferred = !readAlongPreferred;
  const btn = $("#storybook-toggle-read-along");
  if (btn) {
    btn.textContent = readAlongPreferred ? "Read-Along: On" : "Read-Along: Off";
    btn.setAttribute("aria-pressed", readAlongPreferred ? "true" : "false");
  }
  if (readAlongPreferred) {
    $("#storybook-caption")?.classList.remove("hidden");
    $("#toggle-captions").textContent = "Hide text";
  }
  if (modalState) {
    const spread = modalState.spreads[modalState.index];
    renderStorybookCaptionText(spread, modalState.index);
  }
});

$("#storybook-print-book")?.addEventListener("click", (event) => {
  if (!modalState?.story) return;
  printStorybookPdf(modalState.story, {
    statusEl: $("#storybook-status"),
    buttonEl: event.currentTarget,
  });
});

function syncStorybookVoiceToggleUi() {
  const toggle = $("#storybook-voice-toggle");
  const aiBtn = $("#storybook-voice-ai");
  const familyBtn = $("#storybook-voice-family");
  if (!toggle || !aiBtn || !familyBtn || !modalState) return;
  toggle.classList.toggle("hidden", !modalState.hasFamilyAudio);
  aiBtn.disabled = !modalState.hasAiAudio;
  familyBtn.disabled = !modalState.hasFamilyAudio;
  aiBtn.setAttribute("aria-pressed", String(modalState.voiceSource === "ai"));
  familyBtn.setAttribute("aria-pressed", String(modalState.voiceSource === "family"));
  familyBtn.textContent = modalState.familyReaderLabel
    ? `Family voice (${modalState.familyReaderLabel})`
    : "Family voice";
}

async function switchStorybookVoiceSource(nextSource) {
  if (!modalState) return;
  if (nextSource === "ai" && !modalState.hasAiAudio) return;
  if (nextSource === "family" && !modalState.hasFamilyAudio) return;
  if (modalState.voiceSource === nextSource) return;

  const wasPlaying = modalState.playing;
  const audio = $("#storybook-audio");
  audio.pause();
  stopStorybookAutoAdvance();
  stopReadAlongNoAudioTimer();

  modalState.voiceSource = nextSource;
  const nextUrl = nextSource === "family" ? modalFamilyAudioUrl : modalAudioUrl;
  modalState.hasAudio = Boolean(nextUrl);
  const api = getFamilyVoiceApi();
  if (api && modalState.story?.id) {
    api.setStoryVoicePreference(modalState.story.id, nextSource);
  }
  syncStorybookVoiceToggleUi();

  if (nextUrl) {
    audio.src = nextUrl;
    audio.load();
    const seekAfterLoad = () => {
      const duration = getModalAudioDuration(audio);
      if (!modalState || duration <= 0) return;
      const starts = spreadStartTimes(modalState.spreads, duration, getModalChapterAudioStarts());
      const target = modalState.index === 0 ? 0 : Math.min(Math.max(0, duration - 0.05), (starts[modalState.index] || 0) + 0.05);
      audio.currentTime = target;
    };
    if (audio.readyState >= 1) seekAfterLoad();
    else audio.addEventListener("loadedmetadata", seekAfterLoad, { once: true });
  }

  setStatus(
    $("#storybook-status"),
    nextSource === "family"
      ? `Playing your private family voice${modalState.familyReaderLabel ? ` (${modalState.familyReaderLabel})` : ""}. Pages turn gently at an estimated pace—tap Next or Previous anytime.`
      : "Synced with your saved narration. Press Play to watch and listen together."
  );

  if (wasPlaying && nextUrl) {
    try {
      await audio.play();
      setStorybookPlaying(true);
    } catch {
      setStorybookPlaying(false);
    }
  } else {
    setStorybookPlaying(false);
  }
}

$("#storybook-voice-ai")?.addEventListener("click", () => switchStorybookVoiceSource("ai"));
$("#storybook-voice-family")?.addEventListener("click", () => switchStorybookVoiceSource("family"));

$("#storybook-play").addEventListener("click", async () => {
  if (!modalState) return;
  if (modalState.playing) {
    stopStorybookAutoAdvance();
    stopReadAlongNoAudioTimer();
    if (modalState.hasAudio) $("#storybook-audio").pause();
    setStorybookPlaying(false);
    return;
  }
  if (modalState.hasAudio) {
    const audio = $("#storybook-audio");
    const duration = getModalAudioDuration(audio);
    if (audio.currentTime === 0 && modalState.index > 0 && duration > 0) {
      const starts = spreadStartTimes(modalState.spreads, duration, getModalChapterAudioStarts());
      audio.currentTime = Math.min(Math.max(0, duration - 0.05), (starts[modalState.index] || 0) + 0.05);
    }
    try {
      await audio.play();
      setStorybookPlaying(true);
    } catch {
      setStatus($("#storybook-status"), "Playback could not start automatically. Press Play again.");
    }
  } else {
    setStorybookPlaying(true);
    stopStorybookAutoAdvance();
    const targetMinutes = modalState.preferMovie ? getStoryMovieTargetMinutes(modalState.story) : 0;
    const stepMs =
      modalState.preferMovie && targetMinutes > 0
        ? Math.max(10000, Math.round((targetMinutes * 60 * 1000) / Math.max(1, modalState.spreads.length)))
        : 10000;
    modalState.autoAdvanceStepMs = stepMs;
    scheduleNoAudioBridge();
    startNoAudioReadAlong(modalState.index);
    modalTimer = window.setInterval(() => {
      if (!modalState || !modalState.playing) return;
      if (modalState.index < modalState.spreads.length - 1) {
        renderStorybookChapter(modalState.index + 1);
      } else {
        stopStorybookAutoAdvance();
        setStorybookPlaying(false);
      }
    }, stepMs);
  }
});

$("#storybook-audio").addEventListener("timeupdate", () => {
  if (!modalState || !modalState.hasAudio) return;
  const audio = $("#storybook-audio");
  const duration = getModalAudioDuration(audio);
  if (audio.paused || duration <= 0) return;
  const starts = spreadStartTimes(modalState.spreads, duration, getModalChapterAudioStarts());
  let active = 0;
  for (let i = 0; i < starts.length; i += 1) {
    if (audio.currentTime + 0.04 >= starts[i]) active = i;
  }
  if (active !== modalState.index) renderStorybookChapter(active);
  updateReadAlongFromAudio();
  if (modalState.preferMovie && modalState.movieUrls?.[active] && modalState.bridgeStartedForIndex !== active) {
    const spreadStart = starts[active] || 0;
    const spreadEnd = starts[active + 1] ?? audio.duration;
    const video = $("#storybook-video");
    const clipDur =
      video && Number.isFinite(video.duration) && video.duration > 0.5
        ? video.duration
        : state.moviePilot?.clipDurationSeconds || 8;
    const bridgeTriggerAt = Math.max(spreadStart, spreadEnd - clipDur - 0.15);
    if (audio.currentTime >= bridgeTriggerAt) {
      activateModalBridgeVideo(active);
    }
  }
});

$("#storybook-audio").addEventListener("ended", () => {
  if (!modalState) return;
  setStorybookPlaying(false);
  if (!modalState.completedTracked) {
    modalState.completedTracked = true;
    trackPilotEvent("storybook_completed");
  }
});

async function submitVideoInterest(interested) {
  if ($("#video-interest-yes")) $("#video-interest-yes").disabled = true;
  if ($("#video-interest-no")) $("#video-interest-no").disabled = true;
  if ($("#video-interest-status")) setStatus($("#video-interest-status"), "Counting your free pilot vote…", true);
  const response = await trackPilotEvent(interested ? "video_interest_yes" : "video_interest_no");
  if (!response?.ok) {
    if ($("#video-interest-yes")) $("#video-interest-yes").disabled = false;
    if ($("#video-interest-no")) $("#video-interest-no").disabled = false;
    if ($("#video-interest-status")) setStatus($("#video-interest-status"), "Your vote was not counted. Please try again.");
    return;
  }
  localStorage.setItem("storybox-video-vote", "1");
  if ($("#video-interest-status")) {
    setStatus(
      $("#video-interest-status"),
      interested
        ? "Thanks — we counted your vote for full motion-picture stories in the free pilot."
        : "Thanks — we counted your vote that the animated storybook is enough."
    );
  }
}

$("#video-interest-yes")?.addEventListener("click", () => submitVideoInterest(true));
$("#video-interest-no")?.addEventListener("click", () => submitVideoInterest(false));
$("#family-voice-disclosure")?.addEventListener("toggle", (event) => {
  const disclosure = event.currentTarget;
  const status = familyRecorderUi.controller?.getState?.().status || "idle";
  const isLive = status === "requesting" || status === "recording" || status === "paused";
  if (isLive && !disclosure.open) {
    disclosure.open = true;
  }
});

function clearLibraryAudioUrls() {
  libraryAudioUrls.forEach((url) => URL.revokeObjectURL(url));
  libraryAudioUrls.clear();
}

function clearLibraryCoverUrls() {
  libraryCoverUrls.forEach((url) => URL.revokeObjectURL(url));
  libraryCoverUrls.clear();
}

function getLibraryCoverTone(story) {
  const seed = String(story?.id || story?.title || "storybox");
  let hash = 0;
  for (const character of seed) hash = (hash * 31 + character.codePointAt(0)) >>> 0;
  return (hash % 4) + 1;
}

function storyHasPlayableAudio(story) {
  return Boolean(story && (story.hasAudio || libraryFamilyVoiceIds.has(story.id)));
}

async function renderLibrary() {
  clearLibraryAudioUrls();
  clearLibraryCoverUrls();
  const renderId = ++libraryRenderId;
  const stories = getVisibleStories();
  const familyApi = getFamilyVoiceApi();
  libraryFamilyVoiceIds = familyApi
    ? await familyApi.listFamilyVoiceStoryIds().catch(() => new Set())
    : new Set();
  if (renderId !== libraryRenderId) return;
  $("#empty-library").classList.toggle("hidden", stories.length > 0);
  $("#library-grid").innerHTML = stories.map((story, index) => {
    const nextPart = (Number(story.partNumber) || 1) + 1;
    const hasPlayableAudio = storyHasPlayableAudio(story);
    const inPlaylist = playlistState.queueIds.includes(story.id);
    const coverTone = getLibraryCoverTone(story);
    return `
    <article class="library-card">
      <button class="library-cover library-cover-tone-${coverTone}${String(story.title || "").length > 52 ? " is-long" : ""}" id="library-cover-${index}" data-open-story="${story.id}" type="button" aria-label="Open ${escapeHtml(story.title)}">
        <span class="library-cover-swash" aria-hidden="true"></span>
        <span class="library-cover-kicker">A Storybox story</span>
        <strong>${escapeHtml(story.title)}</strong>
      </button>
      <div class="library-card-body">
        <small>${story.estimated_minutes || 5} minute story${story.partNumber ? `<span class="series-pill">Part ${story.partNumber}</span>` : ""}</small>
        <h2>${escapeHtml(story.title)}</h2>
        <p>${escapeHtml(story.summary)}</p>
        ${hasPlayableAudio ? `<div class="library-audio" id="library-audio-${index}"><span>Loading saved audio…</span></div>` : ""}
        <div class="library-actions">
          ${story.movieApproved === true ? `<button class="primary-button compact" data-watch-movie="${story.id}">Watch ${story.movieTargetMinutes ? `${story.movieTargetMinutes}-min ` : ""}movie</button>` : ""}
          ${story.movieApproved === true ? `<button class="secondary-button compact" data-download-movie="${story.id}">Download</button>` : ""}
          ${story.movieApproved === true ? `<button class="secondary-button compact" data-share-movie="${story.id}">Share</button>` : ""}
          ${story.hasIllustrations === true ? `<button class="secondary-button compact" data-watch-story="${story.id}">Open book</button>` : ""}
          ${story.approved === true ? `<button class="secondary-button compact" data-write-sequel="${story.id}">Write Part ${nextPart}</button>` : ""}
          ${story.approved === true ? `<button class="secondary-button compact" data-print-book="${story.id}">Print / PDF</button>` : ""}
          ${hasPlayableAudio ? `<button class="text-button" data-toggle-playlist="${story.id}">${inPlaylist ? "In playlist" : "+ Bedtime playlist"}</button>` : ""}
          <button class="text-button danger" data-delete-story="${story.id}">Delete</button>
        </div>
      </div>
    </article>
  `;
  }).join("");

  $$("[data-write-sequel]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.writeSequel);
    if (story) startStorySequel(story);
  }));

  $$("[data-toggle-playlist]").forEach((button) => button.addEventListener("click", () => {
    const storyId = button.dataset.togglePlaylist;
    if (!storyId) return;
    toggleStoryInPlaylist(storyId, stories);
  }));

  syncBedtimePlaylistPanel(stories);

  $$("[data-watch-movie]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.watchMovie);
    if (story) openStorybookModal(story, 0, button, { preferMovie: true });
  }));

  $$("[data-download-movie]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.downloadMovie);
    if (story) {
      downloadOrShareApprovedMovie(story, {
        share: false,
        statusEl: $("#library-export-status"),
        buttonEl: button,
      });
    }
  }));

  $$("[data-share-movie]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.shareMovie);
    if (story) {
      downloadOrShareApprovedMovie(story, {
        share: true,
        statusEl: $("#library-export-status"),
        buttonEl: button,
      });
    }
  }));

  $$("[data-watch-story]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.watchStory);
    if (story) openStorybookModal(story, 0, button, { preferMovie: false });
  }));

  $$("[data-print-book]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.printBook);
    if (story) {
      printStorybookPdf(story, {
        statusEl: $("#library-export-status"),
        buttonEl: button,
      });
    }
  }));

  $$("[data-open-story]").forEach((button) => button.addEventListener("click", () => {
    const story = stories.find((item) => item.id === button.dataset.openStory);
    if (story) {
      renderStory(story);
      showView("create");
      $("#preview-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }));

  $$("[data-delete-story]").forEach((button) => button.addEventListener("click", async () => {
    button.disabled = true;
    if (state.account) {
      try {
        await deleteCloudStory(button.dataset.deleteStory);
      } catch (error) {
        $("#cloud-library-status").textContent = error.message;
        button.disabled = false;
        return;
      }
    }
    const remaining = getStories().filter((item) => item.id !== button.dataset.deleteStory);
    localStorage.setItem("storybox-stories", JSON.stringify(remaining));
    if (getDraft()?.id === button.dataset.deleteStory) localStorage.removeItem("storybox-draft");
    if (state.currentStory?.id === button.dataset.deleteStory) {
      state.currentStory = null;
      state.narratingStory = null;
      state.illustratingStory = null;
      clearAudio();
      clearPreviewIllustrations();
      $("#story-preview").classList.add("hidden");
      $("#empty-preview").classList.remove("hidden");
    }
    deleteLocalStoryAudio(button.dataset.deleteStory).catch(() => {});
    deleteLocalStoryIllustrations(button.dataset.deleteStory).catch(() => {});
    deleteLocalStoryMovieClips(button.dataset.deleteStory).catch(() => {});
    removeMovieNotification(button.dataset.deleteStory);
    saveLocalPdfDedication(button.dataset.deleteStory, "");
    const familyApi = getFamilyVoiceApi();
    if (familyApi) {
      familyApi.deleteFamilyVoice(button.dataset.deleteStory).catch(() => {});
      familyApi.setStoryVoicePreference(button.dataset.deleteStory, "");
    }
    state.cloudStoryIds.delete(button.dataset.deleteStory);
    state.cloudStories.delete(button.dataset.deleteStory);
    renderLibrary();
  }));

  const coverLoads = Promise.all(stories.map(async (story, index) => {
    if (story.hasIllustrations !== true) return;
    const cover = $(`#library-cover-${index}`);
    try {
      const { layout } = getStoryDisplaySpreads(story);
      const blob = await getLocalIllustration(story.id, 0, layout);
      if (renderId !== libraryRenderId || !cover || !blob) return;
      const url = URL.createObjectURL(blob);
      libraryCoverUrls.add(url);
      const artwork = new Image();
      artwork.src = url;
      await artwork.decode();
      if (renderId !== libraryRenderId || !cover) return;
      cover.classList.add("has-art");
      cover.innerHTML = `
        <img src="${url}" alt="" loading="lazy">
        <span class="library-cover-art-shade" aria-hidden="true"></span>
        <span class="library-cover-art-title">${escapeHtml(story.title)}</span>
      `;
    } catch {
      if (renderId === libraryRenderId && cover) {
        cover.insertAdjacentHTML(
          "beforeend",
          '<span class="library-cover-note">Artwork couldn’t be opened</span>'
        );
      }
    }
  }));

  const audioLoads = Promise.all(stories.map(async (story, index) => {
    const hasFamilyFlag = libraryFamilyVoiceIds.has(story.id);
    if (!story.hasAudio && !hasFamilyFlag) return;
    const container = $(`#library-audio-${index}`);
    try {
      const [aiBlob, familyRecord] = await Promise.all([
        story.hasAudio ? getStoryAudio(story.id).catch(() => null) : Promise.resolve(null),
        hasFamilyFlag && familyApi ? familyApi.getFamilyVoice(story.id).catch(() => null) : Promise.resolve(null),
      ]);
      if (renderId !== libraryRenderId || !container) return;
      if (story.hasAudio && !aiBlob && !familyRecord?.blob) {
        container.textContent = "This audio is no longer saved on this device. Open the story to create it again.";
        const updatedStories = getStories().map((item) =>
          item.id === story.id ? { ...item, hasAudio: false } : item
        );
        localStorage.setItem("storybox-stories", JSON.stringify(updatedStories));
        return;
      }
      if (!aiBlob && !familyRecord?.blob) {
        container.remove();
        return;
      }
      const aiUrl = aiBlob ? URL.createObjectURL(aiBlob) : null;
      const familyUrl = familyRecord?.blob ? URL.createObjectURL(familyRecord.blob) : null;
      if (aiUrl) libraryAudioUrls.add(aiUrl);
      if (familyUrl) libraryAudioUrls.add(familyUrl);
      const filename = story.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "story";
      const familyExt = familyApi && familyRecord
        ? familyApi.fileExtensionForMimeType(familyRecord.mimeType || familyRecord.blob.type)
        : "webm";
      const preferred = familyApi ? familyApi.getStoryVoicePreference(story.id) : "";
      const resolved = familyApi
        ? familyApi.resolveVoiceSource({
            preferred,
            hasAiAudio: Boolean(aiUrl),
            hasFamilyAudio: Boolean(familyUrl),
          })
        : { active: aiUrl ? "ai" : null, showToggle: false, canUseAi: Boolean(aiUrl), canUseFamily: false };

      const familyBtnLabel = familyRecord?.readerLabel
        ? `Family voice (${escapeHtml(familyRecord.readerLabel)})`
        : "Family voice";
      const renderCardVoice = (source) => {
        const isFamily = source === "family" && Boolean(familyUrl);
        const activeUrl = isFamily ? familyUrl : aiUrl;
        const downloadHref = activeUrl;
        const downloadName = isFamily ? `${filename}-family-voice.${familyExt}` : `${filename}.wav`;
        const downloadLabel = isFamily ? "Download family voice" : "Download WAV";
        const audioEl = container.querySelector("audio");
        const downloadEl = container.querySelector("a.button-link");
        const metaEl = container.querySelector(".library-audio-meta");
        if (audioEl && audioEl.src !== activeUrl) {
          audioEl.pause();
          audioEl.src = activeUrl;
          audioEl.load();
        }
        if (downloadEl) {
          downloadEl.href = downloadHref;
          downloadEl.download = downloadName;
          downloadEl.textContent = downloadLabel;
        }
        if (metaEl) {
          metaEl.textContent = isFamily
            ? "Private family voice · saved only on this device"
            : "AI narrator · WAV ready for offline players";
        }
        container.querySelectorAll("[data-library-voice]").forEach((btn) => {
          btn.setAttribute("aria-pressed", String(btn.dataset.libraryVoice === (isFamily ? "family" : "ai")));
        });
      };

      const initialIsFamily = resolved.active === "family" && Boolean(familyUrl);
      const initialUrl = initialIsFamily ? familyUrl : aiUrl;
      const initialDownloadName = initialIsFamily ? `${filename}-family-voice.${familyExt}` : `${filename}.wav`;
      const initialDownloadLabel = initialIsFamily ? "Download family voice" : "Download WAV";

      container.innerHTML = `
        ${resolved.showToggle ? `
          <div class="voice-toggle voice-toggle-compact" role="group" aria-label="Choose voice for ${escapeHtml(story.title)}">
            <button type="button" class="voice-toggle-btn" data-library-voice="ai" aria-pressed="${!initialIsFamily}" ${aiUrl ? "" : "disabled"}>AI narrator</button>
            <button type="button" class="voice-toggle-btn" data-library-voice="family" aria-pressed="${initialIsFamily}" ${familyUrl ? "" : "disabled"}>${familyBtnLabel}</button>
          </div>
          <span class="library-audio-meta">${initialIsFamily ? "Private family voice · saved only on this device" : "AI narrator · WAV ready for offline players"}</span>
        ` : ""}
        <audio controls preload="metadata" src="${initialUrl}" aria-label="Play ${escapeHtml(story.title)}"></audio>
        <a class="secondary-button compact button-link" href="${initialUrl}" download="${escapeHtml(initialDownloadName)}">${initialDownloadLabel}</a>
      `;

      container.querySelectorAll("[data-library-voice]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const next = btn.dataset.libraryVoice;
          if (next === "ai" && !aiUrl) return;
          if (next === "family" && !familyUrl) return;
          if (familyApi) familyApi.setStoryVoicePreference(story.id, next);
          renderCardVoice(next);
        });
      });
    } catch {
      if (container) container.textContent = "Saved audio could not be opened on this device.";
    }
  }));
  await Promise.all([coverLoads, audioLoads]);
}

function updateYouTubeFactoryNav() {
  const navBtn = $("#nav-factory-btn");
  if (!navBtn) return;
  navBtn.classList.toggle("hidden", !state.youtubeFactoryAdmin);
  if (!state.youtubeFactoryAdmin && $('.view[data-view="factory"]')?.classList.contains("active")) {
    showView("create");
  }
}

async function loadYouTubeFactoryCatalog() {
  const statusEl = $("#factory-status");
  const gridEl = $("#factory-episodes-grid");
  if (!state.youtubeFactoryAdmin || !statusEl || !gridEl) return;
  loadEditorialInbox();
  loadAdminFunnelDashboard();
  if (state.youtubeFactoryCatalog) {
    renderYouTubeFactory(state.youtubeFactoryCatalog);
    return;
  }
  statusEl.textContent = "Loading Pippa & Bramble Season 1 factory catalog…";
  try {
    const response = await fetch("/api/youtube-factory");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || "Unable to load YouTube Factory.");
    }
    state.youtubeFactoryCatalog = data;
    statusEl.textContent = `Ready · ${data.episodes.length} original ${data.targetMinutes}-min episodes · ${data.estimatedCostRangeUsd} per 1080p episode (actual measured cost logged in manifest.json).`;
    renderYouTubeFactory(data);
  } catch (err) {
    statusEl.textContent = err.message || "Unable to load YouTube Factory.";
  }
}

const EDITORIAL_STATUS_LABELS = {
  inbox: "Inbox",
  approved: "Approved",
  revisions: "Revisions requested",
  published: "Published",
  archived: "Archived",
};

const EDITORIAL_CONTENT_LABELS = {
  "story-film": "Story film",
  "science-film": "Science film",
  "language-play": "Language play",
  "math-adventure": "Math adventure",
  "nature-film": "Nature film",
  song: "Song",
  "parent-guide": "Parent guide",
  lesson: "Lesson",
  other: "Educational media",
};

const EDITORIAL_AGE_LABELS = {
  "0-12m": "Birth–12 months",
  "1-2": "1–2 years",
  "2-3": "2–3 years",
  "4-5": "4–5 years",
  "6-7": "6–7 years",
  "8-10": "8–10 years",
  "11-13": "11–13 years",
  "14-18": "14–18 years",
  adult: "Adults",
  "all-ages": "All ages",
};

function formatEditorialDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function isContentAddressedHttpsUrl(value, hash) {
  if (!value || !hash) return false;
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      value.toLowerCase().includes(hash.slice(0, 16))
    );
  } catch {
    return false;
  }
}

function renderEditorialProvenanceSource(value) {
  const label = escapeHtml(value || "No source record");
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password
    ) {
      return `<a class="editorial-provenance-source" href="${label}" target="_blank" rel="noopener noreferrer">${label}</a>`;
    }
  } catch {}
  return `<span class="editorial-provenance-source">${label}</span>`;
}

function editorialDraftKey(card) {
  return `${card?.dataset.editorialId || ""}:${card?.dataset.editorialRevision || ""}`;
}

function syncEditorialApprovalButtons(card) {
  if (!card) return;
  const allClear = [...card.querySelectorAll("[data-editorial-clearance]")].every(
    (checkbox) => checkbox.checked
  );
  const assetsReady = card.dataset.editorialAssetsReady === "true";
  card
    .querySelectorAll(
      '[data-editorial-action="approved"], [data-editorial-action="published"]'
    )
    .forEach((button) => {
      button.disabled = !allClear || !assetsReady;
    });
}

function captureEditorialDraft(card) {
  if (!card || card.dataset.editorialDraftPersisted === "true") return;
  state.editorialDrafts.set(editorialDraftKey(card), {
    editorNote: card.querySelector(".editorial-note-field textarea")?.value || "",
    trustClearances: Object.fromEntries(
      [...card.querySelectorAll("[data-editorial-clearance]")].map((input) => [
        input.dataset.editorialClearance,
        input.checked,
      ])
    ),
  });
}

function restoreEditorialDrafts(list) {
  list.querySelectorAll("[data-editorial-id]").forEach((card) => {
    const draft = state.editorialDrafts.get(editorialDraftKey(card));
    if (!draft) return;
    const note = card.querySelector(".editorial-note-field textarea");
    if (note) note.value = draft.editorNote;
    card.querySelectorAll("[data-editorial-clearance]").forEach((input) => {
      input.checked = draft.trustClearances?.[input.dataset.editorialClearance] === true;
    });
    syncEditorialApprovalButtons(card);
  });
}

function renderEditorialInbox(data) {
  const list = $("#editorial-inbox-list");
  if (!list) return;
  const counts = data?.counts || {};
  ["inbox", "approved", "revisions", "published", "all"].forEach((status) => {
    const count = $(`#editorial-count-${status}`);
    if (count) count.textContent = String(Number(counts[status] || 0));
  });
  document.querySelectorAll("[data-editorial-filter]").forEach((tab) => {
    const active = tab.dataset.editorialFilter === state.editorialInboxFilter;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", active ? "true" : "false");
  });

  const items = Array.isArray(data?.items) ? data.items : [];
  if (!items.length) {
    list.innerHTML = `<div class="editorial-inbox-empty">
      <h3>${state.editorialInboxFilter === "inbox" ? "Inbox zero" : `No ${escapeHtml(EDITORIAL_STATUS_LABELS[state.editorialInboxFilter] || state.editorialInboxFilter).toLowerCase()} work`}</h3>
      <p>The Storybox Director’s next finished educational piece will arrive here with its video, learning goal, thumbnail, captions, and launch copy.</p>
    </div>`;
    return;
  }

  list.innerHTML = items
    .map((item) => {
      const qualityScore =
        Number.isInteger(item.qualityScore) && item.qualityScore >= 0
          ? `<span class="editorial-quality-score">${escapeHtml(String(item.qualityScore))}/100 Director preflight</span>`
          : "";
      const thumbnail = item.thumbnailUrl
        ? `<img class="editorial-card-thumbnail" src="${escapeHtml(item.thumbnailUrl)}" alt="" loading="lazy">`
        : `<div class="editorial-card-thumbnail editorial-card-fallback" aria-hidden="true"><span>${escapeHtml(
            (item.title || "S").slice(0, 1).toUpperCase()
          )}</span></div>`;
      const reviewUrl = item.videoUrl || item.deliverableUrl || "";
      const videoTypes = new Set(["story-film", "science-film", "nature-film"]);
      const videoHash = item.mediaIntegrity?.videoSha256 || "";
      const captionsHash = item.mediaIntegrity?.captionsSha256 || "";
      const deliverableHash = item.mediaIntegrity?.deliverableSha256 || "";
      const mediaId = encodeURIComponent(item.id);
      const videoBound =
        Boolean(item.videoUrl && videoHash) &&
        (item.videoUrl === `/api/editorial-inbox?video=${mediaId}` ||
          item.videoUrl.toLowerCase().includes(videoHash.slice(0, 16)));
      const captionsBound =
        Boolean(item.captionsUrl && captionsHash) &&
        (item.captionsUrl === `/api/editorial-inbox?captions=${mediaId}` ||
          item.captionsUrl.toLowerCase().includes(captionsHash.slice(0, 16)));
      const deliverableBound =
        Boolean(item.deliverableUrl && deliverableHash) &&
        item.deliverableUrl.toLowerCase().includes(deliverableHash.slice(0, 16));
      const sceneHash = item.sceneProvenance?.contentHash || "";
      const sceneSourceBound = isContentAddressedHttpsUrl(
        item.sceneProvenance?.sourceRecord,
        sceneHash
      );
      const deliverableArtBound =
        Boolean(item.deliverableArtProvenance && deliverableHash) &&
        item.deliverableArtProvenance.contentHash === deliverableHash;
      const hasLearningCriteria = Boolean(
        String(item.learningGoal || "").trim() &&
          String(item.qualityRubric || "").trim()
      );
      const requiresVideoChecks =
        videoTypes.has(item.contentType) || Boolean(item.videoUrl);
      const missingVideoAssets =
        requiresVideoChecks &&
        (!videoBound || !captionsBound || !sceneSourceBound);
      const missingDeliverableAssets =
        (!requiresVideoChecks && !item.deliverableUrl) ||
        Boolean(
          item.deliverableUrl && (!deliverableBound || !deliverableArtBound)
        );
      const missingReviewAsset =
        !hasLearningCriteria || missingVideoAssets || missingDeliverableAssets;
      const clearances = item.trustClearances || {};
      const missingTrustClearance =
        clearances.moderation !== true ||
        clearances.rights !== true ||
        clearances.provider !== true;
      const contentLabel = EDITORIAL_CONTENT_LABELS[item.contentType] || "Educational media";
      const ageLabel = EDITORIAL_AGE_LABELS[item.ageBand] || item.ageBand || "Age not set";
      const rating = Number.isInteger(item.rating) ? item.rating : 0;
      const hasLearnMetadata = Boolean(
        item.topic &&
        item.learningGoal &&
        item.transcript &&
        item.parentGuide &&
        item.offlineCompanion &&
        Array.isArray(item.standardsAlignments) &&
        item.standardsAlignments.length > 0 &&
        Array.isArray(item.sourceNotes) &&
        item.sourceNotes.length > 0
      );
      const hasPassingQualityReview = Boolean(item.qualityReview?.passed);
      return `<article class="editorial-inbox-card" data-editorial-assets-ready="${missingReviewAsset ? "false" : "true"}" data-editorial-learn-ready="${hasLearnMetadata ? "true" : "false"}" data-editorial-quality-passed="${hasPassingQualityReview ? "true" : "false"}" data-editorial-id="${escapeHtml(item.id)}" data-editorial-revision="${escapeHtml(
        item.revisionId || ""
      )}">
        ${thumbnail}
        <div class="editorial-card-body">
          <div class="editorial-card-meta">
            <span class="editorial-status-pill ${escapeHtml(item.status || "inbox")}">${escapeHtml(
              EDITORIAL_STATUS_LABELS[item.status] || "Inbox"
            )}</span>
            <span>${escapeHtml(contentLabel)} · ${escapeHtml(ageLabel)}</span>
            ${qualityScore}
          </div>
          <p class="eyebrow">${escapeHtml(item.seriesTitle || "Storybox Originals")}${
            item.episodeCode ? ` · ${escapeHtml(item.episodeCode)}` : ""
          }</p>
          <h3>${escapeHtml(item.title || "Untitled")}</h3>
          ${item.hook ? `<p class="editorial-card-hook">${escapeHtml(item.hook)}</p>` : ""}
          ${
            item.learningGoal
              ? `<div class="editorial-learning-goal"><strong>Learning goal</strong><span>${escapeHtml(item.learningGoal)}</span></div>`
              : ""
          }
          <div class="editorial-card-facts">
            ${item.runtimeLabel ? `<span>${escapeHtml(item.runtimeLabel)}</span>` : ""}
            ${item.estimatedCostUsd ? `<span>${escapeHtml(item.estimatedCostUsd)}</span>` : ""}
            ${item.updatedAt ? `<time>${escapeHtml(formatEditorialDate(item.updatedAt))}</time>` : ""}
          </div>
          ${
            item.synopsis ||
            item.directorNote ||
            item.youtubeDescription ||
            item.chaptersText ||
            item.qualityRubric ||
            item.artProvenance ||
            item.sceneProvenance ||
            item.deliverableArtProvenance ||
            item.mediaIntegrity
              ? `<details class="editorial-details">
                  <summary>Director’s brief</summary>
                  ${item.synopsis ? `<p>${escapeHtml(item.synopsis)}</p>` : ""}
                  ${item.directorNote ? `<p><strong>Director note:</strong> ${escapeHtml(item.directorNote)}</p>` : ""}
                  ${item.youtubeTitle ? `<p><strong>Launch title:</strong> ${escapeHtml(item.youtubeTitle)}</p>` : ""}
                  ${item.qualityRubric ? `<p><strong>Director preflight rubric:</strong> ${escapeHtml(item.qualityRubric)}</p>` : ""}
                  ${
                    item.artProvenance
                      ? `<p><strong>Art provenance:</strong> ${escapeHtml(
                          item.artProvenance.model || "Unknown model"
                        )}</p><p><strong>Art source:</strong> ${renderEditorialProvenanceSource(
                          item.artProvenance.sourceRecord
                        )}</p><p><strong>Rights:</strong> ${escapeHtml(
                          item.artProvenance.license || "Unspecified"
                        )} · ${escapeHtml(item.artProvenance.rightsRecord || "No rights record")}</p><p class="editorial-preserve-lines">${escapeHtml(
                          item.artProvenance.prompt || ""
                        )}</p>`
                      : ""
                  }
                  ${
                    item.sceneProvenance
                      ? `<p><strong>Scene provenance:</strong> ${escapeHtml(
                          item.sceneProvenance.model || "Unknown model"
                        )}</p><p><strong>Scene manifest:</strong> ${renderEditorialProvenanceSource(
                          item.sceneProvenance.sourceRecord
                        )}</p><p><strong>Scene rights:</strong> ${escapeHtml(
                          item.sceneProvenance.license || "Unspecified"
                        )} · ${escapeHtml(
                          item.sceneProvenance.rightsRecord || "No rights record"
                        )}</p><p class="editorial-preserve-lines"><strong>Scene manifest hash:</strong> ${escapeHtml(
                          item.sceneProvenance.contentHash || "No hash"
                        )}</p><p class="editorial-preserve-lines"><strong>Scene prompt policy:</strong> ${escapeHtml(
                          item.sceneProvenance.prompt || ""
                        )}</p><p class="editorial-preserve-lines"><strong>Scene generation settings:</strong> ${escapeHtml(
                          item.sceneProvenance.generationSettings || ""
                        )}</p>`
                      : ""
                  }
                  ${
                    item.deliverableArtProvenance
                      ? `<p><strong>Deliverable visual provenance:</strong> ${escapeHtml(
                          item.deliverableArtProvenance.model || "Unknown model"
                        )}</p><p><strong>Deliverable visual source:</strong> ${renderEditorialProvenanceSource(
                          item.deliverableArtProvenance.sourceRecord
                        )}</p><p><strong>Deliverable visual rights:</strong> ${escapeHtml(
                          item.deliverableArtProvenance.license || "Unspecified"
                        )} · ${escapeHtml(
                          item.deliverableArtProvenance.rightsRecord || "No rights record"
                        )}</p><p class="editorial-preserve-lines">${escapeHtml(
                          item.deliverableArtProvenance.prompt || ""
                        )}</p>`
                      : ""
                  }
                  ${
                    item.mediaIntegrity
                      ? `<p><strong>Media integrity:</strong> ${escapeHtml(
                          item.mediaIntegrity.videoSha256 ||
                            item.mediaIntegrity.deliverableSha256 ||
                            ""
                        ).slice(0, 16)}…</p>`
                      : ""
                  }
                  ${item.youtubeDescription ? `<p class="editorial-preserve-lines">${escapeHtml(item.youtubeDescription)}</p>` : ""}
                  ${item.chaptersText ? `<pre>${escapeHtml(item.chaptersText)}</pre>` : ""}
                </details>`
              : ""
          }
          <div class="editorial-review-row">
            <span>Editorial rating</span>
            <div class="editorial-rating" role="group" aria-label="Rate ${escapeHtml(item.title || "this piece")}">
              ${[1, 2, 3, 4, 5]
                .map(
                  (score) =>
                    `<button type="button" data-editorial-rating="${score}" class="${score <= rating ? "selected" : ""}" aria-label="${score} out of 5" aria-pressed="${score === rating ? "true" : "false"}">${score}</button>`
                )
                .join("")}
            </div>
          </div>
          <label class="editorial-note-field">
            <span>Revision notes</span>
            <textarea rows="2" maxlength="1200" placeholder="What would make this exceptional?">${escapeHtml(
              item.editorNote || ""
            )}</textarea>
          </label>
          <fieldset class="editorial-clearances">
            <legend>Trust clearance</legend>
            <label><input type="checkbox" data-editorial-clearance="moderation" ${
              clearances.moderation ? "checked" : ""
            }> Child-safety moderation passed</label>
            <label><input type="checkbox" data-editorial-clearance="rights" ${
              clearances.rights ? "checked" : ""
            }> Rights and originality verified</label>
            <label><input type="checkbox" data-editorial-clearance="provider" ${
              clearances.provider ? "checked" : ""
            }> Models and providers approved</label>
          </fieldset>
          <div class="editorial-card-actions">
            ${
              reviewUrl
                ? `<a class="primary-button compact editorial-review-link" href="${escapeHtml(reviewUrl)}" target="_blank" rel="noopener">Review ${item.videoUrl ? "video" : "deliverable"}</a>`
                : ""
            }
            ${
              item.captionsUrl
                ? `<a class="secondary-button compact editorial-review-link" href="${escapeHtml(item.captionsUrl)}" target="_blank" rel="noopener">Review captions</a>`
                : ""
            }
            ${
              item.sessionUrl
                ? `<a class="quiet-button compact editorial-review-link" href="${escapeHtml(item.sessionUrl)}" target="_blank" rel="noopener">Open director run</a>`
                : ""
            }
            ${
              hasLearnMetadata
                ? `<button type="button" class="primary-button compact" data-editorial-action="published" ${
                    missingReviewAsset || missingTrustClearance ? "disabled" : ""
                  }>Approve &amp; publish</button>`
                : `<button type="button" class="primary-button compact" data-editorial-action="approved" ${
                    missingReviewAsset || missingTrustClearance ? "disabled" : ""
                  }>Approve</button>`
            }
            <button type="button" class="secondary-button compact" data-editorial-action="revisions">Request revisions</button>
            <button type="button" class="quiet-button compact" data-editorial-action="archived">Archive</button>
            ${
              item.status === "archived"
                ? '<button type="button" class="quiet-button compact editorial-delete-button" data-editorial-delete>Remove from inbox</button>'
                : ""
            }
          </div>
          ${renderEditorialLearnStudio(item)}
          <div class="editorial-item-status" role="status" aria-live="polite"></div>
          ${
            missingReviewAsset
              ? `<p class="editorial-deliverable-warning">${
                  !hasLearningCriteria
                    ? "A learning goal and quality rubric are required before approval."
                    : missingVideoAssets
                      ? "Video, captions, and scene provenance must be reviewable before approval."
                      : "A reviewable deliverable with visual provenance must be attached before approval."
                }</p>`
              : ""
          }
          ${
            !missingReviewAsset && missingTrustClearance
              ? '<p class="editorial-deliverable-warning">Complete all three trust clearances before approval.</p>'
              : ""
          }
        </div>
      </article>`;
    })
    .join("");

  restoreEditorialDrafts(list);

  list.querySelectorAll("[data-editorial-rating]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest("[data-editorial-id]");
      const note = card?.querySelector(".editorial-note-field textarea")?.value || "";
      const trustClearances = Object.fromEntries(
        [...card.querySelectorAll("[data-editorial-clearance]")].map((input) => [
          input.dataset.editorialClearance,
          input.checked,
        ])
      );
      updateEditorialItem(
        card,
        {
          rating: Number(button.dataset.editorialRating),
          editorNote: note,
          trustClearances,
        },
        `[data-editorial-rating="${button.dataset.editorialRating}"]`
      );
    });
  });
  list.querySelectorAll("[data-editorial-action]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest("[data-editorial-id]");
      const action = button.dataset.editorialAction;
      const note = card?.querySelector(".editorial-note-field textarea")?.value || "";
      const trustClearances = Object.fromEntries(
        [...card.querySelectorAll("[data-editorial-clearance]")].map((input) => [
          input.dataset.editorialClearance,
          input.checked,
        ])
      );
      const includeLearn = action === "approved" || action === "published";
      const studio = card?.querySelector(".editorial-learn-studio");
      const hasStudioScores = Boolean(
        studio &&
          LEARN_QUALITY_CRITERIA_ENTRIES.some(
            ([key]) => Number(studio.querySelector(`[data-learn-score="${key}"]`)?.value || 0) > 0
          )
      );
      const learnPayload = includeLearn
        ? collectEditorialLearnReviewPayload(card, {
            force: (action === "published" || action === "approved") && hasStudioScores,
          })
        : {};
      if (learnPayload.error) {
        const status = card?.querySelector(".editorial-item-status");
        if (status) status.textContent = learnPayload.error;
        return;
      }
      const submittedScores = learnPayload.qualityReview?.scores;
      const submittedValues = submittedScores
        ? LEARN_QUALITY_CRITERIA_ENTRIES.map(([key]) => Number(submittedScores[key] || 0))
        : [];
      const submittedPassed = Boolean(
        submittedScores &&
          submittedValues.every((n) => n >= 4) &&
          submittedValues.reduce((sum, n) => sum + n, 0) >= 32
      );
      const alreadyPassed = card?.dataset.editorialQualityPassed === "true";
      const effectiveQualityPassed = submittedScores ? submittedPassed : alreadyPassed;
      let targetStatus = action;
      if (action === "approved" && effectiveQualityPassed && learnPayload.editorialOverrides) {
        const ov = learnPayload.editorialOverrides;
        const completedLearn = Boolean(
          ov.topic &&
            ov.transcript &&
            ov.parentGuide &&
            ov.offlineCompanion &&
            Array.isArray(ov.standardsAlignments) &&
            ov.standardsAlignments.length > 0 &&
            Array.isArray(ov.sourceNotes) &&
            ov.sourceNotes.length > 0
        );
        if (completedLearn) targetStatus = "published";
      }
      if (targetStatus === "published" && !effectiveQualityPassed) {
        if (studio) {
          studio.open = true;
          const firstNeededScore =
            [...studio.querySelectorAll("[data-learn-score]")].find(
              (sel) => Number(sel.value || 0) < 4
            ) || studio.querySelector("[data-learn-score]");
          firstNeededScore?.focus();
        }
        const status = card?.querySelector(".editorial-item-status");
        if (status) {
          status.textContent =
            "Score all 7 Storybox quality rubric criteria (4–5 each, at least 32/35 total) in Storybox Learn studio below before publishing.";
        }
        return;
      }
      updateEditorialItem(card, {
        status: targetStatus,
        editorNote: note,
        trustClearances,
        ...learnPayload,
      });
    });
  });
  list.querySelectorAll("[data-editorial-save-learn]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest("[data-editorial-id]");
      const note = card?.querySelector(".editorial-note-field textarea")?.value || "";
      const trustClearances = Object.fromEntries(
        [...card.querySelectorAll("[data-editorial-clearance]")].map((input) => [
          input.dataset.editorialClearance,
          input.checked,
        ])
      );
      const learnPayload = collectEditorialLearnReviewPayload(card, { force: true });
      if (learnPayload.error) {
        const status = card?.querySelector(".editorial-item-status");
        if (status) status.textContent = learnPayload.error;
        return;
      }
      updateEditorialItem(card, {
        editorNote: note,
        trustClearances,
        ...learnPayload,
      });
    });
  });
  list.querySelectorAll("[data-editorial-reset-learn]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest("[data-editorial-id]");
      const note = card?.querySelector(".editorial-note-field textarea")?.value || "";
      const trustClearances = Object.fromEntries(
        [...card.querySelectorAll("[data-editorial-clearance]")].map((input) => [
          input.dataset.editorialClearance,
          input.checked,
        ])
      );
      updateEditorialItem(card, {
        editorNote: note,
        trustClearances,
        editorialOverrides: null,
      });
    });
  });
  list.querySelectorAll(".editorial-learn-studio").forEach((studio) => {
    const markDirtyAndSync = () => {
      studio.dataset.learnDirty = "true";
      updateEditorialLearnPreview(studio);
    };
    studio.querySelectorAll("input, select, textarea").forEach((field) => {
      field.addEventListener("input", markDirtyAndSync);
      field.addEventListener("change", markDirtyAndSync);
    });
    updateEditorialLearnPreview(studio);
  });
  list.querySelectorAll("[data-editorial-clearance]").forEach((input) => {
    input.addEventListener("change", () => {
      const card = input.closest("[data-editorial-id]");
      captureEditorialDraft(card);
      syncEditorialApprovalButtons(card);
    });
  });
  list.querySelectorAll(".editorial-note-field textarea").forEach((input) => {
    input.addEventListener("input", () => {
      captureEditorialDraft(input.closest("[data-editorial-id]"));
    });
  });
  list.querySelectorAll("[data-editorial-delete]").forEach((button) => {
    button.addEventListener("click", () => {
      const card = button.closest("[data-editorial-id]");
      if (!window.confirm("Remove this archived delivery from the Editorial Inbox?")) {
        return;
      }
      deleteEditorialItem(card);
    });
  });
}

async function loadEditorialInbox({ force = false } = {}) {
  const status = $("#editorial-inbox-status");
  const list = $("#editorial-inbox-list");
  if (!state.youtubeFactoryAdmin || !status || !list) return;
  if (state.editorialInbox && !force) {
    renderEditorialInbox(state.editorialInbox);
    return;
  }
  const requestId = ++state.editorialInboxRequestId;
  status.textContent = "Loading editorial inbox…";
  list.setAttribute("aria-busy", "true");
  try {
    const response = await fetch(`/api/editorial-inbox?status=${encodeURIComponent(state.editorialInboxFilter)}`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Unable to load Editorial Inbox.");
    if (requestId !== state.editorialInboxRequestId) return;
    state.editorialInbox = data;
    status.textContent = data.total
      ? `${data.total} educational piece${data.total === 1 ? "" : "s"} in the studio.`
      : "The Director is working. Finished educational pieces will arrive here.";
    renderEditorialInbox(data);
  } catch (err) {
    if (requestId !== state.editorialInboxRequestId) return;
    status.textContent = err.message || "Unable to load Editorial Inbox.";
    list.innerHTML = "";
  } finally {
    if (requestId === state.editorialInboxRequestId) {
      list.removeAttribute("aria-busy");
    }
  }
}

async function updateEditorialItem(card, patch, focusSelector = "") {
  if (!card?.dataset.editorialId) return;
  const itemId = card.dataset.editorialId;
  const status = card.querySelector(".editorial-item-status");
  const disabledStates = new Map(
    [...card.querySelectorAll("button")].map((button) => [button, button.disabled])
  );
  if (status) status.textContent = "Saving…";
  card.querySelectorAll("button").forEach((button) => {
    button.disabled = true;
  });
  try {
    const response = await fetch("/api/editorial-inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: card.dataset.editorialId,
        revisionId: card.dataset.editorialRevision,
        ...patch,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not save editorial review.");
    state.editorialDrafts.delete(editorialDraftKey(card));
    card.dataset.editorialDraftPersisted = "true";
    state.editorialInbox = null;
    await loadEditorialInbox({ force: true });
    const refreshedCard = document.querySelector(
      `[data-editorial-id="${CSS.escape(itemId)}"]`
    );
    const focusTarget = focusSelector
      ? refreshedCard?.querySelector(focusSelector)
      : document.querySelector('[data-editorial-filter][aria-selected="true"]');
    focusTarget?.focus();
  } catch (err) {
    if (status) status.textContent = err.message || "Could not save editorial review.";
    disabledStates.forEach((disabled, button) => {
      button.disabled = disabled;
    });
  }
}

async function deleteEditorialItem(card) {
  if (!card?.dataset.editorialId) return;
  const status = card.querySelector(".editorial-item-status");
  if (status) status.textContent = "Deleting…";
  try {
    const response = await fetch(
      `/api/editorial-inbox?id=${encodeURIComponent(card.dataset.editorialId)}&revision=${encodeURIComponent(
        card.dataset.editorialRevision || ""
      )}`,
      { method: "DELETE" }
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not delete editorial delivery.");
    state.editorialDrafts.delete(editorialDraftKey(card));
    card.dataset.editorialDraftPersisted = "true";
    state.editorialInbox = null;
    await loadEditorialInbox({ force: true });
    document.querySelector('[data-editorial-filter][aria-selected="true"]')?.focus();
  } catch (err) {
    if (status) status.textContent = err.message || "Could not delete editorial delivery.";
  }
}

$("#editorial-refresh-btn")?.addEventListener("click", () => {
  state.editorialInbox = null;
  loadEditorialInbox({ force: true });
});

const LEARN_QUALITY_CRITERIA_ENTRIES = [
  ["accuracy", "Accuracy & source integrity"],
  ["developmentalFit", "Developmental fit"],
  ["learningDesign", "Learning design"],
  ["craft", "Story & media craft"],
  ["safety", "Safety & wellbeing"],
  ["accessibility", "Accessibility"],
  ["culturalCare", "Cultural & linguistic care"],
];

const LEARN_TOPIC_OPTIONS = [
  ["math", "Mathematical thinking"],
  ["science", "Science & discovery"],
  ["language", "Language & literacy"],
  ["nature", "Nature & place"],
  ["social-emotional", "Social & emotional"],
  ["music", "Music & rhythm"],
  ["practical-life", "Practical life"],
];

function sanitizeLearnHttpsUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    if (trimmed.startsWith("/api/learn?")) {
      const baseOrigin =
        typeof window !== "undefined" && window.location?.origin
          ? window.location.origin
          : "https://storybox-studio.netlify.app";
      const parsed = new URL(trimmed, baseOrigin);
      if (
        parsed.origin === baseOrigin &&
        parsed.pathname === "/api/learn" &&
        (parsed.searchParams.has("video") || parsed.searchParams.has("captions"))
      ) {
        return `${parsed.pathname}${parsed.search}`;
      }
      return "";
    }
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    return parsed.toString();
  } catch {
    return "";
  }
}

function renderEditorialLearnStudio(item) {
  const scores = item.qualityReview?.scores || {};
  const parentGuide = item.parentGuide || {};
  const offline = item.offlineCompanion || {};
  const topicOptions = LEARN_TOPIC_OPTIONS.map(
    ([id, label]) =>
      `<option value="${escapeHtml(id)}"${item.topic === id ? " selected" : ""}>${escapeHtml(label)}</option>`
  ).join("");
  const criteriaInputs = LEARN_QUALITY_CRITERIA_ENTRIES.map(([key, label]) => {
    const val = Number(scores[key]) || 0;
    return `<label class="editorial-rubric-row">
      <span>${escapeHtml(label)}</span>
      <select data-learn-score="${escapeHtml(key)}">
        <option value="0"${val === 0 ? " selected" : ""}>—</option>
        ${[1, 2, 3, 4, 5]
          .map((n) => `<option value="${n}"${val === n ? " selected" : ""}>${n}/5</option>`)
          .join("")}
      </select>
    </label>`;
  }).join("");

  return `<details class="editorial-details editorial-learn-studio">
    <summary>Split-pane Learn studio &amp; 7-part quality review</summary>
    <div class="editorial-split-pane">
      <div class="editorial-split-left">
        <p class="editorial-split-note">Edits save as a versioned editorial override; the Director’s original cut is never silently overwritten.</p>
        <label class="editorial-studio-field">
          <span>Learn topic</span>
          <select data-learn-field="topic">
            <option value="">Choose a topic…</option>
            ${topicOptions}
          </select>
        </label>
        <label class="editorial-studio-field">
          <span>Learning goal</span>
          <input type="text" maxlength="240" data-learn-field="learningGoal" value="${escapeHtml(item.learningGoal || "")}" placeholder="What will a child notice, practice, or understand?">
        </label>
        <label class="editorial-studio-field">
          <span>Complete transcript</span>
          <textarea rows="3" maxlength="50000" data-learn-field="transcript" placeholder="Full spoken narration and dialogue transcript.">${escapeHtml(item.transcript || "")}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Standards alignment (one per line: frameworkId | code | description)</span>
          <textarea rows="2" maxlength="4000" data-learn-field="standardsAlignments" placeholder="head-start-elof | P-MATH | Recognizes and extends repeating patterns.">${escapeHtml(
            Array.isArray(item.standardsAlignments)
              ? item.standardsAlignments
                  .map((s) => `${s.frameworkId || ""} | ${s.code || ""} | ${s.description || ""}`)
                  .join("\n")
              : ""
          )}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Source notes (one per line: title | organization | https://url | note)</span>
          <textarea rows="2" maxlength="4000" data-learn-field="sourceNotes" placeholder="Head Start ELOF | HHS Office of Head Start | https://headstart.gov/... | Math progression">${escapeHtml(
            Array.isArray(item.sourceNotes)
              ? item.sourceNotes
                  .map(
                    (n) =>
                      `${n.title || ""} | ${n.organization || ""} | ${n.url || ""}${
                        n.note ? ` | ${n.note}` : ""
                      }`
                  )
                  .join("\n")
              : ""
          )}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Parent guide — Why it matters</span>
          <textarea rows="2" maxlength="1200" data-learn-field="whyItMatters">${escapeHtml(parentGuide.whyItMatters || "")}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Parent guide — Talk about (one prompt per line)</span>
          <textarea rows="2" maxlength="960" data-learn-field="talkAbout">${escapeHtml(
            Array.isArray(parentGuide.talkAbout) ? parentGuide.talkAbout.join("\n") : ""
          )}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Parent guide — Try together</span>
          <textarea rows="2" maxlength="1200" data-learn-field="tryTogether">${escapeHtml(parentGuide.tryTogether || "")}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Take it offline — Companion title</span>
          <input type="text" maxlength="160" data-learn-field="offlineTitle" value="${escapeHtml(offline.title || "")}" placeholder="e.g., Kitchen Pattern Walk">
        </label>
        <label class="editorial-studio-field">
          <span>Take it offline — Screen-free activity</span>
          <textarea rows="2" maxlength="1200" data-learn-field="offlineActivity">${escapeHtml(offline.activity || "")}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Take it offline — Simple materials (one per line)</span>
          <textarea rows="2" maxlength="960" data-learn-field="offlineMaterials">${escapeHtml(
            Array.isArray(offline.materials) ? offline.materials.join("\n") : ""
          )}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Take it offline — Conversation prompts (one per line)</span>
          <textarea rows="2" maxlength="960" data-learn-field="offlinePrompts">${escapeHtml(
            Array.isArray(offline.prompts) ? offline.prompts.join("\n") : ""
          )}</textarea>
        </label>
        <label class="editorial-studio-field">
          <span>Take it offline — Observation or drawing prompt (optional)</span>
          <input type="text" maxlength="400" data-learn-field="offlineDrawing" value="${escapeHtml(offline.drawingPrompt || "")}" placeholder="Draw two patterns you spotted today.">
        </label>
        <fieldset class="editorial-rubric-fieldset">
          <legend>7-part Storybox Quality Review (32+/35 &amp; every score ≥ 4)</legend>
          ${criteriaInputs}
          <p class="editorial-rubric-summary" data-learn-rubric-summary></p>
        </fieldset>
        <div class="editorial-studio-actions">
          <button type="button" class="secondary-button compact" data-editorial-save-learn>Save Learn edits &amp; review</button>
          ${
            item.editorialOverrides
              ? '<button type="button" class="quiet-button compact" data-editorial-reset-learn>Revert to Director’s cut</button>'
              : ""
          }
        </div>
      </div>
      <div class="editorial-split-right" aria-live="polite">
        <p class="eyebrow">Parent-facing Learn preview</p>
        <div class="editorial-learn-preview" data-learn-preview></div>
      </div>
    </div>
  </details>`;
}

const LEARN_ALLOWED_FRAMEWORK_IDS = new Set([
  "ma-infant-toddler",
  "ma-math-2017",
  "head-start-elof",
  "nctm",
  "lehrplan-21",
  "naeyc-dap",
]);

function collectEditorialLearnReviewPayload(card, { force = false } = {}) {
  const studio = card?.querySelector(".editorial-learn-studio");
  if (!studio) return {};
  if (!force && studio.dataset.learnDirty !== "true") return {};
  const val = (name) => studio.querySelector(`[data-learn-field="${name}"]`)?.value?.trim() || "";
  const lines = (name) =>
    val(name)
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  const scores = Object.fromEntries(
    LEARN_QUALITY_CRITERIA_ENTRIES.map(([key]) => [
      key,
      Number(studio.querySelector(`[data-learn-score="${key}"]`)?.value || 0),
    ])
  );
  const hasAnyScore = Object.values(scores).some((n) => n > 0);
  const talkAbout = lines("talkAbout");
  const whyItMatters = val("whyItMatters");
  const tryTogether = val("tryTogether");
  const anyParentGuide = Boolean(whyItMatters || tryTogether || talkAbout.length);
  if (anyParentGuide && (!whyItMatters || !tryTogether || !talkAbout.length)) {
    return {
      error:
        "Complete all three Parent guide fields (Why it matters, Talk about, and Try together) before saving.",
    };
  }
  const parentGuide = anyParentGuide ? { whyItMatters, talkAbout, tryTogether } : null;

  const offlineTitle = val("offlineTitle");
  const offlineActivity = val("offlineActivity");
  const offlineMaterials = lines("offlineMaterials");
  const offlinePrompts = lines("offlinePrompts");
  const offlineDrawing = val("offlineDrawing");
  const anyOffline = Boolean(
    offlineTitle || offlineActivity || offlineMaterials.length || offlinePrompts.length || offlineDrawing
  );
  if (
    anyOffline &&
    (!offlineTitle || !offlineActivity || !offlineMaterials.length || !offlinePrompts.length)
  ) {
    return {
      error:
        "Complete Take it offline title, activity, materials, and conversation prompts before saving.",
    };
  }
  const offlineCompanion = anyOffline
    ? {
        title: offlineTitle,
        activity: offlineActivity,
        materials: offlineMaterials,
        prompts: offlinePrompts,
        drawingPrompt: offlineDrawing,
      }
    : null;

  const standardsLines = lines("standardsAlignments");
  const standardsAlignments = [];
  for (const line of standardsLines) {
    const parts = line.split("|").map((p) => p.trim());
    const frameworkId = (parts[0] || "").toLowerCase();
    const code = parts.length >= 3 ? parts[1] : "";
    const description =
      parts.length >= 3 ? parts.slice(2).join(" | ").trim() : (parts[1] || "").trim();
    if (!LEARN_ALLOWED_FRAMEWORK_IDS.has(frameworkId) || !description) {
      return {
        error:
          "Each standards alignment must start with a valid frameworkId (ma-infant-toddler, ma-math-2017, head-start-elof, nctm, lehrplan-21, naeyc-dap) and include a description.",
      };
    }
    standardsAlignments.push({ frameworkId, code, description });
  }

  const sourceLines = lines("sourceNotes");
  const sourceNotes = [];
  for (const line of sourceLines) {
    const parts = line.split("|").map((p) => p.trim());
    const urlIndex = parts.findIndex((part) => Boolean(sanitizeLearnHttpsUrl(part)));
    if (urlIndex < 2) {
      return {
        error:
          "Each source note line must use: title | organization | https://url | optional note.",
      };
    }
    const organization = parts[urlIndex - 1];
    const title = parts.slice(0, urlIndex - 1).join(" | ").trim();
    const url = parts[urlIndex];
    const note = parts.slice(urlIndex + 1).join(" | ").trim();
    if (!title || !organization) {
      return {
        error:
          "Each source note line must use: title | organization | https://url | optional note.",
      };
    }
    sourceNotes.push({ title, organization, url, note });
  }

  const overrides = {
    topic: val("topic"),
    learningGoal: val("learningGoal"),
    transcript: val("transcript"),
    parentGuide,
    offlineCompanion,
    standardsAlignments,
    sourceNotes,
  };
  return {
    qualityReview: hasAnyScore ? { scores } : null,
    editorialOverrides: overrides,
  };
}

function updateEditorialLearnPreview(studio) {
  const preview = studio.querySelector("[data-learn-preview]");
  const summary = studio.querySelector("[data-learn-rubric-summary]");
  if (!preview) return;
  const val = (name) => studio.querySelector(`[data-learn-field="${name}"]`)?.value?.trim() || "";
  const scores = LEARN_QUALITY_CRITERIA_ENTRIES.map(([key]) =>
    Number(studio.querySelector(`[data-learn-score="${key}"]`)?.value || 0)
  );
  const total = scores.reduce((sum, n) => sum + n, 0);
  const passed = total >= 32 && scores.every((n) => n >= 4);
  if (summary) {
    summary.textContent = passed
      ? `Passing Storybox Quality Bar (${total}/35).`
      : `Score: ${total}/35 — needs 32+/35 with every criterion at least 4/5 to publish to Learn.`;
  }
  const topicLabel =
    LEARN_TOPIC_OPTIONS.find(([id]) => id === val("topic"))?.[1] || "Topic not set";
  const goal = val("learningGoal") || "Add a clear learning goal.";
  const offlineTitle = val("offlineTitle") || "Add a printable Take it offline companion.";
  const offlineActivity = val("offlineActivity");
  preview.innerHTML = `<div class="editorial-preview-card">
    <span class="editorial-preview-pill">${escapeHtml(topicLabel)}</span>
    <h4>${escapeHtml(goal)}</h4>
    <div class="editorial-preview-offline">
      <strong>Take it offline: ${escapeHtml(offlineTitle)}</strong>
      ${offlineActivity ? `<p>${escapeHtml(offlineActivity)}</p>` : ""}
    </div>
    <p class="editorial-preview-gate">${
      passed ? "Ready for Storybox Quality Bar ✓" : "Quality review pending"
    }</p>
  </div>`;
}

function wrapLearnPdfLines(ctx, text, maxWidth) {
  const words = String(text || "").trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

async function printLearnOfflineCompanion(item) {
  const companion = item?.offlineCompanion;
  if (!companion) return;
  const builder = window.StoryboxBookReader?.buildPdfFromJpegPages;
  if (typeof builder !== "function") return;

  const pageWidth = 1700;
  const pageHeight = 2200;
  const margin = 120;
  const contentWidth = pageWidth - margin * 2;
  const maxY = pageHeight - 140;
  const canvases = [];
  const pageTexts = [];
  let canvas = null;
  let ctx = null;
  let currentLines = [];
  let y = 130;

  const drawFooter = (pageCtx, pageNum) => {
    pageCtx.fillStyle = "#666666";
    pageCtx.font = "400 22px system-ui, -apple-system, sans-serif";
    pageCtx.fillText(
      `Low-ink printable companion · Storybox Studio · Page ${pageNum}`,
      margin,
      pageHeight - 70
    );
  };

  const startPage = (isFirst = false) => {
    if (ctx) drawFooter(ctx, canvases.length);
    canvas = document.createElement("canvas");
    canvas.width = pageWidth;
    canvas.height = pageHeight;
    ctx = canvas.getContext("2d");
    if (!ctx) return false;
    canvases.push(canvas);
    currentLines = [];
    pageTexts.push(currentLines);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, pageWidth, pageHeight);
    y = 130;
    ctx.fillStyle = "#555555";
    ctx.font = "600 24px system-ui, -apple-system, sans-serif";
    const header = isFirst
      ? "STORYBOX LEARN · TAKE IT OFFLINE"
      : `STORYBOX LEARN · ${String(companion.title || "").toUpperCase()} (CONTINUED)`;
    for (const line of wrapLearnPdfLines(ctx, header, contentWidth)) {
      ctx.fillText(line, margin, y);
      currentLines.push(line);
      y += 34;
    }
    y += 24;
    return true;
  };

  const ensureSpace = (neededHeight) => {
    if (y + neededHeight > maxY) {
      startPage(false);
    }
  };

  if (!startPage(true)) return;

  ctx.fillStyle = "#1a1a1a";
  ctx.font = "700 52px Georgia, serif";
  for (const line of wrapLearnPdfLines(ctx, companion.title, contentWidth)) {
    ensureSpace(64);
    ctx.fillStyle = "#1a1a1a";
    ctx.font = "700 52px Georgia, serif";
    ctx.fillText(line, margin, y);
    currentLines.push(line);
    y += 62;
  }

  ctx.fillStyle = "#444444";
  ctx.font = "400 26px system-ui, -apple-system, sans-serif";
  const meta = `From: ${item.title || ""} · ${item.ageLabel || item.ageBand || ""} · Goal: ${item.learningGoal || ""}`;
  for (const line of wrapLearnPdfLines(ctx, meta, contentWidth)) {
    ensureSpace(38);
    ctx.fillStyle = "#444444";
    ctx.font = "400 26px system-ui, -apple-system, sans-serif";
    ctx.fillText(line, margin, y);
    currentLines.push(line);
    y += 36;
  }
  y += 10;
  ctx.strokeStyle = "#cccccc";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(margin, y);
  ctx.lineTo(pageWidth - margin, y);
  ctx.stroke();
  y += 52;

  const drawHeading = (label) => {
    ensureSpace(88);
    ctx.fillStyle = "#1a1a1a";
    ctx.font = "700 26px system-ui, -apple-system, sans-serif";
    ctx.fillText(label.toUpperCase(), margin, y);
    currentLines.push(label);
    y += 40;
  };

  const drawWrapped = (text, font, lineHeight) => {
    ctx.font = font;
    for (const line of wrapLearnPdfLines(ctx, text, contentWidth)) {
      ensureSpace(lineHeight + 8);
      ctx.fillStyle = "#222222";
      ctx.font = font;
      ctx.fillText(line, margin, y);
      currentLines.push(line);
      y += lineHeight;
    }
  };

  drawHeading("Hands-on activity");
  drawWrapped(companion.activity, "400 30px Georgia, serif", 42);
  y += 26;

  drawHeading("Simple materials");
  for (const material of companion.materials || []) {
    drawWrapped(`☐  ${material}`, "400 28px Georgia, serif", 38);
  }
  y += 26;

  drawHeading("Talk & wonder together");
  for (const prompt of companion.prompts || []) {
    drawWrapped(`•  ${prompt}`, "400 28px Georgia, serif", 38);
  }
  y += 32;

  if (maxY - y < 380) {
    startPage(false);
  }
  const boxHeight = Math.max(360, maxY - y - 20);
  ctx.strokeStyle = "#666666";
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 10]);
  ctx.strokeRect(margin, y, contentWidth, boxHeight);
  ctx.setLineDash([]);
  ctx.fillStyle = "#444444";
  ctx.font = "600 26px system-ui, -apple-system, sans-serif";
  const drawLabel =
    companion.drawingPrompt || "Draw, tally, or record what you noticed together:";
  let drawY = y + 46;
  for (const line of wrapLearnPdfLines(ctx, drawLabel, contentWidth - 48)) {
    if (drawY > y + boxHeight - 24) break;
    ctx.fillText(line, margin + 24, drawY);
    currentLines.push(line);
    drawY += 36;
  }
  drawFooter(ctx, canvases.length);

  const normalizePdfAccessibleText = (lines) =>
    (lines || [])
      .join("\n")
      .replace(/×/g, "x")
      .replace(/÷/g, "/")
      .replace(/[−–—]/g, "-")
      .replace(/≤/g, "<=")
      .replace(/≥/g, ">=")
      .replace(/≠/g, "!=");

  const pages = [];
  for (let i = 0; i < canvases.length; i += 1) {
    const pageCanvas = canvases[i];
    const blob = await new Promise((resolve) =>
      pageCanvas.toBlob(resolve, "image/jpeg", 0.9)
    );
    if (!blob) continue;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    pages.push({
      bytes,
      width: pageWidth,
      height: pageHeight,
      accessibleText: normalizePdfAccessibleText(pageTexts[i]),
    });
  }
  if (!pages.length) return;
  const pdfBytes = builder(pages);
  const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
  const pdfUrl = URL.createObjectURL(pdfBlob);
  const link = document.createElement("a");
  const safeSlug = String(item.id || "storybox-lesson")
    .replace(/[^a-z0-9_-]+/gi, "-")
    .toLowerCase();
  link.href = pdfUrl;
  link.download = `${safeSlug}-take-it-offline.pdf`;
  link.rel = "noopener noreferrer";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(pdfUrl), 60000);
}

function handleLearnModalTabTrap(event) {
  if (event.key !== "Tab") return;
  const modal = $("#learn-detail-modal");
  if (!modal || modal.classList.contains("hidden")) return;
  const focusables = [
    ...modal.querySelectorAll(
      'a[href], button:not([disabled]), summary, input:not([disabled]), select:not([disabled]), textarea:not([disabled]), video[controls], [tabindex]:not([tabindex="-1"])'
    ),
  ].filter((el) => el.offsetParent !== null);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (event.shiftKey) {
    if (document.activeElement === first || !modal.contains(document.activeElement)) {
      event.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !modal.contains(document.activeElement)) {
    event.preventDefault();
    first.focus();
  }
}

function closeLearnDetailModal() {
  const modal = $("#learn-detail-modal");
  if (!modal || modal.classList.contains("hidden")) return;
  modal.removeEventListener("keydown", handleLearnModalTabTrap);
  modal.classList.add("hidden");
  setBackgroundInert(false);
  document.body.style.overflow = "";
  state.learnActiveItem = null;
  if (state.learnOpenerEl && typeof state.learnOpenerEl.focus === "function") {
    state.learnOpenerEl.focus();
  }
  state.learnOpenerEl = null;
}

function openLearnDetailModal(item, openerEl = null) {
  const modal = $("#learn-detail-modal");
  const titleEl = $("#learn-detail-title");
  const metaEl = $("#learn-detail-meta");
  const bodyEl = $("#learn-detail-body");
  if (!modal || !titleEl || !metaEl || !bodyEl || !item) return;
  state.learnActiveItem = item;
  state.learnOpenerEl = openerEl || document.activeElement;
  titleEl.textContent = item.title || "Storybox Learn Lesson";
  metaEl.textContent = `${item.topicLabel || item.topic || "Learn"} · ${item.ageLabel || item.ageBand || ""}${
    item.runtimeLabel ? ` · ${item.runtimeLabel}` : ""
  }`;

  const videoUrl = sanitizeLearnHttpsUrl(item.videoUrl);
  const captionsUrl = sanitizeLearnHttpsUrl(item.captionsUrl);
  const deliverableUrl = sanitizeLearnHttpsUrl(item.deliverableUrl);
  let canPlayInlineVideo = false;
  if (videoUrl) {
    try {
      canPlayInlineVideo = new URL(videoUrl, window.location.origin).origin === window.location.origin;
    } catch {
      canPlayInlineVideo = false;
    }
  }
  let captionsIsVtt = false;
  if (captionsUrl) {
    try {
      const parsedCap = new URL(captionsUrl, window.location.origin);
      captionsIsVtt =
        parsedCap.pathname.toLowerCase().endsWith(".vtt") ||
        (parsedCap.origin === window.location.origin &&
          parsedCap.pathname === "/api/learn" &&
          parsedCap.searchParams.has("captions"));
    } catch {
      captionsIsVtt = false;
    }
  }
  const standardsHtml = (item.standardsAlignments || [])
    .map((entry) => {
      const safeUrl = sanitizeLearnHttpsUrl(entry.sourceUrl);
      const nameHtml = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            entry.frameworkName
          )}</a>`
        : escapeHtml(entry.frameworkName);
      return `<li><strong>${nameHtml}${entry.code ? ` (${escapeHtml(entry.code)})` : ""}:</strong> ${escapeHtml(
        entry.description
      )}</li>`;
    })
    .join("");
  const sourcesHtml = (item.sourceNotes || [])
    .map((note) => {
      const safeUrl = sanitizeLearnHttpsUrl(note.url);
      const linkHtml = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
            note.title
          )}</a>`
        : escapeHtml(note.title);
      return `<li>${linkHtml} — ${escapeHtml(note.organization)}${
        note.note ? ` (${escapeHtml(note.note)})` : ""
      }</li>`;
    })
    .join("");
  const criteriaHtml = (item.qualityReview?.criteria || [])
    .map((label) => `<li>✓ ${escapeHtml(label)}</li>`)
    .join("");
  const guide = item.parentGuide || {};
  const offline = item.offlineCompanion || null;

  bodyEl.innerHTML = `
    <div class="learn-detail-media">
      ${
        canPlayInlineVideo
          ? `<video controls playsinline preload="metadata"${
              item.thumbnailUrl ? ` poster="${escapeHtml(item.thumbnailUrl)}"` : ""
            }>
              <source src="${escapeHtml(videoUrl)}" type="video/mp4">
              ${
                captionsIsVtt
                  ? `<track kind="captions" src="${escapeHtml(captionsUrl)}" srclang="en" label="English captions" default>`
                  : ""
              }
            </video>`
          : item.thumbnailUrl
            ? `<div class="learn-card-thumb"><img src="${escapeHtml(item.thumbnailUrl)}" alt="${escapeHtml(item.title || "Lesson artwork")}"></div>`
            : ""
      }
      <div class="learn-detail-links">
        ${
          videoUrl
            ? `<a class="${canPlayInlineVideo ? "secondary-button" : "primary-button"} compact button-link" href="${escapeHtml(
                videoUrl
              )}" target="_blank" rel="noopener noreferrer">${canPlayInlineVideo ? "Open video" : "Watch video"}</a>`
            : ""
        }
        ${
          captionsUrl
            ? `<a class="quiet-button compact button-link" href="${escapeHtml(
                captionsUrl
              )}" target="_blank" rel="noopener noreferrer">Captions</a>`
            : ""
        }
        ${
          deliverableUrl
            ? `<a class="secondary-button compact button-link" href="${escapeHtml(
                deliverableUrl
              )}" target="_blank" rel="noopener noreferrer">Open companion file</a>`
            : ""
        }
      </div>
    </div>

    <div class="learn-detail-goal">
      <strong>Learning goal</strong>
      <p>${escapeHtml(item.learningGoal || "")}</p>
    </div>

    ${
      offline
        ? `<section class="learn-offline-card" aria-label="Take it offline paper companion">
            <div class="learn-offline-header">
              <div>
                <p class="eyebrow">Screen-free paper companion</p>
                <h3>Take it offline: ${escapeHtml(offline.title)}</h3>
              </div>
              <button type="button" class="primary-button compact" id="learn-print-offline-btn">Print “Take it offline” page</button>
            </div>
            <p>${escapeHtml(offline.activity)}</p>
            <div class="learn-offline-cols">
              <div>
                <strong>Simple materials</strong>
                <ul>${(offline.materials || []).map((m) => `<li>${escapeHtml(m)}</li>`).join("")}</ul>
              </div>
              <div>
                <strong>Talk &amp; wonder together</strong>
                <ul>${(offline.prompts || []).map((p) => `<li>${escapeHtml(p)}</li>`).join("")}</ul>
              </div>
            </div>
            ${
              offline.drawingPrompt
                ? `<p class="learn-offline-draw"><strong>Observation / drawing prompt:</strong> ${escapeHtml(
                    offline.drawingPrompt
                  )}</p>`
                : ""
            }
          </section>`
        : ""
    }

    <section class="learn-detail-section">
      <h3>Parent guide</h3>
      <p><strong>Why it matters:</strong> ${escapeHtml(guide.whyItMatters || "")}</p>
      ${
        Array.isArray(guide.talkAbout) && guide.talkAbout.length
          ? `<p><strong>Talk about:</strong></p><ul>${guide.talkAbout
              .map((p) => `<li>${escapeHtml(p)}</li>`)
              .join("")}</ul>`
          : ""
      }
      <p><strong>Try together:</strong> ${escapeHtml(guide.tryTogether || "")}</p>
    </section>

    <details class="learn-detail-transcript">
      <summary>Read complete transcript</summary>
      <pre class="editorial-preserve-lines">${escapeHtml(item.transcript || "")}</pre>
    </details>

    <section class="learn-detail-section">
      <h3>Standards alignment &amp; source notes</h3>
      <ul class="learn-standards-list">${standardsHtml}</ul>
      ${sourcesHtml ? `<p><strong>Sources</strong></p><ul class="learn-sources-list">${sourcesHtml}</ul>` : ""}
      <p class="learn-disclaimer">${escapeHtml(state.learnCatalog?.standardsDisclaimer || "")}</p>
    </section>

    <section class="learn-detail-section">
      <h3>Storybox Quality Review passed${
        item.qualityReview?.total ? ` (${escapeHtml(String(item.qualityReview.total))}/35)` : ""
      }</h3>
      <ul class="learn-criteria-list">${criteriaHtml}</ul>
    </section>
  `;

  $("#learn-print-offline-btn")?.addEventListener("click", () => printLearnOfflineCompanion(item));
  setBackgroundInert(true);
  modal.classList.remove("hidden");
  modal.removeEventListener("keydown", handleLearnModalTabTrap);
  modal.addEventListener("keydown", handleLearnModalTabTrap);
  document.body.style.overflow = "hidden";
  $("#close-learn-detail")?.focus();
}

function renderLearnCatalog() {
  const catalog = state.learnCatalog;
  const topicWrap = $("#learn-topic-filters");
  const ageWrap = $("#learn-age-filters");
  const grid = $("#learn-catalog-grid");
  const statusEl = $("#learn-status");
  const pathsEl = $("#learn-math-paths");
  const criteriaEl = $("#learn-criteria-list");
  const disclaimerEl = $("#learn-standards-disclaimer");
  if (!catalog || !topicWrap || !ageWrap || !grid || !statusEl) return;

  const topics = catalog.topics || {};
  const ageBands = catalog.ageBands || {};
  topicWrap.innerHTML = [
    `<button type="button" class="learn-pill${state.learnTopicFilter === "all" ? " active" : ""}" data-learn-topic="all" aria-pressed="${state.learnTopicFilter === "all"}">All topics</button>`,
    ...Object.entries(topics).map(
      ([id, info]) =>
        `<button type="button" class="learn-pill${state.learnTopicFilter === id ? " active" : ""}" data-learn-topic="${escapeHtml(
          id
        )}" aria-pressed="${state.learnTopicFilter === id}">${escapeHtml(info.label)}</button>`
    ),
  ].join("");

  ageWrap.innerHTML = [
    `<button type="button" class="learn-pill${state.learnAgeFilter === "all" ? " active" : ""}" data-learn-age="all" aria-pressed="${state.learnAgeFilter === "all"}">All ages</button>`,
    ...Object.entries(ageBands).map(
      ([id, label]) =>
        `<button type="button" class="learn-pill${state.learnAgeFilter === id ? " active" : ""}" data-learn-age="${escapeHtml(
          id
        )}" aria-pressed="${state.learnAgeFilter === id}">${escapeHtml(label)}</button>`
    ),
  ].join("");

  topicWrap.querySelectorAll("[data-learn-topic]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.learnTopicFilter = btn.dataset.learnTopic || "all";
      renderLearnCatalog();
    });
  });
  ageWrap.querySelectorAll("[data-learn-age]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.learnAgeFilter = btn.dataset.learnAge || "all";
      renderLearnCatalog();
    });
  });

  const allItems = Array.isArray(catalog.items) ? catalog.items : [];
  const filtered = allItems.filter((item) => {
    if (state.learnTopicFilter !== "all" && item.topic !== state.learnTopicFilter) return false;
    if (state.learnAgeFilter !== "all" && item.ageBand !== state.learnAgeFilter) return false;
    return true;
  });

  if (!filtered.length) {
    statusEl.textContent = allItems.length
      ? "No published Learn pieces match this filter yet."
      : "First human-reviewed Learn episodes are in editorial review.";
    grid.innerHTML = `<div class="learn-empty-card">
      <h3>${allItems.length ? "Nothing in this filter yet" : "Human-reviewed library launching"}</h3>
      <p>${
        allItems.length
          ? "Try choosing All topics or All ages to see every published lesson."
          : "Every piece in Storybox Learn passes our 7-part quality bar, standards alignment, transcript check, and printable Take it offline companion review before it publishes here."
      }</p>
    </div>`;
  } else {
    statusEl.textContent = `${filtered.length} published ${filtered.length === 1 ? "piece" : "pieces"}`;
    grid.innerHTML = filtered
      .map((item) => {
        const thumb = item.thumbnailUrl
          ? `<img src="${escapeHtml(item.thumbnailUrl)}" alt="${escapeHtml(item.title)}" loading="lazy">`
          : `<div class="learn-card-placeholder" aria-hidden="true">${escapeHtml(
              (item.title || "S").slice(0, 1).toUpperCase()
            )}</div>`;
        return `<article class="learn-card">
          <div class="learn-card-thumb">${thumb}</div>
          <div class="learn-card-body">
            <div class="learn-card-meta">
              <span class="learn-badge">${escapeHtml(item.topicLabel || item.topic)}</span>
              <span>${escapeHtml(item.ageLabel || item.ageBand)}</span>
              ${item.runtimeLabel ? `<span>${escapeHtml(item.runtimeLabel)}</span>` : ""}
            </div>
            <h3>${escapeHtml(item.title)}</h3>
            ${item.hook ? `<p class="learn-card-hook">${escapeHtml(item.hook)}</p>` : ""}
            <p class="learn-card-goal"><strong>Learning goal:</strong> ${escapeHtml(item.learningGoal || "")}</p>
            <div class="learn-card-footer">
              <span class="learn-quality-pill">✓ Quality reviewed · Printable companion</span>
              <button type="button" class="primary-button compact" data-learn-open="${escapeHtml(item.id)}">Open lesson</button>
            </div>
          </div>
        </article>`;
      })
      .join("");
    grid.querySelectorAll("[data-learn-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = filtered.find((entry) => entry.id === btn.dataset.learnOpen);
        if (target) openLearnDetailModal(target, btn);
      });
    });
  }

  if (pathsEl) {
    pathsEl.innerHTML = (catalog.mathPaths || [])
      .map((path) => {
        const count = allItems.filter(
          (item) => item.topic === "math" && item.ageBand === path.ageBand
        ).length;
        return `<article class="learn-path-card">
          <div class="learn-path-meta">
            <span class="learn-badge">${escapeHtml(path.ageLabel)}</span>
            <span>${count ? `${count} published` : "In studio"}</span>
          </div>
          <h3>${escapeHtml(path.focus)}</h3>
          <p>${escapeHtml(path.summary)}</p>
          <p class="learn-path-frameworks">${escapeHtml((path.frameworks || []).join(" · "))}</p>
          <button type="button" class="quiet-button compact" data-learn-path-age="${escapeHtml(path.ageBand)}">Filter ${escapeHtml(path.ageLabel)} math</button>
        </article>`;
      })
      .join("");
    pathsEl.querySelectorAll("[data-learn-path-age]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.learnTopicFilter = "math";
        state.learnAgeFilter = btn.dataset.learnPathAge || "all";
        renderLearnCatalog();
        $("#view-learn")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  if (criteriaEl) {
    criteriaEl.innerHTML = (catalog.qualityCriteria || [])
      .map((label) => `<li>✓ ${escapeHtml(label)}</li>`)
      .join("");
  }
  if (disclaimerEl) {
    disclaimerEl.textContent = catalog.standardsDisclaimer || "";
  }
}

async function loadLearnCatalog({ force = false } = {}) {
  const statusEl = $("#learn-status");
  if (!statusEl) return;
  if (state.learnCatalog && !force) {
    renderLearnCatalog();
    return;
  }
  const requestId = ++state.learnRequestId;
  setStatus(statusEl, "Loading Storybox Learn…", true);
  try {
    const response = await fetch("/api/learn");
    const data = await response.json().catch(() => ({}));
    if (requestId !== state.learnRequestId) return;
    if (!response.ok) throw new Error(data.error || "Could not load Storybox Learn.");
    state.learnCatalog = data;
    setStatus(statusEl, "", false);
    renderLearnCatalog();
  } catch (err) {
    if (requestId !== state.learnRequestId) return;
    setStatus(statusEl, err.message || "Could not load Storybox Learn.", false);
  }
}

$("#learn-refresh-btn")?.addEventListener("click", () => {
  state.learnCatalog = null;
  loadLearnCatalog({ force: true });
});
$("#close-learn-detail")?.addEventListener("click", closeLearnDetailModal);
$("#learn-detail-modal")?.addEventListener("click", (event) => {
  if (event.target === event.currentTarget) closeLearnDetailModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.learnActiveItem) {
    closeLearnDetailModal();
  }
});

document.querySelectorAll("[data-editorial-filter]").forEach((tab) => {
  tab.addEventListener("click", () => {
    state.editorialInboxFilter = tab.dataset.editorialFilter || "inbox";
    state.editorialInbox = null;
    loadEditorialInbox({ force: true });
  });
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const tabs = [...document.querySelectorAll("[data-editorial-filter]")];
    const currentIndex = tabs.indexOf(tab);
    if (currentIndex < 0) return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const next = tabs[(currentIndex + direction + tabs.length) % tabs.length];
    next?.focus();
    next?.click();
  });
});

async function loadAdminFunnelDashboard() {
  const grid = $("#admin-funnel-grid");
  const dailyBody = $("#admin-funnel-daily");
  const period = $("#admin-funnel-period");
  if (!state.youtubeFactoryAdmin || !grid || !dailyBody) return;
  grid.innerHTML = '<div class="admin-funnel-card">Loading conversion data…</div>';
  try {
    const response = await fetch("/api/pilot-metrics");
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Conversion data is unavailable.");
    const unique = data.unique || {};
    const totals = data.totals || {};
    const conversions = data.conversions || {};
    const cards = [
      ["Unique visits", unique.landing_visit || 0],
      ["Create opens", `${unique.create_opened || 0} · ${conversions.visitToCreateOpen || 0}%`],
      ["Story submissions", `${unique.story_submitted || 0} · ${conversions.visitToSubmission || 0}%`],
      ["Stories created", `${unique.story_created || 0} · ${conversions.visitToStory || 0}%`],
      ["Stories approved", `${unique.story_approved || 0} · ${conversions.visitToApproval || 0}%`],
      ["7-day returns", `${unique.seven_day_return || 0} · ${conversions.sevenDayReturn || 0}%`],
      ["Story feedback", `${totals.story_feedback_positive || 0} loved · ${totals.story_feedback_negative || 0} needs work`],
    ];
    grid.innerHTML = cards
      .map(([label, value]) => `<div class="admin-funnel-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(String(value))}</strong></div>`)
      .join("");
    const activeDays = (data.daily || [])
      .filter((day) => Object.keys(day).some((key) => key.startsWith("unique_") && Number(day[key]) > 0))
      .slice(-14)
      .reverse();
    dailyBody.innerHTML = activeDays.length
      ? activeDays
          .map(
            (day) => `<tr>
              <td>${escapeHtml(day.date)}</td>
              <td>${Number(day.unique_landing_visit || 0)}</td>
              <td>${Number(day.unique_create_opened || 0)}</td>
              <td>${Number(day.unique_story_submitted || 0)}</td>
              <td>${Number(day.unique_story_created || 0)}</td>
              <td>${Number(day.unique_story_approved || 0)}</td>
            </tr>`
          )
          .join("")
      : '<tr><td colspan="6">No post-launch funnel data yet.</td></tr>';
    const notesList = $("#admin-feedback-notes");
    if (notesList) {
      const notes = Array.isArray(data.feedbackNotes) ? data.feedbackNotes : [];
      notesList.innerHTML = notes.length
        ? notes
            .slice(0, 20)
            .map((item) => {
              const badge =
                item.sentiment === "positive"
                  ? "👍 Loved it"
                  : item.sentiment === "negative"
                    ? "👎 Needs work"
                    : "Note";
              const pillClass =
                item.sentiment === "positive"
                  ? "positive"
                  : item.sentiment === "negative"
                    ? "negative"
                    : "";
              const when = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : "";
              return `<li class="admin-feedback-note-item">
                <div class="admin-feedback-note-meta">
                  <span class="admin-feedback-pill ${pillClass}">${escapeHtml(badge)}</span>
                  ${when ? `<time>${escapeHtml(when)}</time>` : ""}
                </div>
                <p>${escapeHtml(item.note || "")}</p>
              </li>`;
            })
            .join("")
        : '<li class="admin-feedback-note-empty">No parent feedback notes yet.</li>';
    }
    if (period) {
      period.textContent = data.trackingStartedAt
        ? `Unique conversion tracking since ${new Date(data.trackingStartedAt).toLocaleDateString()}. Anonymous IDs are hashed server-side; no names or child data are collected.`
        : "Privacy-safe unique visitor tracking starts when this update is deployed.";
    }
  } catch (err) {
    grid.innerHTML = `<div class="admin-funnel-card">${escapeHtml(err.message || "Conversion data is unavailable.")}</div>`;
    dailyBody.innerHTML = "";
  }
}

function renderYouTubeFactory(catalog) {
  const badgesEl = $("#factory-meta-badges");
  const gridEl = $("#factory-episodes-grid");
  if (!badgesEl || !gridEl) return;
  badgesEl.innerHTML = [
    `<span class="movie-shot-pill ready">${escapeHtml(catalog.seriesTitle)} · Season 1</span>`,
    `<span class="movie-shot-pill">${escapeHtml(String(catalog.targetBeats))} beats · ${escapeHtml(String(catalog.targetBridges))} bridges</span>`,
    `<span class="movie-shot-pill">${escapeHtml(catalog.estimatedCostRangeUsd)}</span>`,
  ].join("");

  gridEl.innerHTML = (catalog.episodes || [])
    .map(
      (ep) => `
      <article class="factory-episode-card">
        <p class="eyebrow">Episode ${escapeHtml(String(ep.episode_number))} · ${escapeHtml(ep.mood)} → ${escapeHtml(ep.ending_mood)}</p>
        <h2>${escapeHtml(ep.title)}</h2>
        <p>${escapeHtml(ep.premise)}</p>
        <ol class="factory-acts-list">
          ${(ep.acts || []).map((act) => `<li>${escapeHtml(act)}</li>`).join("")}
        </ol>
        <code class="factory-cli-code">${escapeHtml(ep.cliCommand)}</code>
        <div class="factory-episode-actions">
          <button type="button" class="primary-button compact" data-factory-launch="${escapeHtml(ep.id)}">Load 10-min Episode into Studio</button>
          <button type="button" class="secondary-button compact" data-factory-copy="${escapeHtml(ep.cliCommand)}">Copy 1080p CLI</button>
        </div>
      </article>
    `
    )
    .join("");

  gridEl.querySelectorAll("[data-factory-launch]").forEach((btn) => {
    btn.addEventListener("click", () => launchFactoryEpisodeInStudio(btn.dataset.factoryLaunch));
  });
  gridEl.querySelectorAll("[data-factory-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const cmd = btn.dataset.factoryCopy || "";
      try {
        await navigator.clipboard.writeText(cmd);
        $("#factory-status").textContent = "Copied 1080p FFmpeg Factory CLI command to clipboard.";
      } catch {
        $("#factory-status").textContent = `Copy command: ${cmd}`;
      }
    });
  });
}

async function launchFactoryEpisodeInStudio(episodeId) {
  const statusEl = $("#factory-status");
  if (!state.youtubeFactoryAdmin || !episodeId) return;
  statusEl.textContent = "Loading episode preset into Storybox Studio…";
  try {
    const response = await fetch("/api/youtube-factory", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ episodeId }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.preset) {
      throw new Error(data.error || "Could not load episode preset.");
    }
    const p = data.preset;
    $("#nickname").value = p.nickname || "Pippa";
    $("#age").value = p.age || "6-7";
    $("#interests").value = p.interests || "";
    $("#characters").value = p.characters || "";
    $("#lesson").value = p.lesson || "";
    const moodInput = document.querySelector(`input[name="mood"][value="${CSS.escape(p.mood)}"]`);
    if (moodInput) moodInput.checked = true;
    const minInput = document.querySelector(`input[name="minutes"][value="${CSS.escape(String(p.minutes))}"]`);
    if (minInput) minInput.checked = true;
    state.pendingFactoryVisualBible = p.visualBible || "";
    state.pendingFactoryPresetSignature = currentFactoryPresetSignature();
    if ($("#visual-bible")) $("#visual-bible").value = p.visualBible || "";
    showView("create");
    setStatus(
      $("#form-status"),
      `Loaded YouTube Factory Episode ${p.episodeNumber} (${p.title}) as a 10-minute Studio preset. Confirm parent checkbox and click Create story.`
    );
  } catch (err) {
    statusEl.textContent = err.message || "Could not load episode preset.";
  }
}

function currentFactoryPresetSignature() {
  const checkedMood = document.querySelector('input[name="mood"]:checked')?.value || "";
  const checkedMinutes = document.querySelector('input[name="minutes"]:checked')?.value || "";
  return JSON.stringify([
    $("#nickname")?.value || "",
    $("#age")?.value || "",
    $("#interests")?.value || "",
    $("#characters")?.value || "",
    $("#lesson")?.value || "",
    checkedMood,
    checkedMinutes,
  ]);
}

function openCharacterDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(CHARACTER_DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(CHARACTER_PORTRAIT_STORE_NAME)) {
        request.result.createObjectStore(CHARACTER_PORTRAIT_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function useCharacterPortraitStore(mode, operation) {
  const db = await openCharacterDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(CHARACTER_PORTRAIT_STORE_NAME, mode);
    const request = operation(transaction.objectStore(CHARACTER_PORTRAIT_STORE_NAME));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => reject(transaction.error);
  });
}

const saveLocalCharacterPortrait = (characterId, blob) =>
  useCharacterPortraitStore("readwrite", (store) => store.put(blob, characterId));
const getLocalCharacterPortrait = (characterId) =>
  useCharacterPortraitStore("readonly", (store) => store.get(characterId));
const deleteLocalCharacterPortrait = (characterId) =>
  useCharacterPortraitStore("readwrite", (store) => store.delete(characterId));

function readLocalCharacters() {
  try {
    const parsed = JSON.parse(localStorage.getItem(CHARACTERS_STORAGE_KEY) || "[]");
    return Array.isArray(parsed) ? parsed.filter((c) => c && c.id && c.name) : [];
  } catch {
    return [];
  }
}

function writeLocalCharacters(characters) {
  try {
    localStorage.setItem(CHARACTERS_STORAGE_KEY, JSON.stringify(characters));
  } catch {
    // Ignore storage quota issues
  }
}

const MAX_SELECTED_CAST_CHARACTERS = 4;

const STARTER_CHARACTERS = [
  {
    id: "starter-pippa",
    name: "Pippa",
    role: "Child hero",
    appearance: "6yo girl, curly chestnut hair, rosy cheeks",
    outfit: "ochre beanie, sage cardigan, overalls, brass compass",
    palette: "honey gold & moss",
    personality: "Curious, brave, kind",
    portraitUrl: "/art/characters/pippa.webp",
    hasPortrait: true,
    isStarter: true,
  },
  {
    id: "starter-bramble",
    name: "Bramble",
    role: "Animal companion",
    appearance: "scruffy brown terrier puppy, floppy ears",
    outfit: "terracotta-red neckerchief",
    palette: "warm brown & terracotta",
    personality: "Loyal, playful, wiggly",
    portraitUrl: "/art/characters/bramble.webp",
    hasPortrait: true,
    isStarter: true,
  },
  {
    id: "starter-barnaby",
    name: "Barnaby",
    role: "Wise guide",
    appearance: "round speckled tawny owl",
    outfit: "brass spectacles, blue scarf, glowing lantern",
    palette: "twilight blue & amber",
    personality: "Calm, wise storyteller",
    portraitUrl: "/art/characters/barnaby.webp",
    hasPortrait: true,
    isStarter: true,
  },
  {
    id: "starter-milo",
    name: "Milo",
    role: "Playful sidekick",
    appearance: "little russet fox kit, cream-tipped tail",
    outfit: "green-striped scarf, rolled treasure map",
    palette: "autumn russet & pine",
    personality: "Clever, cheerful",
    portraitUrl: "/art/characters/milo.webp",
    hasPortrait: true,
    isStarter: true,
  },
  {
    id: "starter-clover",
    name: "Clover",
    role: "Child hero",
    appearance: "5yo child, dark braids, warm brown skin",
    outfit: "sky-blue raincoat, yellow boots, starry umbrella",
    palette: "sky blue & honey yellow",
    personality: "Imaginative, joyful",
    portraitUrl: "/art/characters/clover.webp",
    hasPortrait: true,
    isStarter: true,
  },
  {
    id: "starter-lumi",
    name: "Lumi",
    role: "Magical friend",
    appearance: "tiny firefly sprite, golden watercolor wings",
    outfit: "acorn cap, soft green leaf cloak",
    palette: "golden stardust & lavender",
    personality: "Gentle, encouraging",
    portraitUrl: "/art/characters/lumi.webp",
    hasPortrait: true,
    isStarter: true,
  },
];

function getAllCastableCharacters() {
  return [...state.characters, ...STARTER_CHARACTERS];
}

function writeLocalUnsyncedCharacters(characters) {
  writeLocalCharacters((Array.isArray(characters) ? characters : []).filter((c) => c && !c.synced && !c.isStarter));
}

function getSelectedCastCharacters() {
  return getAllCastableCharacters().filter((c) => state.selectedCharacterIds.has(c.id));
}

function composeSelectedCharactersPrompt(selected, extraText = "") {
  const maxLength = 480;
  const valid = selected.filter((c) => c && c.name);
  const extra = String(extraText || "").trim();
  const rawParts = valid.map((c) =>
    c.personality ? `${c.name} (${c.personality})` : `${c.name} (${c.role || "friend"})`
  );
  if (extra) rawParts.push(extra);
  if (!rawParts.length) return "";
  const unclipped = rawParts.join("; ");
  if (unclipped.length <= maxLength) return unclipped;
  const perSlot = Math.max(18, Math.floor((maxLength - (rawParts.length - 1) * 2) / rawParts.length));
  return rawParts
    .map((full) => (full.length <= perSlot ? full : `${full.slice(0, Math.max(8, perSlot - 1)).trimEnd()}…`))
    .join("; ")
    .slice(0, maxLength);
}

function composeSelectedCharactersVisualBible(selected) {
  const valid = selected.filter((c) => c && c.name && c.appearance);
  if (!valid.length) return "";
  const prefix = "Recurring cast — ";
  const suffix = ". Keep faces, outfits, proportions, and warm watercolor palette consistent in every scene.";
  const fullItems = valid.map((c) => {
    const details = [`${c.name} (${c.role || "character"}): ${c.appearance}`];
    if (c.outfit) details.push(`wearing ${c.outfit}`);
    if (c.palette) details.push(`palette: ${c.palette}`);
    return details.join("; ");
  });
  const unclipped = `${prefix}${fullItems.join(" | ")}${suffix}`;
  if (unclipped.length <= 600) return unclipped;
  const compactPrefix = "Cast: ";
  const compactSuffix = ". Keep faces, outfits & palettes consistent.";
  const compactItems = valid.map((c) => [c.name, c.appearance, c.outfit, c.palette].filter(Boolean).join(", "));
  const compactUnclipped = `${compactPrefix}${compactItems.join(" | ")}${compactSuffix}`;
  if (compactUnclipped.length <= 600) return compactUnclipped;
  const budget = Math.max(80, 600 - compactPrefix.length - compactSuffix.length);
  const perCharBudget = Math.max(40, Math.floor((budget - (valid.length - 1) * 3) / valid.length));
  const items = compactItems.map((full) =>
    full.length <= perCharBudget ? full : `${full.slice(0, Math.max(12, perCharBudget - 1)).trimEnd()}…`
  );
  return `${compactPrefix}${items.join(" | ")}${compactSuffix}`.slice(0, 600);
}

function clipVisualBibleSource(value, budget) {
  const text = String(value || "");
  if (text.length <= budget) return text;
  const items = text.split(" | ");
  if (items.length < 2) return `${text.slice(0, Math.max(1, budget - 1)).trimEnd()}…`;
  const perItem = Math.max(20, Math.floor((budget - (items.length - 1) * 3) / items.length));
  return items
    .map((item) => (item.length <= perItem ? item : `${item.slice(0, Math.max(8, perItem - 1)).trimEnd()}…`))
    .join(" | ")
    .slice(0, budget);
}

function revokeUrlSet(urlSet) {
  urlSet.forEach((url) => URL.revokeObjectURL(url));
  urlSet.clear();
}

function setCharacterPortraitPreview(blob, staticUrl = "") {
  const img = $("#character-portrait-img");
  const placeholder = $("#character-portrait-placeholder");
  const clearBtn = $("#clear-character-portrait-btn");
  if (state.pendingCharacterPortraitUrl) {
    URL.revokeObjectURL(state.pendingCharacterPortraitUrl);
    state.pendingCharacterPortraitUrl = null;
  }
  if (blob && img) {
    const url = URL.createObjectURL(blob);
    state.pendingCharacterPortraitUrl = url;
    img.src = url;
    img.classList.remove("hidden");
    placeholder?.classList.add("hidden");
    clearBtn?.classList.remove("hidden");
  } else if (staticUrl && img) {
    img.src = staticUrl;
    img.classList.remove("hidden");
    placeholder?.classList.add("hidden");
    clearBtn?.classList.remove("hidden");
  } else {
    if (img) {
      img.removeAttribute("src");
      img.classList.add("hidden");
    }
    placeholder?.classList.remove("hidden");
    clearBtn?.classList.add("hidden");
  }
}

function resetCharacterForm() {
  const form = $("#character-form");
  if (!form) return;
  state.characterFormGeneration += 1;
  form.reset();
  if ($("#character-id")) $("#character-id").value = "";
  if ($("#character-form-heading")) $("#character-form-heading").textContent = "Build a main character";
  if ($("#save-character-btn")) $("#save-character-btn").textContent = "Save character";
  $("#cancel-character-edit-btn")?.classList.add("hidden");
  state.pendingCharacterPortraitBlob = null;
  state.pendingCharacterStaticPortraitUrl = "";
  state.pendingCharacterSourceSnapshot = null;
  state.pendingCharacterPortraitMeta = null;
  state.characterPortraitRemoved = false;
  setCharacterPortraitPreview(null);
}

async function loadCharacterIntoForm(character, { asNewCopy = false } = {}) {
  if (!character) return;
  state.characterFormGeneration += 1;
  const gen = state.characterFormGeneration;
  if ($("#character-id")) $("#character-id").value = asNewCopy ? "" : character.id;
  if ($("#character-name")) $("#character-name").value = character.name || "";
  if ($("#character-role")) $("#character-role").value = character.role || "Child hero";
  if ($("#character-appearance")) $("#character-appearance").value = character.appearance || "";
  if ($("#character-outfit")) $("#character-outfit").value = character.outfit || "";
  if ($("#character-palette")) $("#character-palette").value = character.palette || "";
  if ($("#character-personality")) $("#character-personality").value = character.personality || "";
  if ($("#character-form-heading")) {
    $("#character-form-heading").textContent = asNewCopy
      ? `Customize ${character.name}`
      : `Edit ${character.name}`;
  }
  if ($("#save-character-btn")) {
    $("#save-character-btn").textContent = asNewCopy ? "Save my version" : "Update character";
  }
  $("#cancel-character-edit-btn")?.classList.remove("hidden");
  state.pendingCharacterPortraitBlob = null;
  state.pendingCharacterStaticPortraitUrl = character.portraitUrl || "";
  state.pendingCharacterSourceSnapshot = asNewCopy
    ? {
        appearance: character.appearance || "",
        outfit: character.outfit || "",
        palette: character.palette || "",
      }
    : null;
  state.pendingCharacterPortraitMeta = null;
  state.characterPortraitRemoved = false;
  const blob = asNewCopy ? null : await getLocalCharacterPortrait(character.id).catch(() => null);
  if (gen !== state.characterFormGeneration) return;
  setCharacterPortraitPreview(blob || null, blob ? "" : character.portraitUrl || "");
  $("#character-form")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
}

async function loadCharacters() {
  const localOnlyChars = readLocalCharacters().filter((c) => c && !c.synced);
  const byId = new Map(localOnlyChars.map((c) => [c.id, c]));
  const syncBadge = $("#characters-sync-badge");
  if (state.account) {
    try {
      const response = await fetch("/api/characters");
      if (response.ok) {
        const data = await response.json();
        const cloudIds = new Set();
        for (const cloudChar of data.characters || []) {
          cloudIds.add(cloudChar.id);
          const prev = byId.get(cloudChar.id);
          if (prev && !prev.synced && String(prev.updatedAt || "") > String(cloudChar.updatedAt || "")) {
            continue;
          }
          byId.set(cloudChar.id, { ...cloudChar, synced: true });
        }
        // Remove any previously selected IDs that were deleted on another device
        const starterIds = new Set(STARTER_CHARACTERS.map((c) => c.id));
        state.selectedCharacterIds = new Set(
          [...state.selectedCharacterIds].filter((id) => byId.has(id) || starterIds.has(id))
        );
        if (syncBadge) syncBadge.textContent = "Synced with your parent account";
      }
    } catch {
      if (syncBadge) syncBadge.textContent = "Saved on this device";
    }
  } else {
    // Never keep signed-in cloud characters in localStorage after sign-out
    writeLocalUnsyncedCharacters(localOnlyChars);
    const starterIds = new Set(STARTER_CHARACTERS.map((c) => c.id));
    state.selectedCharacterIds = new Set(
      [...state.selectedCharacterIds].filter((id) => byId.has(id) || starterIds.has(id))
    );
    if (syncBadge) syncBadge.textContent = "Saved on this device";
  }
  state.characters = [...byId.values()].sort((a, b) =>
    String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || ""))
  );
  writeLocalUnsyncedCharacters(state.characters);
  renderCharacterStage();
  await renderCreateCastPicker();
  await renderCharactersGallery();
  if (storyCircleState.open) {
    const validIds = new Set(getAllCastableCharacters().map((c) => c.id));
    storyCircleState.selectedCharacterIds = new Set(
      [...storyCircleState.selectedCharacterIds].filter((id) => validIds.has(id))
    );
    await renderStoryCircleStep();
  }
}

function renderCharacterStage() {
  const stage = $("#character-stage-grid");
  if (!stage) return;
  const note = $("#character-stage-cast-note");
  const selectedCount = state.selectedCharacterIds.size;
  if (note) {
    note.textContent =
      selectedCount > 0
        ? `${selectedCount} selected for your next story · ${STARTER_CHARACTERS.length} ready on stage`
        : `${STARTER_CHARACTERS.length} watercolor characters ready`;
  }
  stage.innerHTML = "";
  STARTER_CHARACTERS.forEach((character) => {
    const selected = state.selectedCharacterIds.has(character.id);
    const actor = document.createElement("article");
    actor.className = `stage-actor${selected ? " selected" : ""}`;

    const portraitWrap = document.createElement("div");
    portraitWrap.className = "stage-actor-portrait";
    portraitWrap.title = `Customize ${character.name}`;
    const img = document.createElement("img");
    img.src = character.portraitUrl;
    img.alt = `${character.name} watercolor portrait`;
    img.loading = "lazy";
    portraitWrap.append(img);
    if (selected) {
      const badge = document.createElement("span");
      badge.className = "stage-actor-badge";
      badge.textContent = "Cast ✓";
      portraitWrap.append(badge);
    }
    portraitWrap.addEventListener("click", () => {
      loadCharacterIntoForm(character, { asNewCopy: true });
      setStatus(
        $("#character-form-status"),
        `Loaded ${character.name}'s watercolor portrait and look into the builder. Tweak anything and click Save my version, or click Paint watercolor portrait for a custom look.`
      );
    });

    const title = document.createElement("h3");
    title.textContent = character.name;
    const role = document.createElement("span");
    role.className = "stage-actor-role";
    role.textContent = character.role;
    const blurb = document.createElement("p");
    blurb.className = "stage-actor-blurb";
    blurb.textContent = character.outfit || character.appearance;

    const actions = document.createElement("div");
    actions.className = "stage-actor-actions";

    const useBtn = document.createElement("button");
    useBtn.type = "button";
    useBtn.className = selected ? "secondary-button compact" : "primary-button compact";
    useBtn.textContent = selected ? "In your cast ✓" : "Use in story";
    useBtn.addEventListener("click", async () => {
      if (!state.selectedCharacterIds.has(character.id) && state.selectedCharacterIds.size >= MAX_SELECTED_CAST_CHARACTERS) {
        const oldest = state.selectedCharacterIds.values().next().value;
        if (oldest) state.selectedCharacterIds.delete(oldest);
      }
      state.selectedCharacterIds.add(character.id);
      renderCharacterStage();
      await renderCreateCastPicker();
      syncCreateMoreOptionsDisclosure();
      showView("create");
      setStatus(
        $("#form-status"),
        `Cast ${character.name} in your next story! Their written look, outfit, and watercolor palette will guide story illustrations and movies.`
      );
    });

    const customizeBtn = document.createElement("button");
    customizeBtn.type = "button";
    customizeBtn.className = "text-button";
    customizeBtn.textContent = "Customize";
    customizeBtn.addEventListener("click", () => {
      loadCharacterIntoForm(character, { asNewCopy: true });
      setStatus(
        $("#character-form-status"),
        `Loaded ${character.name}'s watercolor portrait and look into the builder. Make them yours and click Save my version.`
      );
    });

    actions.append(useBtn, customizeBtn);
    actor.append(portraitWrap, title, role, blurb, actions);
    stage.append(actor);
  });
}

async function renderCreateCastPicker() {
  const container = $("#create-cast-chips");
  if (!container) return;
  revokeUrlSet(castChipPortraitUrls);
  const castable = getAllCastableCharacters();
  const portraits = await Promise.all(
    castable.map((c) => (c.isStarter ? Promise.resolve(null) : getLocalCharacterPortrait(c.id).catch(() => null)))
  );
  const customNames = new Set(state.characters.map((c) => (c.name || "").trim().toLowerCase()));
  const starterNames = new Set(STARTER_CHARACTERS.map((c) => (c.name || "").trim().toLowerCase()));
  container.innerHTML = "";
  castable.forEach((character, idx) => {
    const selected = state.selectedCharacterIds.has(character.id);
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = `cast-chip${selected ? " selected" : ""}`;
    chip.setAttribute("aria-pressed", selected ? "true" : "false");
    const portraitBlob = portraits[idx];
    if (portraitBlob) {
      const img = document.createElement("img");
      const url = URL.createObjectURL(portraitBlob);
      castChipPortraitUrls.add(url);
      img.src = url;
      img.alt = "";
      img.className = "cast-chip-avatar";
      chip.append(img);
    } else if (character.portraitUrl) {
      const img = document.createElement("img");
      img.src = character.portraitUrl;
      img.alt = "";
      img.className = "cast-chip-avatar";
      chip.append(img);
    } else {
      const badge = document.createElement("span");
      badge.className = "cast-chip-avatar";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = (character.name || "?").slice(0, 1).toUpperCase();
      chip.append(badge);
    }
    const label = document.createElement("span");
    const lowerName = (character.name || "").trim().toLowerCase();
    const hasNameCollision = customNames.has(lowerName) && starterNames.has(lowerName);
    const suffix = hasNameCollision ? (character.isStarter ? " (Stage)" : " (Custom)") : "";
    label.textContent = `${character.name}${suffix}${selected ? " ✓" : ""}`;
    chip.title = character.isStarter
      ? `${character.name} — Storybox stage character`
      : `${character.name} — Your custom saved character`;
    chip.append(label);
    chip.addEventListener("click", () => {
      if (state.selectedCharacterIds.has(character.id)) {
        state.selectedCharacterIds.delete(character.id);
      } else {
        if (state.selectedCharacterIds.size >= MAX_SELECTED_CAST_CHARACTERS) {
          setStatus(
            $("#form-status"),
            `You can cast up to ${MAX_SELECTED_CAST_CHARACTERS} recurring characters per story so every character stays clear in the illustrations.`
          );
          return;
        }
        state.selectedCharacterIds.add(character.id);
      }
      renderCharacterStage();
      renderCreateCastPicker();
    });
    container.append(chip);
  });
}

async function renderCharactersGallery() {
  const grid = $("#characters-grid");
  const empty = $("#empty-characters");
  if (!grid || !empty) return;
  revokeUrlSet(characterPortraitUrls);
  if (!state.characters.length) {
    grid.innerHTML = "";
    empty.classList.remove("hidden");
    return;
  }
  empty.classList.add("hidden");
  const portraits = await Promise.all(
    state.characters.map((c) => getLocalCharacterPortrait(c.id).catch(() => null))
  );
  grid.innerHTML = "";
  state.characters.forEach((character, idx) => {
    const card = document.createElement("article");
    card.className = "character-card";

    const art = document.createElement("div");
    art.className = "character-card-art";
    const portraitBlob = portraits[idx];
    if (portraitBlob) {
      const img = document.createElement("img");
      const url = URL.createObjectURL(portraitBlob);
      characterPortraitUrls.add(url);
      img.src = url;
      img.alt = `${character.name} watercolor portrait`;
      art.append(img);
    } else if (character.portraitUrl) {
      const img = document.createElement("img");
      img.src = character.portraitUrl;
      img.alt = `${character.name} watercolor portrait`;
      art.append(img);
    } else {
      const monogram = document.createElement("div");
      monogram.className = "character-card-monogram";
      monogram.setAttribute("aria-hidden", "true");
      monogram.textContent = (character.name || "?").slice(0, 2).toUpperCase();
      art.append(monogram);
    }

    const body = document.createElement("div");
    body.className = "character-card-body";
    body.innerHTML = `
      <span class="character-card-meta">${escapeHtml(character.role || "Child hero")}</span>
      <h3>${escapeHtml(character.name)}</h3>
      <p>${escapeHtml(character.appearance)}</p>
      ${character.outfit ? `<p class="character-card-detail"><strong>Outfit:</strong> ${escapeHtml(character.outfit)}</p>` : ""}
      ${character.palette ? `<p class="character-card-detail"><strong>Palette:</strong> ${escapeHtml(character.palette)}</p>` : ""}
      ${character.personality ? `<p class="character-card-detail"><strong>Traits:</strong> ${escapeHtml(character.personality)}</p>` : ""}
      ${character.portraitStale ? `<p class="character-card-detail"><strong>Portrait note:</strong> Look updated — edit and repaint portrait to match.</p>` : ""}
      ${character.hasPortrait && !portraitBlob && !character.portraitUrl ? `<p class="character-card-detail"><strong>Portrait:</strong> Saved on the device where it was painted.</p>` : ""}
    `;

    const actions = document.createElement("div");
    actions.className = "character-card-actions";

    const useBtn = document.createElement("button");
    useBtn.type = "button";
    useBtn.className = "primary-button compact";
    useBtn.textContent = "Use in story";
    useBtn.addEventListener("click", async () => {
      if (!state.selectedCharacterIds.has(character.id) && state.selectedCharacterIds.size >= MAX_SELECTED_CAST_CHARACTERS) {
        const oldest = state.selectedCharacterIds.values().next().value;
        if (oldest) state.selectedCharacterIds.delete(oldest);
      }
      state.selectedCharacterIds.add(character.id);
      await renderCreateCastPicker();
      syncCreateMoreOptionsDisclosure();
      showView("create");
      setStatus(
        $("#form-status"),
        `Cast ${character.name} in your next story! Their look and watercolor guide will carry into illustrations and movies.`
      );
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "secondary-button compact";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => loadCharacterIntoForm(character));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "text-button danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", async () => {
      if (!window.confirm(`Delete ${character.name} from your characters?`)) return;
      if (state.account) {
        try {
          const response = await fetch(`/api/characters?id=${encodeURIComponent(character.id)}`, {
            method: "DELETE",
          });
          if (!response.ok) {
            throw new Error(await readErrorMessage(response, "Cloud deletion failed."));
          }
        } catch (err) {
          setStatus(
            $("#character-form-status"),
            err?.message || `Could not delete ${character.name} from your parent account. Please try again.`
          );
          return;
        }
      }
      state.characters = state.characters.filter((item) => item.id !== character.id);
      state.selectedCharacterIds.delete(character.id);
      writeLocalUnsyncedCharacters(state.characters);
      await deleteLocalCharacterPortrait(character.id).catch(() => {});
      if ($("#character-id")?.value === character.id) resetCharacterForm();
      await renderCreateCastPicker();
      await renderCharactersGallery();
    });

    actions.append(useBtn, editBtn, deleteBtn);
    body.append(actions);
    card.append(art, body);
    grid.append(card);
  });
}

$("#open-characters-from-create")?.addEventListener("click", () => showView("characters"));

$$("#character-palette-presets .palette-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    if ($("#character-palette")) $("#character-palette").value = chip.dataset.palette || "";
  });
});

$("#clear-character-portrait-btn")?.addEventListener("click", () => {
  state.pendingCharacterPortraitBlob = null;
  state.pendingCharacterStaticPortraitUrl = "";
  state.pendingCharacterPortraitMeta = null;
  state.characterPortraitRemoved = true;
  setCharacterPortraitPreview(null);
});

$("#cancel-character-edit-btn")?.addEventListener("click", () => {
  resetCharacterForm();
  setStatus($("#character-form-status"), "");
});

$("#paint-character-portrait-btn")?.addEventListener("click", async () => {
  if (state.paintingCharacterPortrait) return;
  const statusEl = $("#character-form-status");
  const btn = $("#paint-character-portrait-btn");
  const saveBtn = $("#save-character-btn");
  if (!state.account) {
    setStatus(statusEl, "Sign in with your parent account in My stories to paint a watercolor portrait.");
    return;
  }
  const name = ($("#character-name")?.value || "").trim();
  const appearance = ($("#character-appearance")?.value || "").trim();
  if (!name || !appearance) {
    setStatus(statusEl, "Add a character name and what they look like before painting a portrait.");
    return;
  }
  const requestGen = state.characterFormGeneration;
  state.paintingCharacterPortrait = true;
  if (btn) btn.disabled = true;
  if (saveBtn) saveBtn.disabled = true;
  setStatus(statusEl, `Painting a watercolor portrait of ${name}…`, true);
  try {
    const response = await fetch("/api/character-portrait", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        character: {
          id: $("#character-id")?.value || "preview-character",
          name,
          role: $("#character-role")?.value || "Child hero",
          appearance,
          outfit: ($("#character-outfit")?.value || "").trim(),
          palette: ($("#character-palette")?.value || "").trim(),
          personality: ($("#character-personality")?.value || "").trim(),
        },
      }),
    });
    if (!response.ok) {
      throw new Error(await readErrorMessage(response, "We could not paint that character portrait right now."));
    }
    const blob = await response.blob();
    if (requestGen !== state.characterFormGeneration) return;
    state.pendingCharacterPortraitBlob = blob;
    state.pendingCharacterStaticPortraitUrl = "";
    state.pendingCharacterPortraitMeta = {
      portraitModel: response.headers.get("X-Storybox-Image-Model") || "",
      portraitGeneratedAt: response.headers.get("X-Storybox-Portrait-Generated-At") || new Date().toISOString(),
    };
    state.characterPortraitRemoved = false;
    setCharacterPortraitPreview(blob);
    setStatus(statusEl, `Painted ${name}'s watercolor portrait! Click Save character to keep it.`);
  } catch (err) {
    if (requestGen === state.characterFormGeneration) {
      setStatus(statusEl, err?.message || "Could not paint that character portrait right now.");
    }
  } finally {
    state.paintingCharacterPortrait = false;
    if (btn) btn.disabled = false;
    if (saveBtn) saveBtn.disabled = false;
  }
});

$("#character-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const statusEl = $("#character-form-status");
  if (state.paintingCharacterPortrait) {
    setStatus(statusEl, "Wait a moment for the watercolor portrait to finish painting before saving.");
    return;
  }
  const existingId = ($("#character-id")?.value || "").trim();
  const existing = existingId ? state.characters.find((c) => c.id === existingId) : null;
  const id = existingId || crypto.randomUUID();
  const name = ($("#character-name")?.value || "").trim();
  const appearance = ($("#character-appearance")?.value || "").trim();
  if (!name || !appearance) {
    setStatus(statusEl, "Add a name and appearance description to save your character.");
    return;
  }
  const outfit = ($("#character-outfit")?.value || "").trim().slice(0, 160);
  const palette = ($("#character-palette")?.value || "").trim().slice(0, 120);
  const personality = ($("#character-personality")?.value || "").trim().slice(0, 160);
  const piiFields = [name, appearance, outfit, palette, personality];
  const hasBlockedIdentifier = piiFields.some(
    (field) =>
      field &&
      (/([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/\S+|\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b)/i.test(field) ||
        /\b\d{2,5}\s+(?!(?:the|a|an|crossing|along|across|down|up|on|in|by|near|of|to|from)\b)[a-z]+(?:\s+(?!(?:the|a|an|crossing|along|across|down|up|on|in|by|near|of|to|from)\b)[a-z]+){0,2}\s+(?:street|st\.?|avenue|ave\.?|road|rd\.?|lane|ln\.?|drive|dr\.?|boulevard|blvd\.?|court|ct\.?|way)\b/i.test(
          field
        ) ||
        /\b[A-Z][a-z'.-]{1,24}(?:\s+[A-Z][a-z'.-]{1,24}){0,2}\s+(?:Elementary School|Middle School|High School|Preschool(?!-age)|Pre-School(?!-age)|Daycare|Montessori|Academy|elementary school|middle school|high school|preschool(?!-age)|pre-school(?!-age)|daycare|montessori|academy)\b/.test(
          field
        ))
  );
  if (hasBlockedIdentifier) {
    setStatus(
      statusEl,
      "Use only a first name or nickname and visual details — remove emails, phone numbers, links, home addresses, or school names."
    );
    return;
  }
  const hasExistingPortrait = Boolean(existing && existing.hasPortrait && !state.characterPortraitRemoved);
  const visualChanged = Boolean(
    existing &&
      (existing.appearance !== appearance.slice(0, 240) ||
        (existing.outfit || "") !== outfit ||
        (existing.palette || "") !== palette)
  );
  const portraitStale = Boolean(
    !state.pendingCharacterPortraitBlob &&
      hasExistingPortrait &&
      (visualChanged || existing?.portraitStale)
  );
  const sourceSnapshot = state.pendingCharacterSourceSnapshot;
  const starterCopyLookChanged = Boolean(
    !existing &&
      sourceSnapshot &&
      (sourceSnapshot.appearance !== appearance.slice(0, 240) ||
        sourceSnapshot.outfit !== outfit ||
        sourceSnapshot.palette !== palette)
  );
  const inheritedPortraitUrl = state.characterPortraitRemoved
    ? ""
    : state.pendingCharacterPortraitBlob
      ? ""
      : state.pendingCharacterStaticPortraitUrl || existing?.portraitUrl || "";
  const effectivePortraitStale = Boolean(
    !state.pendingCharacterPortraitBlob &&
      !state.characterPortraitRemoved &&
      (portraitStale || (Boolean(inheritedPortraitUrl) && starterCopyLookChanged))
  );
  const character = {
    id,
    name: name.slice(0, 40),
    role: $("#character-role")?.value || "Child hero",
    appearance: appearance.slice(0, 240),
    outfit,
    palette,
    personality,
    hasPortrait:
      Boolean(state.pendingCharacterPortraitBlob) || hasExistingPortrait || Boolean(inheritedPortraitUrl),
    portraitUrl: inheritedPortraitUrl,
    portraitStale: effectivePortraitStale,
    portraitModel: state.pendingCharacterPortraitMeta?.portraitModel || (hasExistingPortrait ? existing?.portraitModel || "" : ""),
    portraitGeneratedAt:
      state.pendingCharacterPortraitMeta?.portraitGeneratedAt ||
      (hasExistingPortrait ? existing?.portraitGeneratedAt || "" : ""),
    synced: false,
    createdAt: existing?.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  const portraitBlobToSave = state.pendingCharacterPortraitBlob;
  const portraitRemovedToApply = state.characterPortraitRemoved;
  let cloudNote = "";
  if (state.account) {
    try {
      const response = await fetch("/api/characters", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ character }),
      });
      if (response.ok) {
        character.synced = true;
        cloudNote = " and synced to your parent account";
      } else if (response.status >= 400 && response.status < 500) {
        setStatus(statusEl, await readErrorMessage(response, "Please check your character details and try again."));
        return;
      }
    } catch {
      // Unsynced local copy is retained in localStorage
    }
  }
  if (portraitBlobToSave) {
    await saveLocalCharacterPortrait(id, portraitBlobToSave).catch(() => {});
  } else if (portraitRemovedToApply) {
    await deleteLocalCharacterPortrait(id).catch(() => {});
  }
  state.characters = [character, ...state.characters.filter((item) => item.id !== id)];
  writeLocalUnsyncedCharacters(state.characters);
  resetCharacterForm();
  await renderCreateCastPicker();
  await renderCharactersGallery();
  setStatus(statusEl, `Saved ${character.name}${cloudNote}. Click "Use in story" anytime to cast them!`);
});

const storyCircleState = {
  open: false,
  stepIndex: 0,
  selectedCharacterIds: new Set(),
  placeId: "",
  questId: "",
  moodValue: "",
  renderId: 0,
  speaking: false,
};

function stopStoryCircleSpeech() {
  storyCircleState.speaking = false;
  try {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // Ignore speech synthesis cancellation errors
  }
  const speakBtn = $("#story-circle-speak-btn");
  if (speakBtn) {
    speakBtn.textContent = "Read aloud";
    speakBtn.setAttribute("aria-pressed", "false");
  }
}

function speakStoryCircleCurrentStep() {
  const speakBtn = $("#story-circle-speak-btn");
  if (typeof window === "undefined" || !("speechSynthesis" in window) || typeof SpeechSynthesisUtterance !== "function") {
    if (speakBtn) speakBtn.classList.add("hidden");
    return;
  }
  if (storyCircleState.speaking) {
    stopStoryCircleSpeech();
    return;
  }
  stopStoryCircleSpeech();
  const heading = $("#story-circle-heading")?.textContent || "";
  const prompt = $("#story-circle-prompt")?.textContent || "";
  const totalSteps = globalThis.StoryboxStoryCircle?.STORY_CIRCLE_STEPS?.length || 4;
  const choiceDescriptions =
    storyCircleState.stepIndex < totalSteps
      ? $$("#story-circle-choices .story-circle-card").map((card) => {
          const title = card.querySelector("strong")?.textContent || "";
          const caption = card.querySelector(".story-circle-card-caption")?.textContent || "";
          return [title, caption].filter(Boolean).join(". ");
        })
      : $$("#story-circle-summary > div").map((row) => row.textContent.trim());
  const choices = choiceDescriptions.length ? ` Your choices are: ${choiceDescriptions.join(". ")}.` : "";
  const utterance = new SpeechSynthesisUtterance(`${heading} ${prompt}${choices}`.trim());
  utterance.rate = 0.94;
  storyCircleState.speaking = true;
  if (speakBtn) {
    speakBtn.textContent = "Stop reading";
    speakBtn.setAttribute("aria-pressed", "true");
  }
  utterance.onend = () => stopStoryCircleSpeech();
  utterance.onerror = () => stopStoryCircleSpeech();
  try {
    window.speechSynthesis.speak(utterance);
  } catch {
    stopStoryCircleSpeech();
  }
}

function closeStoryCircle({ restoreFocus = true } = {}) {
  storyCircleState.open = false;
  stopStoryCircleSpeech();
  revokeUrlSet(storyCirclePortraitUrls);
  $(".workspace")?.classList.remove("story-circle-active");
  $("#story-form")?.classList.remove("story-circle-active");
  $("#story-circle-panel")?.classList.add("hidden");
  $("#story-circle-launcher")?.classList.remove("hidden");
  if (restoreFocus) {
    const ideasDisclosure = $("#create-ideas-disclosure");
    if (ideasDisclosure && !ideasDisclosure.open) {
      ideasDisclosure.querySelector("summary")?.focus();
    } else {
      $("#open-story-circle-btn")?.focus();
    }
  }
}

function openStoryCircle() {
  const sc = globalThis.StoryboxStoryCircle;
  if (!sc) return;
  const validIds = new Set(getAllCastableCharacters().map((c) => c.id));
  storyCircleState.selectedCharacterIds = new Set(
    [...state.selectedCharacterIds].filter((id) => validIds.has(id)).slice(0, MAX_SELECTED_CAST_CHARACTERS)
  );
  storyCircleState.placeId = "";
  storyCircleState.questId = "";
  storyCircleState.moodValue = "";
  storyCircleState.stepIndex = 0;
  storyCircleState.open = true;
  if ($("#parent-confirm")) $("#parent-confirm").checked = false;
  $(".workspace")?.classList.add("story-circle-active");
  $("#story-form")?.classList.add("story-circle-active");
  $("#story-circle-launcher")?.classList.add("hidden");
  const ideasDisclosure = $("#create-ideas-disclosure");
  if (ideasDisclosure) ideasDisclosure.open = false;
  $("#story-circle-panel")?.classList.remove("hidden");
  const speakBtn = $("#story-circle-speak-btn");
  if (speakBtn) {
    const canSpeak =
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof SpeechSynthesisUtterance === "function";
    speakBtn.classList.toggle("hidden", !canSpeak);
    speakBtn.setAttribute("aria-pressed", "false");
  }
  trackPilotEvent("story_circle_opened");
  renderStoryCircleStep();
  $("#story-circle-panel")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  $("#story-circle-heading")?.focus({ preventScroll: true });
}

async function renderStoryCircleStep() {
  const sc = globalThis.StoryboxStoryCircle;
  const choicesEl = $("#story-circle-choices");
  const reviewEl = $("#story-circle-review");
  if (!sc || !choicesEl || !reviewEl) return;
  const renderId = ++storyCircleState.renderId;
  stopStoryCircleSpeech();
  revokeUrlSet(storyCirclePortraitUrls);
  setStatus($("#story-circle-status"), "");

  const totalSteps = sc.STORY_CIRCLE_STEPS.length;
  const stepIndex = Math.max(0, Math.min(storyCircleState.stepIndex, totalSteps));
  const isReview = stepIndex >= totalSteps;

  const stepLabel = $("#story-circle-step-label");
  const progress = $("#story-circle-progress");
  const heading = $("#story-circle-heading");
  const prompt = $("#story-circle-prompt");
  const backBtn = $("#story-circle-back-btn");
  const nextBtn = $("#story-circle-next-btn");

  if (stepLabel) {
    stepLabel.textContent = isReview
      ? "Story Circle · Parent review"
      : `Story Circle · Question ${stepIndex + 1} of ${totalSteps}`;
  }
  if (progress) {
    progress.setAttribute("aria-valuenow", String(stepIndex));
    [...progress.querySelectorAll("span")].forEach((dot, idx) => {
      dot.classList.toggle("done", idx < stepIndex);
      dot.classList.toggle("current", !isReview && idx === stepIndex);
    });
  }
  if (backBtn) backBtn.disabled = stepIndex === 0;
  if (nextBtn) {
    nextBtn.classList.toggle("hidden", isReview);
    nextBtn.textContent = stepIndex === totalSteps - 1 ? "Review with parent →" : "Next question →";
  }

  if (isReview) {
    if (heading) heading.textContent = "Ready for a parent check";
    if (prompt) prompt.textContent = "Here is what you picked together. Review and confirm in the parent form next.";
    choicesEl.classList.add("hidden");
    reviewEl.classList.remove("hidden");
    const castable = getAllCastableCharacters();
    const selectedChars = castable.filter((c) => storyCircleState.selectedCharacterIds.has(c.id));
    const draft = sc.buildStoryCircleDraft({
      selectedCharacters: selectedChars,
      placeId: storyCircleState.placeId,
      questId: storyCircleState.questId,
      moodValue: storyCircleState.moodValue,
      maxCharacters: MAX_SELECTED_CAST_CHARACTERS,
    });
    const summaryEl = $("#story-circle-summary");
    if (summaryEl) {
      summaryEl.innerHTML = draft.summaryLines
        .map((line) => `<div><dt>${escapeHtml(line.label)}</dt><dd>${escapeHtml(line.value)}</dd></div>`)
        .join("");
    }
    $("#story-circle-apply-btn")?.focus({ preventScroll: true });
    return;
  }

  const step = sc.STORY_CIRCLE_STEPS[stepIndex];
  if (heading) heading.textContent = step.heading;
  if (prompt) prompt.textContent = step.spokenPrompt;
  reviewEl.classList.add("hidden");
  choicesEl.classList.remove("hidden");
  choicesEl.innerHTML = "";

  if (step.id === "characters") {
    const castable = getAllCastableCharacters();
    if (nextBtn) nextBtn.disabled = true;
    choicesEl.innerHTML = '<div class="story-circle-loading" role="status">Bringing your Storybox friends onto the stage…</div>';
    const portraits = await Promise.all(
      castable.map((c) => (c.isStarter ? Promise.resolve(null) : getLocalCharacterPortrait(c.id).catch(() => null)))
    );
    if (renderId !== storyCircleState.renderId || !storyCircleState.open) return;
    choicesEl.innerHTML = "";
    castable.forEach((character, idx) => {
      const selected = storyCircleState.selectedCharacterIds.has(character.id);
      const card = document.createElement("button");
      card.type = "button";
      card.className = `story-circle-card${selected ? " selected" : ""}`;
      card.setAttribute("aria-pressed", selected ? "true" : "false");
      card.dataset.circleCharacter = character.id;
      const portraitBlob = portraits[idx];
      if (portraitBlob) {
        const img = document.createElement("img");
        const url = URL.createObjectURL(portraitBlob);
        storyCirclePortraitUrls.add(url);
        img.src = url;
        img.alt = "";
        img.className = "story-circle-card-portrait";
        card.append(img);
      } else if (character.portraitUrl) {
        const img = document.createElement("img");
        img.src = character.portraitUrl;
        img.alt = "";
        img.className = "story-circle-card-portrait";
        card.append(img);
      } else {
        const fallback = document.createElement("span");
        fallback.className = "story-circle-card-portrait";
        fallback.setAttribute("aria-hidden", "true");
        fallback.textContent = (character.name || "?").slice(0, 1).toUpperCase();
        card.append(fallback);
      }
      const title = document.createElement("strong");
      title.textContent = character.name;
      const caption = document.createElement("span");
      caption.className = "story-circle-card-caption";
      caption.textContent = `${character.isStarter ? "Storybox" : "Custom"} · ${character.role || "Story friend"}`;
      card.append(title, caption);
      if (selected) {
        const check = document.createElement("span");
        check.className = "story-circle-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";
        card.append(check);
      }
      card.addEventListener("click", () => {
        if (storyCircleState.selectedCharacterIds.has(character.id)) {
          storyCircleState.selectedCharacterIds.delete(character.id);
        } else {
          if (storyCircleState.selectedCharacterIds.size >= MAX_SELECTED_CAST_CHARACTERS) {
            setStatus(
              $("#story-circle-status"),
              `Pick up to ${MAX_SELECTED_CAST_CHARACTERS} friends so everyone fits clearly in the pictures.`
            );
            return;
          }
          storyCircleState.selectedCharacterIds.add(character.id);
        }
        renderStoryCircleStep().then(() => {
          choicesEl
            .querySelector(`[data-circle-character="${CSS.escape(character.id)}"]`)
            ?.focus({ preventScroll: true });
        });
      });
      choicesEl.append(card);
    });
    if (nextBtn) nextBtn.disabled = false;
    return;
  }

  if (step.id === "place") {
    sc.STORY_CIRCLE_PLACES.forEach((place) => {
      const selected = storyCircleState.placeId === place.id;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `story-circle-card${selected ? " selected" : ""}`;
      card.setAttribute("aria-pressed", selected ? "true" : "false");
      card.dataset.circlePlace = place.id;
      const art = document.createElement("span");
      art.className = `story-circle-place-art story-circle-place-${place.tone}`;
      art.setAttribute("aria-hidden", "true");
      art.textContent = place.symbol;
      card.append(art);
      if (place.inquiryTag) {
        const tag = document.createElement("span");
        tag.className = "story-circle-inquiry-tag";
        tag.textContent = place.inquiryTag;
        card.append(tag);
      }
      const title = document.createElement("strong");
      title.textContent = place.title;
      const caption = document.createElement("span");
      caption.className = "story-circle-card-caption";
      caption.textContent = place.caption;
      card.append(title, caption);
      if (selected) {
        const check = document.createElement("span");
        check.className = "story-circle-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";
        card.append(check);
      }
      card.addEventListener("click", () => {
        storyCircleState.placeId = place.id;
        renderStoryCircleStep().then(() => {
          choicesEl
            .querySelector(`[data-circle-place="${CSS.escape(place.id)}"]`)
            ?.focus({ preventScroll: true });
        });
      });
      choicesEl.append(card);
    });
    return;
  }

  if (step.id === "quest") {
    sc.STORY_CIRCLE_QUESTS.forEach((quest) => {
      const selected = storyCircleState.questId === quest.id;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `story-circle-card${selected ? " selected" : ""}`;
      card.setAttribute("aria-pressed", selected ? "true" : "false");
      card.dataset.circleQuest = quest.id;
      const badge = document.createElement("span");
      badge.className = "story-circle-card-badge";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = quest.badge;
      card.append(badge);
      if (quest.inquiryTag) {
        const tag = document.createElement("span");
        tag.className = "story-circle-inquiry-tag";
        tag.textContent = quest.inquiryTag;
        card.append(tag);
      }
      const title = document.createElement("strong");
      title.textContent = quest.title;
      const caption = document.createElement("span");
      caption.className = "story-circle-card-caption";
      caption.textContent = quest.caption;
      card.append(title, caption);
      if (selected) {
        const check = document.createElement("span");
        check.className = "story-circle-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";
        card.append(check);
      }
      card.addEventListener("click", () => {
        storyCircleState.questId = quest.id;
        renderStoryCircleStep().then(() => {
          choicesEl
            .querySelector(`[data-circle-quest="${CSS.escape(quest.id)}"]`)
            ?.focus({ preventScroll: true });
        });
      });
      choicesEl.append(card);
    });
    return;
  }

  if (step.id === "mood") {
    sc.STORY_CIRCLE_MOODS.forEach((mood) => {
      const selected = storyCircleState.moodValue === mood.value;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `story-circle-card${selected ? " selected" : ""}`;
      card.setAttribute("aria-pressed", selected ? "true" : "false");
      card.dataset.circleMood = mood.value;
      const badge = document.createElement("span");
      badge.className = "story-circle-card-badge";
      badge.setAttribute("aria-hidden", "true");
      badge.textContent = mood.badge;
      const title = document.createElement("strong");
      title.textContent = mood.title;
      const caption = document.createElement("span");
      caption.className = "story-circle-card-caption";
      caption.textContent = mood.caption;
      card.append(badge, title, caption);
      if (selected) {
        const check = document.createElement("span");
        check.className = "story-circle-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";
        card.append(check);
      }
      card.addEventListener("click", () => {
        storyCircleState.moodValue = mood.value;
        renderStoryCircleStep().then(() => {
          choicesEl
            .querySelector(`[data-circle-mood="${CSS.escape(mood.value)}"]`)
            ?.focus({ preventScroll: true });
        });
      });
      choicesEl.append(card);
    });
  }
}

async function applyStoryCircleToForm() {
  const sc = globalThis.StoryboxStoryCircle;
  if (!sc) return;
  const castable = getAllCastableCharacters();
  const selectedChars = castable.filter((c) => storyCircleState.selectedCharacterIds.has(c.id));
  const draft = sc.buildStoryCircleDraft({
    selectedCharacters: selectedChars,
    placeId: storyCircleState.placeId,
    questId: storyCircleState.questId,
    moodValue: storyCircleState.moodValue,
    maxCharacters: MAX_SELECTED_CAST_CHARACTERS,
  });

  state.selectedCharacterIds = new Set(draft.characterIds);
  clearPendingSequel();
  const mergeParentText = (existing, circleText, maxLength) => {
    const current = String(existing || "").trim();
    if (!current) return circleText;
    if (current.includes(circleText)) return current.slice(0, maxLength);
    const safeCircleText = String(circleText || "").slice(0, maxLength);
    const parentBudget = Math.max(0, maxLength - safeCircleText.length - 2);
    const keptParentText = current.slice(0, parentBudget).trim();
    return keptParentText ? `${keptParentText}; ${safeCircleText}` : safeCircleText;
  };
  $("#interests").value = mergeParentText($("#interests").value, draft.interests, 240);
  $("#lesson").value = mergeParentText($("#lesson").value, draft.lesson, 180);
  const moodRadio = $(`input[name="mood"][value="${draft.mood}"]`);
  if (moodRadio) moodRadio.checked = true;
  if ($("#parent-confirm")) $("#parent-confirm").checked = false;

  await renderCreateCastPicker();
  renderCharacterStage();
  const moreOptions = $("#create-more-options");
  if (moreOptions) moreOptions.open = true;
  trackPilotEvent("story_circle_completed");
  closeStoryCircle({ restoreFocus: false });
  setStatus(
    $("#form-status"),
    "Story Circle choices filled in below. Review the age and details, then confirm you are the parent or guardian before creating."
  );
  $("#age")?.focus();
}

$("#open-story-circle-btn")?.addEventListener("click", () => openStoryCircle());
$("#story-circle-close-btn")?.addEventListener("click", () => closeStoryCircle());
$("#story-circle-speak-btn")?.addEventListener("click", () => speakStoryCircleCurrentStep());
$("#story-circle-back-btn")?.addEventListener("click", () => {
  if (storyCircleState.stepIndex > 0) {
    storyCircleState.stepIndex -= 1;
    renderStoryCircleStep().then(() => $("#story-circle-heading")?.focus());
  }
});
$("#story-circle-next-btn")?.addEventListener("click", () => {
  const sc = globalThis.StoryboxStoryCircle;
  const steps = sc?.STORY_CIRCLE_STEPS || [];
  const totalSteps = steps.length || 4;
  const currentStep = steps[storyCircleState.stepIndex];
  if (currentStep?.id === "place" && !storyCircleState.placeId) {
    setStatus($("#story-circle-status"), "Pick a place first, then tap Next.");
    return;
  }
  if (currentStep?.id === "quest" && !storyCircleState.questId) {
    setStatus($("#story-circle-status"), "Pick an adventure first, then tap Next.");
    return;
  }
  if (currentStep?.id === "mood" && !storyCircleState.moodValue) {
    setStatus($("#story-circle-status"), "Pick how the story should feel first.");
    return;
  }
  if (storyCircleState.stepIndex < totalSteps) {
    storyCircleState.stepIndex += 1;
    renderStoryCircleStep().then(() => {
      if (storyCircleState.stepIndex < totalSteps) $("#story-circle-heading")?.focus();
    });
  }
});
$("#story-circle-apply-btn")?.addEventListener("click", () => applyStoryCircleToForm());

async function initialize() {
  trackFunnelVisit();
  observeCreateFormVisit();
  loadDevicePreferences();
  await loadConfig();
  await loadAccount();
  await loadCharacters();
  resumeAllPendingMovieJobs();
  const draft = getDraft();
  if (draft) {
    $("#restore-draft-button").classList.remove("hidden");
    setStatus($("#form-status"), "An unfinished draft is saved on this device. Confirm that you are the parent or guardian to restore it.");
  } else {
    const latestStory = getVisibleStories()[0];
    if (latestStory && !state.currentStory) {
      renderStory(latestStory);
    }
  }
  const firstStoryGuide = $("#first-story-guide");
  if (firstStoryGuide && getVisibleStories().length > 0) firstStoryGuide.hidden = true;
  if ($('.view[data-view="library"]').classList.contains("active")) {
    await renderLibrary();
  }
  const params = new URLSearchParams(window.location.search);
  initParentInviteControl();
  if (params.has("signed_in")) {
    history.replaceState({}, "", window.location.pathname);
    showView("library");
  } else if (params.has("sign_in_error")) {
    history.replaceState({}, "", window.location.pathname);
    showView("library");
    $("#library-description").textContent =
      "Parent sign-in did not finish. Please try Parent sign in again.";
  } else if (params.has("credits_checkout")) {
    const checkoutState = params.get("credits_checkout");
    const sessionId = params.get("session_id") || "";
    history.replaceState({}, "", window.location.pathname);
    await handleMovieCreditsCheckoutReturn(checkoutState, sessionId);
  } else {
    applyLandingPresetParams(window.location.search);
  }
}

/* Visual Character Lock, Story Series Sequels & Bedtime Audio Playlist */
async function resizeBlobToPortraitDataUrl(blob, maxDim = 384) {
  if (!blob) return "";
  try {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxDim / Math.max(bitmap.width || 1, bitmap.height || 1));
    const width = Math.max(64, Math.round(bitmap.width * scale));
    const height = Math.max(64, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const webpUrl = canvas.toDataURL("image/webp", 0.82);
    if (/^data:image\/(png|jpeg|webp);base64,/.test(webpUrl)) return webpUrl;
    return canvas.toDataURL("image/jpeg", 0.84);
  } catch {
    return "";
  }
}

async function extractDominantWatercolorPalette(blob) {
  if (!blob || typeof createImageBitmap !== "function" || typeof document === "undefined") return "";
  try {
    const bitmap = await createImageBitmap(blob);
    const width = 24;
    const height = 14;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      bitmap.close?.();
      return "";
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const { data } = ctx.getImageData(0, 0, width, height);
    const buckets = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const qr = Math.min(240, Math.round(r / 32) * 32);
      const qg = Math.min(240, Math.round(g / 32) * 32);
      const qb = Math.min(240, Math.round(b / 32) * 32);
      const key = `${qr},${qg},${qb}`;
      const existing = buckets.get(key) || { count: 0, r: 0, g: 0, b: 0 };
      existing.count += 1;
      existing.r += r;
      existing.g += g;
      existing.b += b;
      buckets.set(key, existing);
    }
    const ranked = [...buckets.values()]
      .map((entry) => ({
        count: entry.count,
        r: Math.round(entry.r / entry.count),
        g: Math.round(entry.g / entry.count),
        b: Math.round(entry.b / entry.count),
      }))
      .sort((a, b) => b.count - a.count);
    const chosen = [];
    for (const candidate of ranked) {
      const tooClose = chosen.some(
        (c) => Math.hypot(c.r - candidate.r, c.g - candidate.g, c.b - candidate.b) < 48
      );
      if (tooClose) continue;
      chosen.push(candidate);
      if (chosen.length >= 4) break;
    }
    return chosen
      .map(
        (c) =>
          `#${[c.r, c.g, c.b].map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0")).join("")}`
      )
      .join(", ");
  } catch {
    return "";
  }
}

async function buildStyleAnchorFromBlob(blob, spreadIndex = 0) {
  if (!blob) return null;
  const [imageDataUrl, paletteHint] = await Promise.all([
    resizeBlobToPortraitDataUrl(blob, 512),
    extractDominantWatercolorPalette(blob),
  ]);
  if (!imageDataUrl) return null;
  return {
    spread_index: spreadIndex,
    image_data_url: imageDataUrl,
    ...(paletteHint ? { palette_hint: paletteHint } : {}),
  };
}

async function collectStoryCharacterReferences(story) {
  const allChars = getAllCastableCharacters();
  const ids = Array.isArray(story?.characterIds) && story.characterIds.length
    ? story.characterIds
    : [...state.selectedCharacterIds];
  if (!ids.length) return [];
  const chosen = ids
    .map((id) => allChars.find((c) => c.id === id))
    .filter(Boolean)
    .slice(0, MAX_SELECTED_CAST_CHARACTERS);
  const refs = [];
  for (const character of chosen) {
    try {
      let blob = null;
      if (!character.isStarter) {
        blob = await getLocalCharacterPortrait(character.id).catch(() => null);
      }
      if (!blob && character.portraitUrl && /^\/art\/characters\/[a-z0-9_-]+\.(?:webp|png|jpe?g)$/i.test(character.portraitUrl)) {
        const res = await fetch(character.portraitUrl);
        if (res.ok) blob = await res.blob();
      }
      if (!blob) continue;
      const dataUrl = await resizeBlobToPortraitDataUrl(blob, 384);
      if (dataUrl) {
        refs.push({ name: character.name, image_data_url: dataUrl });
      }
    } catch {
      // Skip unavailable portrait and continue
    }
  }
  return refs;
}

function renderSequelBanner() {
  const banner = $("#sequel-banner");
  if (!banner) return;
  const seq = state.pendingSequel;
  if (!seq) {
    banner.classList.add("hidden");
    return;
  }
  banner.classList.remove("hidden");
  const titleEl = $("#sequel-banner-title");
  const detailEl = $("#sequel-banner-detail");
  if (titleEl) titleEl.textContent = `Writing Part ${seq.partNumber} of "${seq.seriesTitle}"`;
  if (detailEl) {
    detailEl.textContent = `Carrying over your cast, watercolor guide, and what happened in "${seq.priorTitle}". Type the new adventure below!`;
  }
}

function clearPendingSequel() {
  state.pendingSequel = null;
  renderSequelBanner();
}

function summarizeApprovedChapters(story) {
  const chapters = Array.isArray(story?.chapters) ? story.chapters : [];
  if (!chapters.length) return String(story?.summary || "").slice(0, 400);
  const lastText = String(chapters[chapters.length - 1]?.text || "").replace(/\s+/g, " ").trim();
  const lastSentences = lastText.match(/[^.!?]+[.!?]+/g) || [lastText];
  const ending = `Ending: ${lastSentences[lastSentences.length - 1].trim()}`.slice(0, 170);
  const openingBudget = Math.max(80, 395 - ending.length);
  const perChapter = Math.max(40, Math.floor(openingBudget / chapters.length));
  const openings = chapters
    .map((ch) => {
      const text = String(ch?.text || "").replace(/\s+/g, " ").trim();
      const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
      const first = sentences[0].trim();
      const middle = sentences[Math.floor(sentences.length / 2)]?.trim() || "";
      const excerpt = middle && middle !== first ? `${first} ${middle}` : first;
      return excerpt.length > perChapter
        ? `${excerpt.slice(0, Math.max(1, perChapter - 1)).trimEnd()}…`
        : excerpt;
    })
    .join(" | ")
    .slice(0, openingBudget);
  return `${openings} ${ending}`.trim().slice(0, 400);
}

function startStorySequel(story) {
  if (!story) return;
  const nextPart = (Number(story.partNumber) || 1) + 1;
  state.pendingSequel = {
    seriesId: story.seriesId || story.id,
    seriesTitle: story.seriesTitle || story.title || "Family Series",
    partNumber: nextPart,
    parentStoryId: story.id,
    priorTitle: story.title || "",
    priorSummary: summarizeApprovedChapters(story),
    priorVisualBible: story.visual_bible || "",
  };
  const validIds = new Set(getAllCastableCharacters().map((c) => c.id));
  state.selectedCharacterIds = new Set(
    Array.isArray(story.characterIds)
      ? story.characterIds.filter((id) => validIds.has(id)).slice(0, MAX_SELECTED_CAST_CHARACTERS)
      : []
  );
  renderCreateCastPicker();
  renderCharacterStage();
  renderCharactersGallery();
  if (story.nickname && $("#nickname")) $("#nickname").value = story.nickname;
  if ($("#interests") && !$("#interests").value.trim()) {
    $("#interests").value = `A brand-new Part ${nextPart} adventure continuing after "${story.title}"`;
  }
  renderSequelBanner();
  showView("create");
  $("#story-form")?.scrollIntoView({ behavior: "smooth", block: "start" });
  $("#interests")?.focus();
}

$("#clear-sequel-button")?.addEventListener("click", clearPendingSequel);

const playlistState = {
  queueIds: [],
  initialized: false,
  currentIndex: 0,
  playing: false,
  audio: null,
  currentUrl: null,
  sleepMode: "off",
  sleepEndAt: 0,
  sleepIntervalId: null,
  fadingOut: false,
};

function formatPlaylistTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function stopPlaylistSleepTimer() {
  if (playlistState.sleepIntervalId) {
    window.clearInterval(playlistState.sleepIntervalId);
    playlistState.sleepIntervalId = null;
  }
  playlistState.sleepEndAt = 0;
  playlistState.fadingOut = false;
  const badge = $("#playlist-countdown");
  if (badge) {
    badge.classList.add("hidden");
    badge.textContent = "";
  }
}

function startPlaylistSleepTimer(mode) {
  stopPlaylistSleepTimer();
  playlistState.sleepMode = mode || "off";
  if (mode === "off") return;
  const badge = $("#playlist-countdown");
  if (mode === "end_of_story") {
    if (badge) {
      badge.textContent = "Stops after this story";
      badge.classList.remove("hidden");
    }
    return;
  }
  const minutes = Number(mode);
  if (!Number.isFinite(minutes) || minutes <= 0) return;
  playlistState.sleepEndAt = Date.now() + minutes * 60 * 1000;
  const tick = () => {
    const remainingMs = playlistState.sleepEndAt - Date.now();
    if (remainingMs <= 0) {
      if (playlistState.audio) {
        playlistState.audio.pause();
        playlistState.audio.volume = 1;
      }
      playlistState.playing = false;
      stopPlaylistSleepTimer();
      const select = $("#playlist-sleep-timer");
      if (select) select.value = "off";
      playlistState.sleepMode = "off";
      updatePlaylistTransportUi();
      return;
    }
    if (remainingMs <= 8000 && playlistState.audio && !playlistState.audio.paused) {
      playlistState.fadingOut = true;
      playlistState.audio.volume = Math.max(0.02, remainingMs / 8000);
    }
    if (badge) {
      badge.textContent = `Sleep: ${formatPlaylistTime(remainingMs / 1000)}`;
      badge.classList.remove("hidden");
    }
  };
  tick();
  playlistState.sleepIntervalId = window.setInterval(tick, 250);
}

function resetPlaylistAudioSource() {
  if (playlistState.audio) {
    playlistState.audio.pause();
    playlistState.audio.removeAttribute("src");
    playlistState.audio.load();
  }
  if (playlistState.currentUrl) {
    URL.revokeObjectURL(playlistState.currentUrl);
    playlistState.currentUrl = null;
  }
  playlistState.currentStoryId = null;
  playlistState.currentVoiceSource = null;
  playlistState.playing = false;
}

function removeFromPlaylistByIndex(removedIdx) {
  if (removedIdx < 0 || removedIdx >= playlistState.queueIds.length) return;
  playlistState.queueIds.splice(removedIdx, 1);
  if (removedIdx < playlistState.currentIndex) {
    playlistState.currentIndex = Math.max(0, playlistState.currentIndex - 1);
  } else if (removedIdx === playlistState.currentIndex) {
    resetPlaylistAudioSource();
    playlistState.currentIndex = Math.min(playlistState.currentIndex, Math.max(0, playlistState.queueIds.length - 1));
  }
}

function ensurePlaylistAudio() {
  if (playlistState.audio) return playlistState.audio;
  const audio = new Audio();
  audio.preload = "auto";
  audio.addEventListener("timeupdate", () => {
    const seek = $("#playlist-seek");
    const label = $("#playlist-time-label");
    if (seek && Number.isFinite(audio.duration) && audio.duration > 0) {
      seek.value = String(Math.round((audio.currentTime / audio.duration) * 100));
    }
    if (label) {
      label.textContent = `${formatPlaylistTime(audio.currentTime)} / ${formatPlaylistTime(audio.duration)}`;
    }
  });
  audio.addEventListener("ended", () => {
    if (playlistState.sleepMode === "end_of_story") {
      playlistState.playing = false;
      stopPlaylistSleepTimer();
      const select = $("#playlist-sleep-timer");
      if (select) select.value = "off";
      playlistState.sleepMode = "off";
      updatePlaylistTransportUi();
      return;
    }
    if (playlistState.currentIndex + 1 < playlistState.queueIds.length) {
      playPlaylistIndex(playlistState.currentIndex + 1);
    } else {
      playlistState.playing = false;
      updatePlaylistTransportUi();
    }
  });
  playlistState.audio = audio;
  return audio;
}

function updatePlaylistTransportUi() {
  const playBtn = $("#playlist-play-btn");
  if (playBtn) playBtn.textContent = playlistState.playing ? "Pause" : "Play playlist";
  const prevBtn = $("#playlist-prev-btn");
  const nextBtn = $("#playlist-next-btn");
  if (prevBtn) prevBtn.disabled = playlistState.queueIds.length <= 1;
  if (nextBtn) nextBtn.disabled = playlistState.queueIds.length <= 1;
  renderPlaylistQueueList();
}

function renderPlaylistQueueList() {
  const listEl = $("#playlist-queue");
  const titleEl = $("#playlist-now-playing");
  if (!listEl) return;
  const stories = getVisibleStories();
  const currentId = playlistState.queueIds[playlistState.currentIndex];
  const validQueue = playlistState.queueIds
    .map((id) => stories.find((s) => s.id === id && storyHasPlayableAudio(s)))
    .filter(Boolean);
  playlistState.queueIds = validQueue.map((s) => s.id);
  if (currentId) {
    const nextIdx = playlistState.queueIds.indexOf(currentId);
    if (nextIdx !== -1) {
      playlistState.currentIndex = nextIdx;
    } else {
      resetPlaylistAudioSource();
      playlistState.currentIndex = Math.min(playlistState.currentIndex, Math.max(0, validQueue.length - 1));
    }
  } else if (playlistState.currentIndex >= validQueue.length) {
    playlistState.currentIndex = 0;
  }
  const currentStory = validQueue[playlistState.currentIndex];
  if (titleEl) {
    titleEl.textContent = currentStory
      ? `${playlistState.playing ? "Now playing: " : ""}${currentStory.title}`
      : "Bedtime Audio Playlist";
  }
  listEl.innerHTML = validQueue
    .map(
      (story, idx) => `
      <li class="playlist-queue-item${idx === playlistState.currentIndex ? " active" : ""}"${idx === playlistState.currentIndex ? ' aria-current="true"' : ""}>
        <button type="button" class="playlist-queue-title" data-playlist-jump="${idx}"${idx === playlistState.currentIndex ? ' aria-label="Currently playing: ' + escapeHtml(story.title) + '"' : ""}>
          ${idx + 1}. ${escapeHtml(story.title)} (${story.estimated_minutes || 5} min)
        </button>
        <button type="button" class="playlist-queue-remove" data-playlist-remove="${story.id}" aria-label="Remove ${escapeHtml(story.title)} from playlist">✕</button>
      </li>`
    )
    .join("");
  listEl.querySelectorAll("[data-playlist-jump]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const idx = Number(btn.dataset.playlistJump);
      await playPlaylistIndex(idx);
      listEl.querySelector(`[data-playlist-jump="${idx}"]`)?.focus({ preventScroll: true });
    });
  });
  listEl.querySelectorAll("[data-playlist-remove]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.playlistRemove;
      const removedIdx = playlistState.queueIds.indexOf(id);
      if (removedIdx === -1) return;
      removeFromPlaylistByIndex(removedIdx);
      updatePlaylistTransportUi();
      updateLibraryPlaylistButtons();
      const remainingButtons = listEl.querySelectorAll("[data-playlist-remove]");
      const targetBtn =
        remainingButtons[Math.min(removedIdx, remainingButtons.length - 1)] || $("#playlist-play-btn");
      targetBtn?.focus({ preventScroll: true });
    });
  });
}

function updateLibraryPlaylistButtons() {
  $$("[data-toggle-playlist]").forEach((btn) => {
    const inQueue = playlistState.queueIds.includes(btn.dataset.togglePlaylist);
    btn.textContent = inQueue ? "In playlist" : "+ Bedtime playlist";
  });
}

function toggleStoryInPlaylist(storyId, stories) {
  const idx = playlistState.queueIds.indexOf(storyId);
  if (idx !== -1) {
    removeFromPlaylistByIndex(idx);
  } else {
    playlistState.queueIds.push(storyId);
  }
  playlistState.initialized = true;
  syncBedtimePlaylistPanel(stories || getVisibleStories());
  updateLibraryPlaylistButtons();
}

function syncBedtimePlaylistPanel(stories) {
  const panel = $("#bedtime-playlist-panel");
  if (!panel) return;
  const audioStories = (stories || []).filter((s) => storyHasPlayableAudio(s));
  if (!audioStories.length) {
    panel.classList.add("hidden");
    return;
  }
  panel.classList.remove("hidden");
  if (!playlistState.initialized) {
    playlistState.queueIds = audioStories.map((s) => s.id);
    playlistState.initialized = true;
  } else {
    const available = new Set(audioStories.map((s) => s.id));
    const currentId = playlistState.queueIds[playlistState.currentIndex];
    playlistState.queueIds = playlistState.queueIds.filter((id) => available.has(id));
    if (currentId) {
      const nextIdx = playlistState.queueIds.indexOf(currentId);
      if (nextIdx !== -1) {
        playlistState.currentIndex = nextIdx;
      } else {
        resetPlaylistAudioSource();
        playlistState.currentIndex = Math.min(
          playlistState.currentIndex,
          Math.max(0, playlistState.queueIds.length - 1)
        );
      }
    }
  }
  updatePlaylistTransportUi();
  updateLibraryPlaylistButtons();
}

async function playPlaylistIndex(index) {
  if (!playlistState.queueIds.length) {
    const metaEl = $("#playlist-meta");
    if (metaEl) metaEl.textContent = "Your bedtime playlist is empty. Click '+ Bedtime playlist' on any audio story below to queue it.";
    playlistState.playing = false;
    updatePlaylistTransportUi();
    return;
  }
  const clamped = ((index % playlistState.queueIds.length) + playlistState.queueIds.length) % playlistState.queueIds.length;
  playlistState.currentIndex = clamped;
  const storyId = playlistState.queueIds[clamped];
  const familyApi = getFamilyVoiceApi();
  const preferredVoice = familyApi ? familyApi.getStoryVoicePreference(storyId) : "";
  const [aiBlob, familyRecord] = await Promise.all([
    getStoryAudio(storyId).catch(() => null),
    familyApi ? familyApi.getFamilyVoice(storyId).catch(() => null) : Promise.resolve(null),
  ]);
  const voiceChoice = familyApi
    ? familyApi.resolveVoiceSource({
        preferred: preferredVoice,
        hasAiAudio: Boolean(aiBlob),
        hasFamilyAudio: Boolean(familyRecord?.blob),
      })
    : { active: aiBlob ? "ai" : null };
  const blob =
    voiceChoice.active === "family"
      ? familyRecord?.blob || null
      : voiceChoice.active === "ai"
        ? aiBlob
        : null;
  if (!blob) {
    const metaEl = $("#playlist-meta");
    if (playlistState.queueIds.length > 1) {
      playlistState.queueIds = playlistState.queueIds.filter((id) => id !== storyId);
      if (metaEl) metaEl.textContent = "Skipped a story whose audio is saved on another device.";
      return playPlaylistIndex(clamped);
    }
    if (metaEl) metaEl.textContent = "This story's audio is saved on another device or missing locally. Open it and narrate again to play here.";
    playlistState.playing = false;
    updatePlaylistTransportUi();
    return;
  }
  const audio = ensurePlaylistAudio();
  if (playlistState.currentUrl) {
    URL.revokeObjectURL(playlistState.currentUrl);
    playlistState.currentUrl = null;
  }
  const url = URL.createObjectURL(blob);
  playlistState.currentUrl = url;
  playlistState.currentStoryId = storyId;
  playlistState.currentVoiceSource = voiceChoice.active;
  audio.src = url;
  audio.volume = 1;
  try {
    await audio.play();
    playlistState.playing = true;
    const metaEl = $("#playlist-meta");
    if (metaEl) metaEl.textContent = "Queue saved narrated stories for bedtime or car rides.";
    if (playlistState.sleepMode !== "off" && !playlistState.sleepEndAt) {
      startPlaylistSleepTimer(playlistState.sleepMode);
    }
  } catch {
    playlistState.playing = false;
    const metaEl = $("#playlist-meta");
    if (metaEl) metaEl.textContent = "Audio playback was blocked or unavailable — tap Play playlist again.";
  }
  updatePlaylistTransportUi();
}

$("#playlist-play-btn")?.addEventListener("click", async () => {
  const audio = ensurePlaylistAudio();
  if (playlistState.playing) {
    audio.pause();
    playlistState.playing = false;
    updatePlaylistTransportUi();
    return;
  }
  const currentId = playlistState.queueIds[playlistState.currentIndex];
  const familyApi = getFamilyVoiceApi();
  const preferredVoice = familyApi && currentId ? familyApi.getStoryVoicePreference(currentId) : "";
  const voiceMatchesLoaded =
    playlistState.currentStoryId === currentId &&
    (!preferredVoice || preferredVoice === playlistState.currentVoiceSource);
  if (playlistState.currentUrl && audio.src && voiceMatchesLoaded) {
    audio.volume = 1;
    try {
      await audio.play();
      playlistState.playing = true;
      updatePlaylistTransportUi();
      return;
    } catch {
      // Reload track below
    }
  }
  await playPlaylistIndex(playlistState.currentIndex);
});

$("#playlist-prev-btn")?.addEventListener("click", () => playPlaylistIndex(playlistState.currentIndex - 1));
$("#playlist-next-btn")?.addEventListener("click", () => playPlaylistIndex(playlistState.currentIndex + 1));
$("#playlist-seek")?.addEventListener("input", (event) => {
  const audio = playlistState.audio;
  if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
  audio.currentTime = (Number(event.target.value) / 100) * audio.duration;
});
$("#playlist-sleep-timer")?.addEventListener("change", (event) => {
  startPlaylistSleepTimer(event.target.value);
});

if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
  navigator.serviceWorker.getRegistrations().then((regs) => regs.forEach((r) => r.unregister())).catch(() => {});
}
if (typeof caches !== "undefined" && typeof caches.keys === "function") {
  caches.keys().then((keys) => keys.filter((k) => k.startsWith("storybox-shell-")).forEach((k) => caches.delete(k))).catch(() => {});
}

function setupFamilyVoiceControls() {
  const api = getFamilyVoiceApi();
  if (!api) return;

  $("#preview-voice-ai")?.addEventListener("click", () => {
    if (!state.currentStory || !previewAudioState.aiBlob) return;
    api.setStoryVoicePreference(state.currentStory.id, api.VOICE_SOURCES.AI);
    syncPreviewVoicePlayback(state.currentStory);
  });

  $("#preview-voice-family")?.addEventListener("click", () => {
    if (!state.currentStory || !previewAudioState.familyRecord?.blob) return;
    api.setStoryVoicePreference(state.currentStory.id, api.VOICE_SOURCES.FAMILY);
    syncPreviewVoicePlayback(state.currentStory);
  });

  const startRecordingFlow = async () => {
    const story = state.currentStory;
    if (!story?.approved) {
      setStatus($("#family-voice-status"), "Approve this story first before recording your voice.");
      return;
    }
    if (!api.isRecordingSupported()) {
      renderFamilyVoicePanel(story);
      return;
    }
    clearFamilyVoiceDraft();
    setStatus($("#family-voice-status"), "");
    if (!familyRecorderUi.controller) {
      familyRecorderUi.controller = api.createRecorderController({
        onStateChange: () => renderFamilyVoicePanel(state.currentStory),
        onTick: (seconds) => {
          const timerEl = $("#family-voice-timer");
          if (timerEl) timerEl.textContent = api.formatRecordingTimer(seconds);
        },
        onComplete: ({ blob, durationSeconds, mimeType }) => {
          const current = state.currentStory;
          if (!current?.id) return;
          clearFamilyVoiceDraft();
          familyRecorderUi.draftBlob = blob;
          familyRecorderUi.draftDuration = durationSeconds;
          familyRecorderUi.draftMimeType = mimeType;
          familyRecorderUi.draftStoryId = current.id;
          familyRecorderUi.draftUrl = URL.createObjectURL(blob);
          const draftPlayer = $("#family-voice-draft-player");
          if (draftPlayer) {
            draftPlayer.src = familyRecorderUi.draftUrl;
            draftPlayer.load();
          }
          const noteEl = $("#family-voice-draft-note");
          if (noteEl) {
            noteEl.textContent = `Take ready (${api.formatRecordingTimer(durationSeconds)}). Listen back, then save privately on this device.`;
          }
          renderFamilyVoicePanel(current);
        },
        onError: (_error, message) => {
          setStatus($("#family-voice-status"), message);
          renderFamilyVoicePanel(state.currentStory);
        },
      });
    }
    await familyRecorderUi.controller.start();
  };

  $("#family-voice-record-btn")?.addEventListener("click", startRecordingFlow);
  $("#family-voice-rerecord-btn")?.addEventListener("click", startRecordingFlow);
  $("#family-voice-replace-btn")?.addEventListener("click", startRecordingFlow);

  $("#family-voice-pause-btn")?.addEventListener("click", () => {
    const controller = familyRecorderUi.controller;
    if (!controller) return;
    const recState = controller.getState();
    if (recState.status === "recording") controller.pause();
    else if (recState.status === "paused") controller.resume();
  });

  $("#family-voice-stop-btn")?.addEventListener("click", () => {
    familyRecorderUi.controller?.stop();
  });

  $("#family-voice-cancel-btn")?.addEventListener("click", () => {
    cancelFamilyVoiceRecording();
    setStatus($("#family-voice-status"), "Recording cancelled.");
    renderFamilyVoicePanel(state.currentStory);
  });

  $("#family-voice-discard-btn")?.addEventListener("click", () => {
    clearFamilyVoiceDraft();
    setStatus($("#family-voice-status"), "Take discarded.");
    renderFamilyVoicePanel(state.currentStory);
  });

  $("#family-voice-save-btn")?.addEventListener("click", async () => {
    const story = state.currentStory;
    if (!story?.id || !familyRecorderUi.draftBlob || familyRecorderUi.draftStoryId !== story.id) return;
    const saveBtn = $("#family-voice-save-btn");
    if (saveBtn) saveBtn.disabled = true;
    try {
      const readerLabel = api.sanitizeReaderLabel($("#family-voice-reader")?.value || "");
      const saved = await api.saveFamilyVoice(story.id, {
        blob: familyRecorderUi.draftBlob,
        durationSeconds: familyRecorderUi.draftDuration,
        mimeType: familyRecorderUi.draftMimeType,
        readerLabel,
      });
      previewAudioState.familyRecord = saved;
      api.setStoryVoicePreference(story.id, api.VOICE_SOURCES.FAMILY);
      clearFamilyVoiceDraft();
      syncPreviewVoicePlayback(story);
      renderFamilyVoicePanel(story);
      setStatus(
        $("#family-voice-status"),
        "Saved privately on this device. Switch between AI narrator and Family voice anytime."
      );
    } catch {
      setStatus($("#family-voice-status"), "Could not save your recording on this device. Please try again.");
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });

  $("#family-voice-delete-btn")?.addEventListener("click", async () => {
    const story = state.currentStory;
    if (!story?.id) return;
    const deleteBtn = $("#family-voice-delete-btn");
    if (deleteBtn) deleteBtn.disabled = true;
    try {
      await api.deleteFamilyVoice(story.id);
      api.setStoryVoicePreference(story.id, "");
      previewAudioState.familyRecord = null;
      syncPreviewVoicePlayback(story);
      renderFamilyVoicePanel(story);
      setStatus($("#family-voice-status"), "Family voice recording deleted from this device.");
    } catch {
      setStatus($("#family-voice-status"), "Could not delete the family voice recording. Please try again.");
    } finally {
      if (deleteBtn) deleteBtn.disabled = false;
    }
  });

  renderFamilyVoicePanel(state.currentStory);
}

setupFamilyVoiceControls();
initialize();
