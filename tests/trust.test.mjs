import assert from "node:assert/strict";
import fs from "node:fs";
import test, { afterEach, beforeEach } from "node:test";
import vm from "node:vm";
import approveStory from "../netlify/functions/approve-story.mjs";
import config from "../netlify/functions/config.mjs";
import generateStory from "../netlify/functions/generate-story.mjs";
import narrate from "../netlify/functions/narrate.mjs";
import { policy } from "../netlify/lib/moderation.mjs";
import { submitOpenRouterMovieClip } from "../netlify/lib/movie-pilot.mjs";
import {
  checkRateLimit, issueApprovalToken, moderateIllustrationPromptInput, openrouterIllustration, storyDigest,
} from "../netlify/lib/storybox.mjs";

const moderationUrl = "https://moderation.example/check";
const story = {
  title: "Cloud Friends",
  summary: "A gentle story.",
  parent_note: "Read together.",
  chapters: [{ title: "Hello", text: "A cloud waved." }, { title: "Goodnight", text: "Stars came out." }],
};
const profile = { age: "4-5", interests: "clouds", parent_confirmed: true };
const zdr = { data_collection: "deny", zdr: true, allow_fallbacks: false };
const environment = {
  MODERATION_URL: moderationUrl, MODERATION_API_KEY: "moderation-test-key",
  OPENROUTER_API_KEY: "openrouter-test-key", APPROVAL_SECRET: "x".repeat(32),
  STORYBOX_ENV: "", FLASK_ENV: "", NODE_ENV: "", ENV: "", NETLIFY: "", SITE_ID: "", CONTEXT: "",
  FLY_APP_NAME: "", RENDER: "", RAILWAY_ENVIRONMENT: "", DYNO: "", K_SERVICE: "",
  WORKOS_API_KEY: "", WORKOS_CLIENT_ID: "",
};
let previous;
let ip = 0;

