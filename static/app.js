const state = {
  currentStory: null,
  config: { voices: [], audioEnabled: false },
  generating: false,
  approvingStory: null,
  narratingStory: null,
  audioUrl: null,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const editedStoryMessage = "Edits made. Approve again to save and create audio.";
const AUDIO_DB_NAME = "storybox-audio";
const AUDIO_STORE_NAME = "stories";
const libraryAudioUrls = new Set();
let libraryRenderId = 0;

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

const saveStoryAudio = (storyId, blob) =>
  useAudioStore("readwrite", (store) => store.put(blob, storyId));
const getStoryAudio = (storyId) =>
  useAudioStore("readonly", (store) => store.get(storyId));
const deleteStoryAudio = (storyId) =>
  useAudioStore("readwrite", (store) => store.delete(storyId));

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function showView(name) {
  $$(".view").forEach((view) => view.classList.toggle("active", view.dataset.view === name));
  $$("[data-view-link]").forEach((link) => link.classList.toggle("active", link.dataset.viewLink === name));
  if (name === "library") renderLibrary();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$$("[data-view-link]").forEach((link) => link.addEventListener("click", () => showView(link.dataset.viewLink)));
$$("[data-go-create]").forEach((button) => button.addEventListener("click", () => showView("create")));

function setStatus(element, message, loading = false) {
  element.textContent = message;
  element.classList.toggle("loading", loading);
}

function getStories() {
  try {
    return JSON.parse(localStorage.getItem("storybox-stories") || "[]");
  } catch {
    return [];
  }
}

function saveStory(story) {
  const stories = getStories().filter((item) => item.id !== story.id);
  stories.unshift(story);
  const retainedStories = stories.slice(0, 20);
  localStorage.setItem("storybox-stories", JSON.stringify(retainedStories));
  stories.slice(20).forEach((evictedStory) => {
    deleteStoryAudio(evictedStory.id).catch(() => {});
  });
}

function hasSameStoryContent(left, right) {
  return Boolean(left && right)
    && left.id === right.id
    && left.title === right.title
    && JSON.stringify(left.chapters) === JSON.stringify(right.chapters);
}

function isSameApprovedStory(left, right) {
  return hasSameStoryContent(left, right)
    && left.approved === true
    && left.approvalToken === right.approvalToken;
}

function renderApproval(message, loading = false) {
  const story = state.currentStory;
  const approved = story?.approved;
  $("#story-state").textContent = approved ? "Approved by parent" : "Draft · Ready for parent review";
  const approveButton = $("#approve-button");
  approveButton.classList.toggle("primary-button", !approved);
  approveButton.classList.toggle("secondary-button", Boolean(approved));
  approveButton.disabled = !story || state.generating || approved || state.approvingStory === story;
  const audioUnavailable = Boolean(state.config && state.config.audioEnabled === false);
  $("#narrate-button").disabled = !approved || audioUnavailable || state.generating || Boolean(state.approvingStory) || state.narratingStory?.id === story?.id;
  if (approved && audioUnavailable && !state.audioUrl) {
    setStatus($("#audio-status"), "Audio narration is not enabled on this preview yet.");
  }
  if (message !== undefined) setStatus($("#approval-status"), message, loading);
}

function clearAudio() {
  $("#audio-result").classList.add("hidden");
  const player = $("#audio-player");
  if (state.audioUrl) {
    player.removeAttribute("src");
    player.load();
    URL.revokeObjectURL(state.audioUrl);
    state.audioUrl = null;
  }
  $("#download-audio-button").removeAttribute("href");
  $("#download-audio-button").setAttribute("download", "");
  setStatus($("#audio-status"), "");
}

function showAudio(blob, story, message = "Ready to listen. Play it here or download the WAV.") {
  clearAudio();
  state.audioUrl = URL.createObjectURL(blob);
  $("#audio-player").src = state.audioUrl;
  const download = $("#download-audio-button");
  download.href = state.audioUrl;
  const filename = story.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "story";
  download.download = `${filename}.wav`;
  $("#audio-result").classList.remove("hidden");
  setStatus($("#audio-status"), message);
}

function invalidateApproval(message) {
  state.currentStory = { ...state.currentStory, approved: false, approvalToken: null, hasAudio: false };
  clearAudio();
  renderApproval(message);
}

function renderStory(story) {
  const approved = story.approved === true && typeof story.approvalToken === "string" && !!story.approvalToken;
  state.currentStory = { ...story, approved, approvalToken: approved ? story.approvalToken : null };
  clearAudio();
  renderApproval(approved ? "Saved in My stories on this device." : "Review and approve this draft to save it and create audio.");
  $("#empty-preview").classList.add("hidden");
  $("#story-preview").classList.remove("hidden");
  $("#story-title").value = story.title;
  $("#story-summary").textContent = story.summary;
  $("#parent-note").textContent = story.parent_note || "Review the full story before creating audio.";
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
    });
    text.addEventListener("input", () => {
      state.currentStory.chapters[index].text = text.value;
      invalidateApproval(editedStoryMessage);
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
}

$("#story-title").addEventListener("input", (event) => {
  state.currentStory.title = event.target.value;
  invalidateApproval(editedStoryMessage);
});

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    if (!response.ok) throw new Error("Configuration unavailable.");
    state.config = await response.json();
    $("#voice-select").innerHTML = state.config.voices.map((voice) =>
      `<option value="${escapeHtml(voice.id)}">${escapeHtml(voice.id)} · ${escapeHtml(voice.description)}</option>`
    ).join("");
  } catch {
    state.config = { voices: [{ id: "Kore", description: "Warm and reassuring" }], audioEnabled: false };
    $("#voice-select").innerHTML = '<option value="Kore">Kore · Warm and reassuring</option>';
  } finally {
    renderApproval();
  }
}

