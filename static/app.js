const state = {
  currentStory: null,
  config: { voices: [], audioEnabled: false, accountEnabled: false },
  configError: false,
  account: null,
  preferences: null,
  cloudOwner: null,
  cloudStories: new Map(),
  generating: false,
  approvingStory: null,
  narratingStory: null,
  audioUrl: null,
  cloudStoryIds: new Set(),
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const editedStoryMessage = "Edits made. Approve again to save and create audio.";
const AUDIO_DB_NAME = "storybox-audio";
const AUDIO_STORE_NAME = "stories";
const libraryAudioUrls = new Set();
let libraryRenderId = 0;
const DEVICE_PREFERENCES_KEY = "storybox-device-preferences";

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

async function savePreferences(preferences) {
  state.preferences = preferences;
  $("#saved-preferences-panel").hidden = false;
  if (!state.account) {
    localStorage.setItem(DEVICE_PREFERENCES_KEY, JSON.stringify(preferences));
    return;
  }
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
  state.preferences = null;
  $("#saved-preferences-panel").hidden = true;
  clearPreferenceFields();
  const response = await fetch("/api/preferences");
  if (!response.ok) return;
  const result = await response.json();
  if (result.preferences) applyPreferences(result.preferences);
}

function getStories() {
  try {
    return JSON.parse(localStorage.getItem("storybox-stories") || "[]");
  } catch {
    return [];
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
  if (total < 1 || total > 10) throw new Error("This audio file is too large to sync.");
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
  renderApproval(approved
    ? state.account
      ? "Saved in your private family library."
      : "Saved in My stories on this device."
    : "Review and approve this draft to save it and create audio.");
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
    state.configError = false;
    $("#voice-select").innerHTML = state.config.voices.map((voice) =>
      `<option value="${escapeHtml(voice.id)}">${escapeHtml(voice.id)} · ${escapeHtml(voice.description)}</option>`
    ).join("");
  } catch {
    state.configError = true;
    state.config = {
      voices: [{ id: "Kore", description: "Warm and reassuring" }],
      audioEnabled: false,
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
  await Promise.all(
    cloudOnlyStories
      .filter((story) => !story._deviceCopy?.hasAudio || !hasSameStoryContent(story, story._deviceCopy))
      .map((story) => deleteLocalStoryAudio(story.id).catch(() => {}))
  );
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
      if (localStory?.hasAudio && !sameContent) staleAudioIds.push(cloudStory.id);
      stories.set(cloudStory.id, {
        ...cloudStory,
        _cloudOnly: true,
        _cloudOwner: cloudOwner,
        _deviceCopy: localStory?._cloudOnly ? localStory._deviceCopy : localStory,
        approvalToken: cloudStory.approvalToken || (sameContent ? localStory.approvalToken : null),
        hasAudio: cloudStory.hasAudio === true || (sameContent && localStory?.hasAudio === true),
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
      await removeCloudOnlyStories();
    }
  } catch {
    accountError = true;
  }
  renderAccount();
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
  $("#story-form").requestSubmit();
});

$("#export-library").addEventListener("click", () => {
  const stories = getStories().map(({ approvalToken, _cloudOnly, _deviceCopy, ...story }) => story);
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
  if (!state.account || !window.confirm("Delete every cloud story, audio file, and saved family setup? Story copies saved on this device will remain.")) return;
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
    await renderLibrary();
    status.textContent = "Cloud library and saved family setup deleted. Stories saved on this device remain here.";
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
    try {
      await savePreferences(preferencePayload(form));
      setStatus(status, "Draft ready. Review every chapter, then approve the story.");
    } catch (error) {
      setStatus(status, `Draft ready, but your family setup was not saved. ${error.message}`);
    }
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
    state.currentStory = saveStory(approvedStory);
    if (state.account) {
      try {
        await saveCloudStory(state.currentStory);
        state.cloudStoryIds.add(story.id);
        renderApproval("Approved and saved in your private family library.");
      } catch {
        renderApproval("Approved and saved on this device, but the family library could not be updated.");
      }
    } else {
      renderApproval("Approved and saved in My stories on this device.");
    }
    if (contentChanged) await deleteStoryAudio(story.id, true).catch(() => {});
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
        story_id: story.id,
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
        const updatedStory = saveStory({ ...savedStory, hasAudio: true });
        await saveCloudStory(updatedStory).catch(() => {});
      } else {
        await deleteStoryAudio(story.id, true).catch(() => {});
      }
      return;
    }
    const storyWithAudio = { ...state.currentStory, hasAudio: true };
    state.currentStory = saveStory(storyWithAudio);
    let message = "Ready to listen. Play it here or from My stories, or download the WAV.";
    if (state.account) {
      try {
        await saveCloudStory(state.currentStory);
        state.cloudStoryIds.add(story.id);
      } catch {
        message = "Ready to listen and saved on this device, but the family library could not be updated.";
      }
    }
    showAudio(blob, storyWithAudio, message);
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
  const stories = getStories().flatMap((story) => {
    const canShowCloudStory =
      story._cloudOnly !== true ||
      (state.account && state.cloudOwner && story._cloudOwner === state.cloudOwner);
    if (canShowCloudStory) return [story];
    return story._deviceCopy ? [story._deviceCopy] : [];
  });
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
    if (state.currentStory?.id === button.dataset.deleteStory) {
      state.currentStory = null;
      state.narratingStory = null;
      clearAudio();
      $("#story-preview").classList.add("hidden");
      $("#empty-preview").classList.remove("hidden");
    }
    deleteLocalStoryAudio(button.dataset.deleteStory).catch(() => {});
    state.cloudStoryIds.delete(button.dataset.deleteStory);
    state.cloudStories.delete(button.dataset.deleteStory);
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

async function initialize() {
  loadDevicePreferences();
  await loadConfig();
  await loadAccount();
  if ($('.view[data-view="library"]').classList.contains("active")) {
    await renderLibrary();
  }
  const params = new URLSearchParams(window.location.search);
  if (params.has("signed_in")) {
    history.replaceState({}, "", window.location.pathname);
    showView("library");
  } else if (params.has("sign_in_error")) {
    history.replaceState({}, "", window.location.pathname);
    showView("library");
    $("#library-description").textContent =
      "Parent sign-in did not finish. Please try Parent sign in again.";
  }
}

initialize();