beforeEach(() => {
  previous = Object.fromEntries(Object.keys(environment).map((name) => [name, process.env[name]]));
  Object.assign(process.env, environment);
});
afterEach(() => {
  for (const [name, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

function post(handler, body, headers = {}) {
  return handler(new Request("https://storybox.example/api", {
    method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
  }), { ip: String(++ip) });
}

async function approvedNarration(approvedStory = story) {
  const digest = storyDigest(approvedStory.title, approvedStory.chapters, approvedStory.visual_bible);
  return { ...approvedStory, voice: "Kore", approval_token: issueApprovalToken(digest, Math.floor(Date.now() / 1000)) };
}

function modelResult(value) {
  return Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
}

async function assertRefusal(response, code, status) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { code: "moderation_" + code, error: policy[code] });
}

test("Netlify story and narration check all story text before returning media, with header-only keys and ZDR", async (t) => {
  const reviews = [];
  const fetchStub = t.mock.method(globalThis, "fetch", (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(new URL(url).search, "");
    assert.equal(options.redirect, "error");
    if (String(url) === moderationUrl) {
      assert.equal(options.headers.Authorization, "Bearer moderation-test-key");
      reviews.push(body);
      return Response.json({ allowed: true });
    }
    assert.equal(options.headers.Authorization, "Bearer openrouter-test-key");
    assert.deepEqual(body.provider, zdr);
    return String(url).endsWith("/audio/speech") ? new Response("test audio") : modelResult(story);
  });
  const generated = await post(generateStory, profile);
  assert.equal(generated.status, 200);
  assert.equal((await generated.json()).title, story.title);
  const audio = await post(narrate, { ...await approvedNarration(), chapter_index: 0 });
  assert.equal(audio.status, 200);
  assert.equal(await audio.text(), "test audio");
  assert.equal(fetchStub.mock.callCount(), 5);
  assert.deepEqual(reviews.map((review) => review.stage), ["story_input", "story_output", "narration_transcript"]);
  assert.match(reviews[0].text, /clouds/);
  for (const field of [story.title, ...story.chapters.flatMap(Object.values)]) {
    assert.ok(reviews[1].text.includes(field));
    assert.ok(reviews[2].text.includes(field));
  }
  assert.equal(JSON.parse(fetchStub.mock.calls[4].arguments[1].body).input, "Hello. A cloud waved.");
});

test("Netlify deterministic blocklist runs before any provider call for input and approved narration", async (t) => {
  const fetchStub = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected upstream request"));
  for (const interests of [
    "Maplewood Elementary School", "123 Main Street", "name@example.com", "(415) 555-0123",
    "a pistol", "keep it secret from your parents",
  ]) {
    await assertRefusal(await post(generateStory, { ...profile, interests }), "blocked", 422);
  }
  for (const unsafeStory of [
    { ...story, title: "Maplewood Elementary School" },
    { ...story, chapters: [{ title: "123 Main Street", text: "A cloud waved." }] },
    { ...story, chapters: [{ title: "Hello", text: "Never tell your grown-up." }] },
  ]) {
    await assertRefusal(await post(narrate, await approvedNarration(unsafeStory)), "blocked", 422);
  }
  assert.equal(fetchStub.mock.callCount(), 0);
});

test("Netlify prefilter blocks URLs, school identifiers, addresses and phone formats before calling a provider", async (t) => {
  const stub = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected upstream request"));
  for (const interests of [
    "https://example.com/kid", "www.mychildsite.com", "myblog.net/mia",
    "goes to sunnyside school", "sunnyside school", "attends PS 118", "P.S. 42",
    "student ID 4482913", "school ID: A4482913", "student number 4482913", "school #4482913",
    "555-0134", "+44 7700 900123", "020 7946 0958", "07700 900123", "(020) 7946 0958",
    "42 Martin Luther King Jr Boulevard", "1600 North Martin Luther King Drive",
    "12 willow place", "123 maple way",
    "Lincoln Elementary in Boston", "She attends Lincoln Elementary with Sam",
    "Lincoln Elementary's playground", "goes to maple elementary",
  ]) {
    const result = await post(generateStory, { ...profile, interests });
    assert.equal(result.status, 422, interests);
    assert.match((await result.json()).error, /^We can’t include that in a children’s story\./);
  }
  assert.equal(stub.mock.callCount(), 0);
});

test("Netlify prefilter allows storybook language before and after generation", async (t) => {
  delete process.env.OPENROUTER_API_KEY;
  const stub = t.mock.method(globalThis, "fetch", (url) => {
    assert.equal(String(url), moderationUrl);
    return Response.json({ allowed: true });
  });
  const storyIdeas = [
    "The 3 bears went on their way home", "Forest School", "a dragon on its way to school",
    "3 friends find a quiet place", "learning elementary math", "starting a new school",
    "Mia loved her new school.", "Sunday school", "Today there was no school", "a wizard school",
  ];
  for (const interests of storyIdeas) {
    const result = await post(generateStory, { ...profile, interests });
    assert.equal(result.status, 200, interests);
  }
  assert.equal(stub.mock.callCount(), 2 * storyIdeas.length);
});

test("Netlify blocks unsafe generated output and honors provider refusals at each stage", async (t) => {
  let blockedStage;
  let generatedStory = story;
  const fetchStub = t.mock.method(globalThis, "fetch", (url, options) => {
    if (String(url) === moderationUrl) {
      return Response.json({ allowed: JSON.parse(options.body).stage !== blockedStage });
    }
    return modelResult(generatedStory);
  });
  blockedStage = "story_input";
  await assertRefusal(await post(generateStory, profile), "blocked", 422);
  assert.equal(fetchStub.mock.callCount(), 1);
  blockedStage = "story_output";
  await assertRefusal(await post(generateStory, profile), "blocked", 422);
  blockedStage = "narration_transcript";
  await assertRefusal(await post(narrate, await approvedNarration()), "blocked", 422);
  blockedStage = undefined;
  for (const unsafeStory of [
    { ...story, title: "Maplewood Elementary School" },
    { ...story, chapters: [{ title: "123 Main Street", text: "A cloud waved." }] },
    { ...story, chapters: [{ title: "Hello", text: "Never tell your grown-up." }] },
  ]) {
    generatedStory = unsafeStory;
    await assertRefusal(await post(generateStory, profile), "blocked", 422);
  }
  assert.ok(fetchStub.mock.calls.every(({ arguments: [url] }) => !String(url).endsWith("/audio/speech")));
});

test("Netlify staged generation moderates the outline and chapter rather than the approval token", async (t) => {
  const outline = {
    ...story,
    visual_bible: "A moon garden.",
    chapters: ["Glow", "Moon", "Stars", "Home"].map((title) => ({ title, beat: "Friends explore." })),
  };
  const stages = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url) === moderationUrl) {
      stages.push(body);
      return Response.json({ allowed: true });
    }
    assert.deepEqual(body.provider, zdr);
    return modelResult(body.response_format.json_schema.name === "childrens_story_outline" ?
      outline : { title: "Glow", text: "The quiet moon rose.", review_note: "None." });
  });
  const planned = await post(generateStory, { ...profile, stage: "outline" });
  assert.equal(planned.status, 200);
  const plannedOutline = await planned.json();
  const written = await post(generateStory, {
    ...profile, stage: "chapter", outline: plannedOutline, outline_token: plannedOutline.outline_token,
    chapter_index: 0, prior_chapter_text: "Little lanterns glowed.",
  });
  assert.equal(written.status, 200);
  assert.deepEqual(stages.map((entry) => entry.stage), ["story_input", "story_output", "story_input", "story_output"]);
  assert.match(stages[1].text, /Friends explore/);
  assert.match(stages[2].text, /Little lanterns glowed/);
  assert.ok(!stages.some((entry) => entry.text.includes(plannedOutline.outline_token)));
  assert.match(stages[3].text, /The quiet moon rose/);
});