$("#story-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = $("#generate-button");
  const status = $("#form-status");
  const payload = {
    nickname: form.get("nickname"),
    age: form.get("age"),
    interests: form.get("interests"),
    characters: form.get("characters"),
    lesson: form.get("lesson"),
    mood: form.get("mood"),
    minutes: Number(form.get("minutes")),
    parent_confirmed: $("#parent-confirm").checked,
  };

  button.disabled = true;
  state.generating = true;
  if (state.currentStory) invalidateApproval("Approve the draft before saving or creating audio.");
  setStatus(status, "Writing an original story. This usually takes under a minute…", true);

  try {
    const response = await fetch("/api/generate-story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "We could not create that story.");
    const story = {
      ...result,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      nickname: payload.nickname || "",
      approved: false,
      approvalToken: null,
    };
    renderStory(story);
    setStatus(status, "Draft ready. Review every chapter, then approve the story.");
    if (window.innerWidth < 900) $("#preview-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    setStatus(status, error.message);
  } finally {
    state.generating = false;
    button.disabled = false;
    renderApproval();
  }
});

$("#approve-button").addEventListener("click", async () => {
  const story = state.currentStory;
  if (!story || story.approved || state.generating || state.approvingStory === story) return;
  state.approvingStory = story;
  renderApproval("Approving story…", true);
  try {
    const response = await fetch("/api/approve-story", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: story.title, chapters: story.chapters, parent_confirmed: true }),
    });
    const result = await response.json();
    if (state.currentStory !== story) return;
    if (!response.ok || !result.approval_token) throw new Error(result.error || "We could not approve the story.");
    const savedStory = getStories().find((item) => item.id === story.id);
    const contentChanged = Boolean(savedStory) && !hasSameStoryContent(story, savedStory);
    const approvedStory = {
      ...story,
      approved: true,
      approvalToken: result.approval_token,
      hasAudio: hasSameStoryContent(story, savedStory) && savedStory.hasAudio === true,
    };
    saveStory(approvedStory);
    state.currentStory = approvedStory;
    renderApproval("Approved and saved in My stories on this device.");
    if (contentChanged) await deleteStoryAudio(story.id).catch(() => {});
  } catch (error) {
    if (state.currentStory === story) renderApproval(error.message);
  } finally {
    if (state.approvingStory === story) state.approvingStory = null;
    renderApproval();
  }
});

