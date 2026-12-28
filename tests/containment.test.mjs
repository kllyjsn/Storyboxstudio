import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import configHandler from "../netlify/functions/config.mjs";
import illustrateChapter from "../netlify/functions/illustrate-chapter.mjs";
import characterPortrait from "../netlify/functions/character-portrait.mjs";
import pilotMetrics from "../netlify/functions/pilot-metrics.mjs";
import "../static/book-reader.js";
import {
  ILLUSTRATIONS_ENABLED,
  issueApprovalToken,
  normalizeStoryForNarration,
  storyDigest,
} from "../netlify/lib/storybox.mjs";
import { getCookiePassword, getWorkOS, sessionCookie } from "../netlify/lib/auth.mjs";

const read = (path) => fs.readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

async function withEnv(values, run) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  try {
    return await run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withFetchSpy(run) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    throw new Error("network disabled in test");
  };
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}

const post = (path, body, headers = {}) =>
  new Request(`https://storybox.example${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://storybox.example", ...headers },
    body: JSON.stringify(body),
  });

test("illustration hold: config reports disabled in every deploy context even with an OpenRouter key", async () => {
  assert.equal(ILLUSTRATIONS_ENABLED, false);
  for (const context of ["production", "deploy-preview", "branch-deploy", "dev"]) {
    await withEnv({ OPENROUTER_API_KEY: "test-key", CONTEXT: context }, async () => {
      const config = await (await configHandler(new Request("https://storybox.example/api/config"))).json();
      assert.equal(config.aiEnabled, true);
      assert.equal(config.illustrationsEnabled, false);
    });
  }
});

test("illustration hold: a fully approved illustrate-chapter request fails closed with zero provider calls", async () => {
  await withEnv({ OPENROUTER_API_KEY: "test-key" }, async () => {
    const story = normalizeStoryForNarration("Cloud Friends", [{ title: "Hello", text: "A cloud waved." }]);
    const approval_token = issueApprovalToken(
      storyDigest(story.title, story.chapters, ""),
      Math.floor(Date.now() / 1000)
    );
    await withFetchSpy(async (calls) => {
      for (const target of [{ chapter_index: 0 }, { spread_index: 0 }]) {
        const res = await illustrateChapter(
          post("/api/illustrate-chapter", { ...story, ...target, approval_token }),
          { ip: "203.0.113.10" }
        );
        assert.equal(res.status, 503);
        assert.match((await res.json()).error, /not enabled/);
      }
      assert.deepEqual(calls, []);
    });
  });
});

test("illustration hold: a signed-in parent cannot paint a character portrait", async () => {
  const env = {
    OPENROUTER_API_KEY: "test-key",
    WORKOS_API_KEY: "sk_test_containment",
    WORKOS_CLIENT_ID: "client_containment",
    WORKOS_COOKIE_PASSWORD: "containment-cookie-password-0123456789",
  };
  await withEnv(env, async () => {
    assert.ok(getCookiePassword());
    const userManagement = Object.getPrototypeOf(getWorkOS().userManagement);
    const original = userManagement.loadSealedSession;
    userManagement.loadSealedSession = () => ({
      authenticate: async () => ({ authenticated: true, user: { id: "user_1", email: "parent@example.com" } }),
    });
    try {
      await withFetchSpy(async (calls) => {
        const res = await characterPortrait(
          post(
            "/api/character-portrait",
            { character: { name: "Pippa", role: "Child hero", appearance: "Curly hair and a yellow raincoat" } },
            { Cookie: sessionCookie("sealed").split(";")[0] }
          ),
          { ip: "203.0.113.11" }
        );
        assert.equal(res.status, 503);
        assert.match((await res.json()).error, /not enabled/);
        assert.deepEqual(calls, []);
      });
    } finally {
      userManagement.loadSealedSession = original;
    }
  });
});

test("illustration hold: approval auto-dispatch and portrait button respect the disabled flag", () => {
  const app = read("static/app.js");
  const start = app.indexOf("function startApprovedStoryMedia");
  const fn = app.slice(start, app.indexOf("\n}\n", start) + 2);
  const clicked = [];
  const sandbox = {
    state: { config: { audioEnabled: true, illustrationsEnabled: false }, currentStory: {} },
    isSameApprovedStory: () => true,
    setStatus: () => {},
    $: (selector) => ({ click: () => clicked.push(selector) }),
  };
  vm.runInNewContext(`${fn}\nstartApprovedStoryMedia({});`, sandbox);
  assert.deepEqual(clicked, ["#narrate-button"]);
  assert.match(app, /state\.config\?\.illustrationsEnabled !== true\) \{\s*setStatus\(statusEl, "Character portraits are not enabled/);
});

test("feedback hold: free text is rejected on POST /api/pilot-metrics and nothing can write feedback/notes", async () => {
  const bodies = [
    { event: "story_feedback_note", sentiment: "positive", note: "My toddler loved the owl" },
    { event: "story_feedback_note" },
    { event: "story_feedback_positive", note: "smuggled text" },
    { event: "story_feedback_negative", note: "" },
    { event: "landing_visit", note: "smuggled text" },
  ];
  for (const [index, body] of bodies.entries()) {
    const res = await pilotMetrics(post("/api/pilot-metrics", body), { ip: `203.0.113.${20 + index}` });
    assert.equal(res.status, 403, JSON.stringify(body));
  }
  const source = read("netlify/functions/pilot-metrics.mjs");
  assert.equal(source.match(/FEEDBACK_NOTES_KEY/g).length, 2, "declaration and dashboard read only");

  const vote = await pilotMetrics(post("/api/pilot-metrics", { event: "story_feedback_positive" }), {
    ip: "203.0.113.30",
  });
  assert.equal(vote.status, 200);
});

test("feedback hold: the free-text input and its client submit path are gone", () => {
  const html = read("static/index.html");
  const app = read("static/app.js");
  assert.doesNotMatch(html, /story-feedback-note|Send note|Optional feedback note/);
  assert.doesNotMatch(app, /story-feedback-note|story_feedback_note|add an optional 1-line note/);
  assert.match(html, /data-story-feedback="positive"/);
});

test("share hold: the parent invite prompt is hidden and never wired up", () => {
  const html = read("static/index.html");
  const app = read("static/app.js");
  assert.match(html, /class="parent-invite-panel hidden" id="parent-invite-panel"/);
  assert.match(html, /id="copy-parent-invite-btn" disabled>/);
  assert.match(html, /class="text-button hidden" id="share-parent-invite-btn"/);

  const source = app.slice(app.indexOf("const PARENT_INVITE_ENABLED"), app.indexOf("function showView"));
  const touched = [];
  vm.runInNewContext(`${source}\ninitParentInviteControl();`, {
    $: (selector) => touched.push(selector),
    navigator: { share: () => {} },
  });
  assert.deepEqual(touched, []);
});

test("keepsake hold: the 8x8 square export is hidden, disabled, and rejected by the renderer", async () => {
  const reader = globalThis.StoryboxBookReader;
  await assert.rejects(
    reader.renderStorybookPdfBlob({ title: "Held" }, [], [], { format: "keepsake-square" }),
    /Keepsake Square export is not available/
  );
  assert.match(read("static/index.html"), /class="pdf-format-btn hidden" disabled id="pdf-format-square"/);
});