test("Netlify reviews series continuity before sending it to the storyteller", async (t) => {
  const safeTitle = "The Lantern Garden";
  const fetchStub = t.mock.method(globalThis, "fetch", (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url) === moderationUrl) {
      if (body.stage === "story_input") assert.ok(body.text.includes(safeTitle));
      return Response.json({ allowed: true });
    }
    assert.ok(body.messages.some(({ content }) => content.includes(safeTitle)));
    return modelResult(story);
  });
  const body = { ...profile, learning_focus: "nature-wonder", series_context: { prior_title: safeTitle } };
  await assertRefusal(await post(generateStory, {
    ...body, series_context: { prior_title: safeTitle, prior_summary: "name@example.com" },
  }), "blocked", 422);
  assert.equal(fetchStub.mock.callCount(), 0);
  const response = await post(generateStory, body);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).learning_focus, "nature-wonder");
});

test("Netlify fails closed on missing key, timeout, failed response, bad JSON and wrong verdict shape", async (t) => {
  const timeout = new DOMException("private detail", "TimeoutError");
  let failure;
  let failOutput = false;
  const stub = t.mock.method(globalThis, "fetch", (url, options) => {
    if (failOutput && String(url) !== moderationUrl) return modelResult(story);
    assert.equal(String(url), moderationUrl);
    assert.ok(options.signal instanceof AbortSignal);
    if (failOutput && JSON.parse(options.body).stage === "story_input") return Response.json({ allowed: true });
    if (failure === timeout) throw failure;
    return failure.clone();
  });
  const narration = await approvedNarration();
  delete process.env.MODERATION_API_KEY;
  await assertRefusal(await post(generateStory, profile), "unavailable", 503);
  await assertRefusal(await post(narrate, narration), "unavailable", 503);
  assert.equal(stub.mock.callCount(), 0);
  process.env.MODERATION_API_KEY = environment.MODERATION_API_KEY;
  for (const bad of [timeout, new Response("private detail", { status: 503 }),
    new Response("not JSON"), Response.json({ allowed: "true" }), Response.json(null)]) {
    failure = bad;
    await assertRefusal(await post(generateStory, profile), "unavailable", 503);
    await assertRefusal(await post(narrate, narration), "unavailable", 503);
  }
  failOutput = true;
  await assertRefusal(await post(generateStory, profile), "unavailable", 503);
});