$("#narrate-button").addEventListener("click", async () => {
  const activeStory = state.currentStory;
  if (!activeStory?.approved || state.generating || state.narratingStory?.id === activeStory.id) return;
  const story = structuredClone(activeStory);
  const status = $("#audio-status");
  state.narratingStory = story;
  clearAudio();
  renderApproval();
  setStatus(status, "Narrating the approved story. Longer stories can take a few minutes…", true);

  try {
    const response = await fetch("/api/narrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: story.title,
        chapters: story.chapters,
        approval_token: story.approvalToken,
        voice: $("#voice-select").value,
      }),
    });
    if (!response.ok) {
      const result = await response.json();
      if (!isSameApprovedStory(state.currentStory, story)) return;
      if (response.status === 403) {
        invalidateApproval(result.error || "Please approve the story again.");
        return;
      }
      throw new Error(result.error || "We could not create the audio.");
    }
    const blob = await response.blob();
    if (!isSameApprovedStory(state.currentStory, story)) return;
    showAudio(blob, state.currentStory);
    try {
      await saveStoryAudio(story.id, blob);
    } catch {
      if (isSameApprovedStory(state.currentStory, story)) {
        setStatus(status, "Ready to listen and download, but this browser could not save the audio in My stories.");
      }
      return;
    }
    if (!isSameApprovedStory(state.currentStory, story)) {
      const savedStory = getStories().find((item) => item.id === story.id);
      if (isSameApprovedStory(savedStory, story)) {
        saveStory({ ...savedStory, hasAudio: true });
      } else {
        await deleteStoryAudio(story.id).catch(() => {});
      }
      return;
    }
    const storyWithAudio = { ...state.currentStory, hasAudio: true };
    state.currentStory = storyWithAudio;
    saveStory(storyWithAudio);
    showAudio(blob, storyWithAudio, "Ready to listen. Play it here or from My stories, or download the WAV.");
  } catch (error) {
    if (state.currentStory?.id === story.id) setStatus(status, error.message);
  } finally {
    if (state.narratingStory?.id === story.id) state.narratingStory = null;
    renderApproval();
  }
});

function clearLibraryAudioUrls() {
  libraryAudioUrls.forEach((url) => URL.revokeObjectURL(url));
  libraryAudioUrls.clear();
}

async function renderLibrary() {
  clearLibraryAudioUrls();
  const renderId = ++libraryRenderId;
  const stories = getStories();
  $("#empty-library").classList.toggle("hidden", stories.length > 0);
  $("#library-grid").innerHTML = stories.map((story, index) => `
    <article class="library-card">
      <small>${story.estimated_minutes || 5} minute story</small>
      <h2>${escapeHtml(story.title)}</h2>
      <p>${escapeHtml(story.summary)}</p>
      ${story.hasAudio ? `<div class="library-audio" id="library-audio-${index}"><span>Loading saved audio…</span></div>` : ""}
      <div class="library-actions">
        <button class="text-button" data-open-story="${story.id}">Open story</button>
        <button class="text-button danger" data-delete-story="${story.id}">Delete</button>
      </div>
    </article>
  `).join("");

  $$("[data-open-story]").forEach((button) => button.addEventListener("click", () => {
    const story = getStories().find((item) => item.id === button.dataset.openStory);
    if (story) {
      renderStory(story);
      showView("create");
      $("#preview-panel").scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }));

  $$("[data-delete-story]").forEach((button) => button.addEventListener("click", () => {
    const remaining = getStories().filter((item) => item.id !== button.dataset.deleteStory);
    localStorage.setItem("storybox-stories", JSON.stringify(remaining));
    if (state.currentStory?.id === button.dataset.deleteStory) {
      state.currentStory = null;
      state.narratingStory = null;
      clearAudio();
      $("#story-preview").classList.add("hidden");
      $("#empty-preview").classList.remove("hidden");
    }
    deleteStoryAudio(button.dataset.deleteStory).catch(() => {});
    renderLibrary();
  }));

  await Promise.all(stories.map(async (story, index) => {
    if (!story.hasAudio) return;
    const container = $(`#library-audio-${index}`);
    try {
      const blob = await getStoryAudio(story.id);
      if (renderId !== libraryRenderId || !container) return;
      if (!blob) {
        container.textContent = "This audio is no longer saved on this device. Open the story to create it again.";
        const updatedStories = getStories().map((item) =>
          item.id === story.id ? { ...item, hasAudio: false } : item
        );
        localStorage.setItem("storybox-stories", JSON.stringify(updatedStories));
        return;
      }
      const url = URL.createObjectURL(blob);
      libraryAudioUrls.add(url);
      const filename = story.title.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "story";
      container.innerHTML = `
        <audio controls preload="metadata" src="${url}" aria-label="Play ${escapeHtml(story.title)}"></audio>
        <a class="secondary-button compact button-link" href="${url}" download="${escapeHtml(filename)}.wav">Download WAV</a>
      `;
    } catch {
      if (container) container.textContent = "Saved audio could not be opened on this device.";
    }
  }));
}

loadConfig();
