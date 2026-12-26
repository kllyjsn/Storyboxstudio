const state = {
  currentStory: null,
  config: { voices: [] },
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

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
  localStorage.setItem("storybox-stories", JSON.stringify(stories.slice(0, 20)));
}

function renderStory(story) {
  state.currentStory = story;
  $("#empty-preview").classList.add("hidden");
  $("#story-preview").classList.remove("hidden");
  $("#story-title").textContent = story.title;
  $("#story-summary").textContent = story.summary;
  $("#parent-note").textContent = story.parent_note || "Review the full story before creating audio.";
  $("#chapter-list").innerHTML = story.chapters.map((chapter, index) => `
    <article class="chapter ${index === 0 ? "open" : ""}">
      <button type="button" aria-expanded="${index === 0}">
        <span>${index + 1}. ${escapeHtml(chapter.title)}</span>
        <span class="toggle" aria-hidden="true">${index === 0 ? "−" : "+"}</span>
      </button>
      <p>${escapeHtml(chapter.text)}</p>
    </article>
  `).join("");

  $$(".chapter button").forEach((button) => {
    button.addEventListener("click", () => {
      const chapter = button.closest(".chapter");
      const open = chapter.classList.toggle("open");
      button.setAttribute("aria-expanded", String(open));
      button.querySelector(".toggle").textContent = open ? "−" : "+";
    });
  });
}

async function loadConfig() {
  try {
    const response = await fetch("/api/config");
    state.config = await response.json();
    $("#voice-select").innerHTML = state.config.voices.map((voice) =>
      `<option value="${escapeHtml(voice.id)}">${escapeHtml(voice.id)} · ${escapeHtml(voice.description)}</option>`
    ).join("");
  } catch {
    $("#voice-select").innerHTML = '<option value="Kore">Kore · Warm and reassuring</option>';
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
  };

  button.disabled = true;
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
    };
    renderStory(story);
    saveStory(story);
    setStatus(status, "Story ready. Review every chapter before creating audio.");
    if (window.innerWidth < 900) $("#preview-panel").scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    setStatus(status, error.message);
  } finally {
    button.disabled = false;
  }
});

$("#narrate-button").addEventListener("click", async () => {
  if (!state.currentStory) return;
  const button = $("#narrate-button");
  const status = $("#audio-status");
  button.disabled = true;
  setStatus(status, "Narrating the reviewed story. Longer stories can take a few minutes…", true);

  try {
    const response = await fetch("/api/narrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: state.currentStory.title,
        chapters: state.currentStory.chapters,
        voice: $("#voice-select").value,
      }),
    });
    if (!response.ok) {
      const result = await response.json();
      throw new Error(result.error || "We could not create the audio.");
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${state.currentStory.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}.wav`;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(status, "Audio downloaded. Add it through the official app for your player.");
  } catch (error) {
    setStatus(status, error.message);
  } finally {
    button.disabled = false;
  }
});

function renderLibrary() {
  const stories = getStories();
  $("#empty-library").classList.toggle("hidden", stories.length > 0);
  $("#library-grid").innerHTML = stories.map((story) => `
    <article class="library-card">
      <small>${story.estimated_minutes || 5} minute story</small>
      <h2>${escapeHtml(story.title)}</h2>
      <p>${escapeHtml(story.summary)}</p>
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
    renderLibrary();
  }));
}

loadConfig();