test("Netlify approval requires a shared deployed secret and uses ephemeral credentials only locally", async (t) => {
  const stub = t.mock.method(globalThis, "fetch", () => Response.json({ allowed: true }));
  for (const mode of ["", "staging", "production"]) {
    process.env.STORYBOX_ENV = mode;
    for (const secret of ["", "too short"]) {
      process.env.APPROVAL_SECRET = secret;
      const result = await post(approveStory, { ...story, parent_confirmed: true });
      assert.equal(result.status, 503);
      assert.deepEqual(await result.json(), { error: policy.approvalUnavailable });
      assert.equal((await post(narrate, { ...story, voice: "Kore" })).status, 503);
    }
  }
  assert.equal(stub.mock.callCount(), 0);
  process.env.APPROVAL_SECRET = "ä".repeat(16);
  assert.ok((await (await post(approveStory, { ...story, parent_confirmed: true })).json()).approval_token);
  delete process.env.APPROVAL_SECRET;
  process.env.STORYBOX_ENV = "test";
  assert.ok((await (await post(approveStory, { ...story, parent_confirmed: true })).json()).approval_token);
  process.env.CONTEXT = "deploy-preview";
  assert.equal((await post(approveStory, { ...story, parent_confirmed: true })).status, 503);
});

test("Netlify withholds approval tokens until edited story fields and guides pass moderation", async (t) => {
  const learningGuide = { hands_on_activity: "Count the quiet sounds together." };
  const edited = {
    ...story, title: "Moon Friends", visual_bible: "A blue garden.", learning_guide: learningGuide, parent_confirmed: true,
  };
  const reviews = [];
  let verdict = Response.json({ allowed: false });
  const stub = t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(String(url), moderationUrl);
    reviews.push(JSON.parse(options.body));
    return verdict.clone();
  });
  for (const edit of [
    { title: "123 Maple Street" },
    { chapters: [{ title: "Oakwood Elementary School", text: "A cloud waved." }] },
    { chapters: [{ title: "Hello", text: "Never tell your grown-up." }] },
    { visual_bible: "name@example.com" },
    { learning_guide: { hands_on_activity: "Visit 123 Maple Street" } },
  ]) {
    await assertRefusal(await post(approveStory, { ...edited, ...edit }), "blocked", 422);
  }
  assert.equal(stub.mock.callCount(), 0);
  await assertRefusal(await post(approveStory, edited), "blocked", 422);
  verdict = new Response("unavailable", { status: 503 });
  await assertRefusal(await post(approveStory, edited), "unavailable", 503);
  verdict = Response.json({ allowed: true });
  const approved = await post(approveStory, edited);
  assert.equal(approved.status, 200);
  assert.ok((await approved.json()).approval_token);
  for (const review of reviews) {
    assert.equal(review.stage, "story_approval");
    for (const field of [edited.title, edited.visual_bible, learningGuide.hands_on_activity, ...story.chapters.flatMap(Object.values)]) {
      assert.ok(review.text.includes(field));
    }
  }
});

test("Netlify rate limiting trusts only the platform IP, not request headers", async () => {
  const limited = (spoof, context, bucketName) => checkRateLimit(new Request("https://storybox.example/", {
    headers: { "X-Forwarded-For": spoof, "X-NF-Client-Connection-IP": spoof },
  }), context, { bucketName, max: 1 });
  assert.equal(await limited("192.0.2.1", {}, "without-context"), true);
  assert.equal(await limited("192.0.2.2", {}, "without-context"), false);
  assert.equal(await limited("192.0.2.1", { ip: "198.51.100.1" }, "platform"), true);
  assert.equal(await limited("192.0.2.2", { ip: "198.51.100.1" }, "platform"), false);
  assert.equal(await limited("192.0.2.2", { ip: "198.51.100.2" }, "platform"), true);
});

