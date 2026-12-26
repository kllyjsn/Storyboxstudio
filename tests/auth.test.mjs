import assert from "node:assert/strict";
import test from "node:test";

import {
  newAuthState,
  parseCookies,
  validAuthState,
} from "../netlify/lib/auth.mjs";
import {
  sanitizeFamilyPreferences,
  sanitizeCloudStory,
  validStoryId,
} from "../netlify/lib/cloud-library.mjs";

test("auth state uses a high-entropy value and timing-safe validation", () => {
  const state = newAuthState();
  assert.ok(state.length >= 40);
  assert.equal(validAuthState(state, state), true);
  assert.equal(validAuthState(state, `${state}x`), false);
  assert.equal(validAuthState("", state), false);
});

test("cookie parser handles encoded values and malformed encodings", () => {
  const req = new Request("https://storybox.test", {
    headers: { cookie: "storybox-session=hello%20world; broken=%E0%A4%A" },
  });
  assert.deepEqual(parseCookies(req), {
    "storybox-session": "hello world",
    broken: "%E0%A4%A",
  });
});

test("cloud story sanitizer keeps only bounded family-library fields", () => {
  const story = sanitizeCloudStory({
    id: "story-123",
    title: "  The Lantern  ",
    summary: "A quiet journey.",
    chapters: [{ title: "Chapter one", text: "Once upon a time." }],
    estimated_minutes: 99,
    approved: true,
    approvalToken: "token",
    hasAudio: true,
    ignored: "not persisted",
  }, { approved: true, hasAudio: true });
  assert.equal(story.title, "The Lantern");
  assert.equal(story.estimated_minutes, 10);
  assert.equal(story.approved, true);
  assert.equal(story.approvalToken, null);
  assert.equal(story.ignored, undefined);
});

test("cloud story sanitizer rejects invalid identifiers and empty chapters", () => {
  assert.equal(validStoryId("../other-family"), false);
  assert.throws(() => sanitizeCloudStory({
    id: "../other-family",
    title: "No",
    chapters: [{ title: "One", text: "Text" }],
  }));
  assert.throws(() => sanitizeCloudStory({
    id: "story-1",
    title: "No chapters",
    chapters: [],
  }));
});

test("cloud story sanitizer ignores client approval and audio claims", () => {
  const story = sanitizeCloudStory({
    id: "story-1",
    title: "A safe story",
    chapters: [{ title: "One", text: "Text" }],
    approved: true,
    hasAudio: true,
  });
  assert.equal(story.approved, false);
  assert.equal(story.hasAudio, false);
});

test("family preferences accept only bounded supported choices", () => {
  const preferences = sanitizeFamilyPreferences({
    nickname: "  Milo  ",
    age: "4-5",
    interests: "Space and friendly robots",
    characters: "A moon rabbit",
    lesson: "Try again",
    mood: "gentle adventure",
    minutes: 5,
  });
  assert.equal(preferences.nickname, "Milo");
  assert.equal(preferences.minutes, 5);
  assert.throws(() => sanitizeFamilyPreferences({
    age: "12-13",
    interests: "Space",
    mood: "scary",
    minutes: 60,
  }));
});