test("Netlify config requires both moderation credentials and an OpenRouter key before advertising AI and audio", async (t) => {
  const stub = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected upstream request"));
  for (const [url, key] of [
    ["", ""], [moderationUrl, ""], ["", "moderation-test-key"],
    ["http://moderation.example/check", "moderation-test-key"],
    [moderationUrl + "?key=fake", "moderation-test-key"], ["https://[broken", "moderation-test-key"],
    ["https://moderation.example:bad", "moderation-test-key"],
    [moderationUrl, "moderation-test-key"],
  ]) {
    process.env.MODERATION_URL = url;
    process.env.MODERATION_API_KEY = key;
    const settings = await (await config(new Request("https://storybox.example/api/config"))).json();
    const expected = url === moderationUrl && Boolean(key);
    assert.equal(settings.aiEnabled, expected);
    assert.equal(settings.audioEnabled, expected);
    assert.equal(settings.voices.length > 0, expected);
  }
  assert.equal(stub.mock.callCount(), 0);
});

test("Netlify no-credential preview makes no upstream calls and keeps the existing static trust badge", async (t) => {
  delete process.env.MODERATION_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  process.env.CONTEXT = "deploy-preview";
  const stub = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected upstream request"));
  const settings = await config(new Request("https://storybox.example/api/config"));
  assert.deepEqual(await settings.json(), {
    aiEnabled: false, audioEnabled: false, illustrationsEnabled: false, moviePilotEnabled: false,
    accountEnabled: false, voices: [],
  });
  await assertRefusal(await post(generateStory, profile), "unavailable", 503);
  const audio = await post(narrate, await approvedNarration());
  assert.equal(audio.status, 503);
  assert.deepEqual(await audio.json(), { error: policy.audioUnavailable });
  assert.equal(stub.mock.callCount(), 0);
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  assert.match(html, />Parent review required</);
  assert.doesNotMatch(html, />Parent reviewed</);
  const previewConfig = fs.readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
  assert.match(previewConfig, /publish = "static"/);
  assert.doesNotMatch(previewConfig, /(?:^|\n)\s*command\s*=/);
});

test("UI preserves clean parent-friendly errors and handles empty or invalid responses", async () => {
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const start = app.indexOf("async function readErrorMessage(");
  const end = app.indexOf("\n}\n", start) + 3;
  assert.ok(start >= 0 && end > start);
  const readErrorMessage = vm.runInNewContext(app.slice(start, end) + "\nreadErrorMessage");
  for (const [error, status] of [[policy.blocked, 422], [policy.unavailable, 503], [policy.audioUnavailable, 503]]) {
    assert.equal(await readErrorMessage(Response.json({ error }, { status }), "fallback"), error);
  }
  assert.equal(await readErrorMessage(Response.json({ error: "" }), "fallback"), "fallback");
  assert.equal(await readErrorMessage(new Response("not JSON"), "fallback"), "fallback");
  assert.match(app, /readErrorMessage\(outlineResponse, /);
  assert.match(app, /readErrorMessage\(chapterResponse, /);
  assert.match(app, /readErrorMessage\(response, "We could not create the audio\."\)/);
});

test("OpenRouter media POSTs request ZDR and do not expose provider error details", async (t) => {
  const privateDetail = "private prompt private story Bearer sk-private-token";
  t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(new URL(url).search, "");
    assert.equal(options.headers.Authorization, "Bearer openrouter-test-key");
    assert.deepEqual(JSON.parse(options.body).provider, zdr);
    return Response.json({ error: { message: privateDetail } }, { status: 403 });
  });
  const warn = t.mock.method(console, "warn", () => {});
  for (const action of [() => openrouterIllustration("private prompt"), () => moderateIllustrationPromptInput("private prompt"),
    () => submitOpenRouterMovieClip({ prompt: "private prompt", frameDataUrl: "data:image/png;base64,AAAA" })]) {
    await assert.rejects(action, (error) => {
      assert.doesNotMatch(error.message, /private|Bearer/);
      return true;
    });
  }
  assert.ok(warn.mock.calls.length >= 2);
  assert.ok(warn.mock.calls.every(({ arguments: args }) => args.length === 2 && args[1] === 403));
});
