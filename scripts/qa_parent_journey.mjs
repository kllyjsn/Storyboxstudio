#!/usr/bin/env node
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleLearnRequest } from "../netlify/functions/learn.mjs";
import {
  EDITORIAL_MEDIA_CHUNK_SIZE,
  putEditorialCaptions,
  putEditorialVideoChunk,
  putEditorialVideoManifest,
  updateEditorialInboxItem,
  upsertEditorialInboxItem,
} from "../netlify/lib/editorial-inbox.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const STATIC_DIR = path.join(REPO_ROOT, "static");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json; charset=utf-8",
};

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    "/home/ubuntu/.local/bin/google-chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter(Boolean);
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  throw new Error("Chrome/Chromium binary not found. Set CHROME_BIN to run qa:parent.");
}

function createSyntheticStory() {
  const longChapterOne = Array.from(
    { length: 22 },
    (_, i) =>
      `Leo tested the powdery outer edge of Pinecrest Ridge near spruce marker ${i + 1}, carving carefully around the hidden blue ice.`
  ).join(" ");
  return {
    title: "Leo and the Pinecone Slalom",
    summary: "Leo tests a hypothesis with a pinecone to carve safely around an icy bend on Whisper Ridge.",
    visual_bible: "Crisp pine trees, bright red ski jacket, sunlit mountain snow in warm watercolor.",
    estimated_minutes: 5,
    learning_focus: "whole-child",
    chapters: [
      {
        heading: "The Icy Bend",
        text: longChapterOne,
      },
      {
        heading: "The Powder Arc",
        text: "Leo tapped his ski tips together, leaned into his uphill knee, and swept cleanly around the shadow into the bright sunshine of High Meadow.",
      },
    ],
  };
}

async function createQaLearnStore() {
  const blobs = new Map();
  const store = {
    async get(key, opts) {
      const entry = blobs.get(key);
      if (!entry) return null;
      if (opts?.type === "json") return JSON.parse(Buffer.from(entry.data).toString("utf8"));
      if (opts?.type === "arrayBuffer") {
        const buf = Buffer.from(entry.data);
        return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      }
      return Buffer.from(entry.data).toString("utf8");
    },
    async set(key, value, opts) {
      const data = typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
      blobs.set(key, { data, metadata: opts?.metadata || {} });
    },
    async setJSON(key, value, opts) {
      blobs.set(key, { data: Buffer.from(JSON.stringify(value), "utf8"), metadata: opts?.metadata || {} });
    },
    async getMetadata(key) {
      const entry = blobs.get(key);
      return entry ? { metadata: entry.metadata } : null;
    },
    async delete(key) {
      blobs.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: Array.from(blobs.keys())
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };

  const sampleMp4Path = path.resolve(STATIC_DIR, "art/storybox-preview-60s.mp4");
  const mp4Bytes = fs.readFileSync(sampleMp4Path);
  const videoSha256 = crypto.createHash("sha256").update(mp4Bytes).digest("hex");
  const chunkSize = EDITORIAL_MEDIA_CHUNK_SIZE;
  const chunkCount = Math.ceil(mp4Bytes.length / chunkSize);
  for (let i = 0; i < chunkCount; i++) {
    const slice = mp4Bytes.subarray(i * chunkSize, (i + 1) * chunkSize);
    await putEditorialVideoChunk("learn-math-qa", i, slice, { store });
  }
  await putEditorialVideoManifest(
    "learn-math-qa",
    {
      contentType: "video/mp4",
      totalBytes: mp4Bytes.length,
      chunkSize,
      chunkCount,
      sha256: videoSha256,
      filename: "learn-math-qa.mp4",
    },
    { store }
  );
  const srtText =
    "1\n00:00:00,000 --> 00:00:03,200\nTap, tap, glow! Look at the golden moon.\n\n" +
    "2\n00:00:03,400 --> 00:00:06,600\nOne tap, two taps, and a warm golden glow.\n";
  const srtBytes = Buffer.from(srtText, "utf8");
  const captionsSha256 = crypto.createHash("sha256").update(srtBytes).digest("hex");
  await putEditorialCaptions("learn-math-qa", srtBytes, { store, expectedSha256: captionsSha256 });
  const sub = await upsertEditorialInboxItem(
    {
      id: "learn-math-qa",
      title: "Tap, Tap, Glow! — Rhythm, Contrast & First Patterns",
      seriesTitle: "Storybox Learn: First Math",
      ageBand: "0-12m",
      topic: "math",
      contentType: "story-film",
      runtimeLabel: "1:17",
      hook: "Gentle repeating AAB patterns and high-contrast watercolor shapes.",
      synopsis: "Calm infant pattern co-viewing with tap-tap-glow rhythm and parent turn-taking.",
      learningGoal: "Introduce visual contrast and repeating AAB patterns (tap, tap, glow).",
      qualityRubric: "Birth-to-12m developmental pacing, high contrast, clean English narration, and screen-free companion.",
      videoUrl: `https://storybox-studio.netlify.app/hosted/${videoSha256.slice(0, 16)}.mp4`,
      captionsUrl: `https://storybox-studio.netlify.app/hosted/${captionsSha256.slice(0, 16)}.srt`,
      mediaIntegrity: { videoSha256, captionsSha256 },
      sceneProvenance: {
        model: "google/veo-3.1-fast",
        prompt: "Original watercolor infant math rhythm scenes.",
        sourceRecord: `https://storybox-studio.netlify.app/hosted/scene-${videoSha256.slice(0, 16)}.json`,
        contentHash: videoSha256,
        license: "original-storybox",
        generationSettings: "16:9 watercolor 1080p silent Veo 3.1 + English narration.",
        rightsRecord: "factory/learn-math/learn-math-01-rhythm-patterns/rights.json",
        containsChildPhoto: false,
        livingArtistImitation: false,
        thirdPartyFranchise: false,
      },
      transcript: "Tap, tap, glow! Look at the golden moon. One tap, two taps, and a warm golden glow.",
      parentGuide: {
        whyItMatters: "Slow visual contrast and steady repeating AAB rhythms support early auditory tracking.",
        talkAbout: ["Tap twice on tap-tap and pause with a smile on glow."],
        tryTogether: "Try Kitchen Rhythm & Contrast Cards on the floor mat.",
      },
      offlineCompanion: {
        title: "Kitchen Rhythm & Contrast Cards",
        activity: "Tap a wooden spoon twice and wave a soft scarf in an AAB rhythm.",
        materials: ["1 wooden spoon", "1 soft scarf"],
        prompts: ["Tap, tap, whoosh!"],
        drawingPrompt: "Draw a bold circle and star.",
      },
      standardsAlignments: [
        {
          frameworkId: "head-start-elof",
          frameworkName: "Head Start Early Learning Outcomes Framework",
          code: "IT-C 8",
          description: "Attends to repeating visual and auditory sequences.",
          sourceUrl: "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
        },
      ],
      sourceNotes: [
        {
          title: "Head Start Early Learning Outcomes Framework",
          organization: "HHS Office of Head Start",
          url: "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
          note: "Developmental progression reference.",
        },
      ],
    },
    { store }
  );
  await updateEditorialInboxItem(
    "learn-math-qa",
    {
      revisionId: sub.item.revisionId,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: {
        scores: {
          accuracy: 5,
          developmentalFit: 5,
          learningDesign: 5,
          craft: 5,
          safety: 5,
          accessibility: 5,
          culturalCare: 5,
        },
      },
    },
    { store }
  );
  return store;
}

async function startLocalServer() {
  const recordedMetrics = [];
  const qaLearnStore = await createQaLearnStore();
  let qaAdminMode = false;
  const editorialPatchLog = [];
  const sampleSha = "a".repeat(64);
  const qaEditorialItems = [
    {
      id: "qa-learn-ready",
      revisionId: "rev-ready-1",
      title: "Sink or Float QA",
      contentType: "science-film",
      ageBand: "2-3",
      learningGoal: "Predict what floats and what sinks.",
      qualityRubric: "18/18 frames audited.",
      topic: "science",
      transcript: "Does the wooden boat float on top? Yes!",
      parentGuide: {
        whyItMatters: "Hands-on prediction builds curiosity.",
        talkAbout: ["What floated?"],
        tryTogether: "Test a leaf in a bowl of water.",
      },
      offlineCompanion: {
        title: "Bowl Lab",
        activity: "Drop four safe household items into a bowl of water.",
        materials: ["Bowl", "Water", "Spoon", "Leaf"],
        prompts: ["Which sank?"],
        drawingPrompt: "Draw a floating leaf.",
      },
      standardsAlignments: [
        { frameworkId: "head-start-elof", code: "IT-C 1", description: "Explores objects." },
      ],
      sourceNotes: [
        {
          title: "Storybox Original",
          organization: "Storybox Studio",
          url: "https://storybox-studio.netlify.app/",
        },
      ],
      videoUrl: "/api/editorial-inbox?video=qa-learn-ready",
      captionsUrl: "/api/editorial-inbox?captions=qa-learn-ready",
      mediaIntegrity: { videoSha256: sampleSha, captionsSha256: sampleSha, deliverableSha256: "" },
      sceneProvenance: {
        contentHash: sampleSha,
        sourceRecord: `https://github.com/kllyjsn/Storyboxstudio/blob/main/scripts/build_learn_science_videos.py#qa-${sampleSha.slice(0, 16)}`,
      },
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: null,
      status: "inbox",
    },
    {
      id: "qa-non-learn",
      revisionId: "rev-nonlearn-1",
      title: "Draft Without Learn Guide",
      contentType: "science-film",
      ageBand: "2-3",
      learningGoal: "Draft learning goal.",
      qualityRubric: "Draft rubric.",
      topic: "",
      transcript: "",
      parentGuide: null,
      offlineCompanion: null,
      standardsAlignments: [],
      sourceNotes: [],
      videoUrl: "/api/editorial-inbox?video=qa-non-learn",
      captionsUrl: "/api/editorial-inbox?captions=qa-non-learn",
      mediaIntegrity: { videoSha256: sampleSha, captionsSha256: sampleSha, deliverableSha256: "" },
      sceneProvenance: {
        contentHash: sampleSha,
        sourceRecord: `https://github.com/kllyjsn/Storyboxstudio/blob/main/scripts/build_learn_science_videos.py#qa2-${sampleSha.slice(0, 16)}`,
      },
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: null,
      status: "inbox",
    },
  ];
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const sendJson = (status, data) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(data));
    };

    if (url.pathname === "/api/config") {
      return sendJson(200, {
        demoMode: false,
        voices: [{ id: "Kore", description: "Warm and reassuring" }],
        accountEnabled: qaAdminMode,
        authEnabled: qaAdminMode,
        audioEnabled: false,
        illustrationsEnabled: false,
        movieEnabled: false,
        billingEnabled: false,
      });
    }
    if (url.pathname === "/api/account") {
      return sendJson(
        200,
        qaAdminMode
          ? {
              authenticated: true,
              authEnabled: true,
              youtubeFactoryAdmin: true,
              user: { id: "qa-admin", email: "kllyjsn@gmail.com", firstName: "Jason" },
            }
          : { authenticated: false, authEnabled: false }
      );
    }
    if ((url.pathname === "/api/stories" || url.pathname === "/api/library") && req.method === "GET") {
      return sendJson(200, { stories: [] });
    }
    if (url.pathname === "/api/youtube-factory" && req.method === "GET") {
      return sendJson(200, { episodes: [] });
    }
    if (url.pathname === "/api/editorial-inbox" && req.method === "GET") {
      return sendJson(200, {
        items: qaEditorialItems,
        counts: { all: qaEditorialItems.length, inbox: qaEditorialItems.length, approved: 0, revisions: 0, published: 0, archived: 0 },
      });
    }
    if (url.pathname === "/api/editorial-inbox" && req.method === "PATCH") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      editorialPatchLog.push(body);
      const target = qaEditorialItems.find((item) => item.id === body.id);
      if (target) {
        target.status = body.status || target.status;
        if (body.qualityReview) target.qualityReview = { ...body.qualityReview, passed: true };
      }
      return sendJson(200, {
        item: target,
        items: qaEditorialItems,
        counts: { all: qaEditorialItems.length, inbox: 1, approved: 0, revisions: 0, published: 1, archived: 0 },
      });
    }
    if (url.pathname === "/api/generate-story" && req.method === "POST") {
      return sendJson(200, createSyntheticStory());
    }
    if (url.pathname === "/api/approve-story" && req.method === "POST") {
      return sendJson(200, { approved: true, approval_token: "qa-synthetic-token" });
    }
    if (url.pathname === "/api/pilot-metrics" && req.method === "POST") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (body.event === "story_feedback_note") {
        const note = String(body.note || "");
        if (/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(note)) {
          return sendJson(400, { error: "Please remove emails, phone numbers, or links before sending." });
        }
        recordedMetrics.push(body);
        return sendJson(200, { ok: true });
      }
      recordedMetrics.push(body);
      return sendJson(200, { ok: true });
    }
    if (url.pathname === "/api/learn") {
      const headers = new Headers();
      if (req.headers.range) headers.set("range", String(req.headers.range));
      const webReq = new Request(`http://127.0.0.1${url.pathname}${url.search}`, {
        method: req.method || "GET",
        headers,
      });
      const webRes = await handleLearnRequest(webReq, { store: qaLearnStore, gitItems: [] });
      const outHeaders = {};
      webRes.headers.forEach((value, key) => {
        outHeaders[key] = value;
      });
      res.writeHead(webRes.status, outHeaders);
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
      return;
    }

    const rel = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\/+/, "");
    const target = path.resolve(STATIC_DIR, rel);
    if (!target.startsWith(STATIC_DIR) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(target).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    fs.createReadStream(target).pipe(res);
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        recordedMetrics,
        setAdminMode(val) {
          qaAdminMode = Boolean(val);
        },
        getEditorialPatchLog() {
          return editorialPatchLog;
        },
      });
    });
  });
}

async function launchHeadlessChrome(chromeBin) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "storybox-qa-chrome-"));
  const proc = spawn(
    chromeBin,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--disable-dev-shm-usage",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = "";
    const timer = setTimeout(() => reject(new Error(`Chrome startup timed out:\n${stderr}`)), 15000);
    proc.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
      const match = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early (${code}):\n${stderr}`));
    });
  });

  return { proc, wsUrl, userDataDir };
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener("open", resolve, { once: true });
      ws.addEventListener("error", reject, { once: true });
    });
    return new CdpClient(ws);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = ++this.seq;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

async function evalInPage(cdp, sessionId, expression) {
  const res = await cdp.send(
    "Runtime.evaluate",
    { expression, awaitPromise: true, returnByValue: true },
    sessionId
  );
  if (res.exceptionDetails) {
    throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Page exception");
  }
  return res.result?.value;
}

function assertCheck(condition, label, detail = "") {
  if (!condition) {
    throw new Error(`QA FAIL: ${label}${detail ? ` — ${detail}` : ""}`);
  }
  console.log(`  PASS: ${label}${detail ? ` (${detail})` : ""}`);
}

async function runParentJourneyAtViewport(cdp, baseUrl, viewport) {
  console.log(`\nRunning parent golden-path QA at ${viewport.width}x${viewport.height}...`);
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  try {
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      {
        width: viewport.width,
        height: viewport.height,
        deviceScaleFactor: 1,
        mobile: viewport.width < 500,
      },
      sessionId
    );
    await cdp.send("Page.navigate", { url: baseUrl }, sessionId);
    await evalInPage(
      cdp,
      sessionId,
      `new Promise((resolve, reject) => {
        const start = Date.now();
        const check = () => {
          if (document.readyState === "complete" && window.StoryboxBookReader && document.querySelector("#interests")) resolve(true);
          else if (Date.now() - start > 10000) reject(new Error("Timed out waiting for StoryboxBookReader and #interests"));
          else setTimeout(check, 50);
        };
        check();
      })`
    );

    // 1. Focused prompt & zero horizontal overflow
    const formCheck = await evalInPage(
      cdp,
      sessionId,
      `(() => {
        const label = document.querySelector('label:has(#interests) span')?.textContent?.trim() || "";
        const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return { label, overflow };
      })()`
    );
    assertCheck(
      /one main idea/i.test(formCheck.label),
      "Focused single-concept interests label",
      formCheck.label
    );
    assertCheck(
      formCheck.overflow <= 1,
      `No horizontal overflow at ${viewport.width}px`,
      `overflow=${formCheck.overflow}px`
    );

    // 1b. Hero short film preview plays cleanly at 1080p with synchronized English captions
    const heroVideoCheck = await evalInPage(
      cdp,
      sessionId,
      `(async () => {
        const video = document.querySelector(".hero-preview-video");
        if (!video) return { found: false };
        const trackEl = video.querySelector('track[kind="captions"]');
        const trackSrc = trackEl?.getAttribute("src") || "";
        const vttText = trackSrc ? await fetch(trackSrc).then((r) => (r.ok ? r.text() : "")) : "";
        const cueCount = (vttText.match(/\\d{2}:\\d{2}\\.\\d{3}\\s+-->\\s+\\d{2}:\\d{2}\\.\\d{3}/g) || []).length;
        if (video.readyState < 1) {
          await new Promise((resolve) => {
            const done = () => resolve(true);
            video.addEventListener("loadedmetadata", done, { once: true });
            video.addEventListener("error", done, { once: true });
            setTimeout(done, 5000);
            video.load();
          });
        }
        video.muted = true;
        let played = false;
        try {
          await video.play();
          await new Promise((r) => setTimeout(r, 250));
          played = !video.paused && video.currentTime > 0;
        } catch {
          played = false;
        } finally {
          video.pause();
          video.currentTime = 0;
        }
        return {
          found: true,
          width: video.videoWidth,
          height: video.videoHeight,
          duration: Number(video.duration || 0),
          played,
          vttHeader: vttText.startsWith("WEBVTT"),
          cueCount,
        };
      })()`
    );
    assertCheck(
      heroVideoCheck.found &&
        heroVideoCheck.width === 1920 &&
        heroVideoCheck.height === 1080 &&
        heroVideoCheck.duration >= 60 &&
        heroVideoCheck.played,
      `Hero preview film plays at 1080p at ${viewport.width}px`,
      `${heroVideoCheck.width}x${heroVideoCheck.height}, ${heroVideoCheck.duration.toFixed(1)}s, played=${heroVideoCheck.played}`
    );
    assertCheck(
      heroVideoCheck.vttHeader && heroVideoCheck.cueCount >= 5,
      `Hero preview English WebVTT captions load cleanly at ${viewport.width}px`,
      `WEBVTT=${heroVideoCheck.vttHeader}, cues=${heroVideoCheck.cueCount}`
    );

    // 2. Render both Letter and 8x8 Square PDFs with local artwork + multi-spread chapter 1 + chapter 2
    const pdfCheck = await evalInPage(
      cdp,
      sessionId,
      `(async () => {
        const resp = await fetch("/art/characters/pippa.webp");
        const blob = await resp.blob();
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        const longText = Array.from({ length: 24 }, (_, i) =>
          "Leo tested the powdery outer edge of Pinecrest Ridge near spruce marker " + (i + 1) + "."
        ).join(" ");
        const story = {
          title: "Leo and the Pinecone Slalom",
          summary: "A snowy mountain adventure.",
          estimated_minutes: 5,
        };
        const spreads = [
          { chapterIndex: 0, chapterTitle: "The Icy Bend", text: longText },
          { chapterIndex: 0, chapterTitle: "The Icy Bend", text: "He tossed a second pinecone along the snowy edge." },
          { chapterIndex: 1, chapterTitle: "The Powder Arc", text: "He carved cleanly into the sunshine." },
        ];
        const images = [dataUrl, dataUrl, dataUrl];
        const inspectPdf = async (format) => {
          const pdfBlob = await window.StoryboxBookReader.renderStorybookPdfBlob(story, spreads, images, { format });
          const text = new TextDecoder("latin1").decode(await pdfBlob.arrayBuffer());
          return {
            bytes: pdfBlob.size,
            hasHeader: text.startsWith("%PDF-1.4"),
            mediaBox: (text.match(/\\/MediaBox \\[0 0 (\\d+) (\\d+)\\]/) || []).slice(1, 3).join("x"),
            jpegCount: (text.match(/\\/DCTDecode/g) || []).length,
            ch1Count: (text.match(/CHAPTER 1/g) || []).length,
            ch2Count: (text.match(/CHAPTER 2/g) || []).length,
            hasContinued: text.includes("(continued)"),
          };
        };
        return {
          letter: await inspectPdf("letter"),
          keepsakeSquare: await inspectPdf("keepsake-square"),
        };
      })()`
    );
    for (const [fmt, info] of Object.entries(pdfCheck)) {
      const expectedBox = fmt === "keepsakeSquare" ? "594x594" : "612x792";
      assertCheck(info.hasHeader && info.bytes > 10000, `${fmt} PDF generated`, `${info.bytes} bytes`);
      assertCheck(info.mediaBox === expectedBox, `${fmt} PDF page dimensions`, info.mediaBox);
      assertCheck(info.jpegCount >= 4, `${fmt} PDF embeds cover + spread artwork`, `${info.jpegCount} page images`);
      assertCheck(
        info.ch1Count === 1 && info.ch2Count === 1 && !info.hasContinued,
        `${fmt} PDF shows each chapter heading once`,
        `ch1=${info.ch1Count}, ch2=${info.ch2Count}, continued=${info.hasContinued}`
      );
    }

    // 3. Full Create -> Approve -> Multiline 500-char Feedback (Enter newline + PII preservation + submit)
    const feedbackCheck = await evalInPage(
      cdp,
      sessionId,
      `(async () => {
        document.querySelector("#age").value = "6-7";
        document.querySelector("#interests").value = "soccer, skiing, jiujitsu";
        document.querySelector("#parent-confirm").checked = true;
        document.querySelector("#story-form").requestSubmit();
        await new Promise((resolve, reject) => {
          const start = Date.now();
          const poll = () => {
            const approveBtn = document.querySelector("#approve-button");
            if (approveBtn && !approveBtn.disabled) resolve(true);
            else if (Date.now() - start > 5000) reject(new Error("Approve button never enabled"));
            else setTimeout(poll, 50);
          };
          poll();
        });
        document.querySelector("#approve-button").click();
        await new Promise((resolve, reject) => {
          const start = Date.now();
          const poll = () => {
            const fb = document.querySelector("#story-feedback");
            if (fb && !fb.classList.contains("hidden")) resolve(true);
            else if (Date.now() - start > 5000) reject(new Error("Feedback section never appeared"));
            else setTimeout(poll, 50);
          };
          poll();
        });
        document.querySelector('#story-feedback [data-story-feedback="positive"]').click();
        await new Promise((resolve, reject) => {
          const start = Date.now();
          const poll = () => {
            const nf = document.querySelector("#story-feedback-note-form");
            if (nf && !nf.classList.contains("hidden")) resolve(true);
            else if (Date.now() - start > 5000) reject(new Error("Feedback note form never opened"));
            else setTimeout(poll, 50);
          };
          poll();
        });
        const statusBefore = document.querySelector("#story-feedback-status")?.textContent?.trim() || "";
        const textarea = document.querySelector("#story-feedback-note");
        const countEl = document.querySelector("#story-feedback-note-count");

        // Test PII rejection preserves draft
        textarea.value = "Loved the ski scene, reach me at parent@example.com";
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        const countWithPii = countEl?.textContent?.trim() || "";
        document.querySelector("#story-feedback-note-form").requestSubmit();
        await new Promise((r) => setTimeout(r, 250));
        const draftAfterPii = textarea.value;
        const piiStatus = document.querySelector("#story-feedback-status")?.textContent?.trim() || "";

        // Test clean 260-char multiline note succeeds
        const longNote = "Line one of thoughtful feedback.\\n" + "Loved the early chapter-book pacing and pinecone experiment. ".repeat(4);
        textarea.value = longNote.slice(0, 260);
        textarea.dispatchEvent(new Event("input", { bubbles: true }));
        const countLong = countEl?.textContent?.trim() || "";
        document.querySelector("#story-feedback-note-form").requestSubmit();
        await new Promise((r) => setTimeout(r, 250));
        const finalStatus = document.querySelector("#story-feedback-status")?.textContent?.trim() || "";
        const formHiddenAfter = document.querySelector("#story-feedback-note-form")?.classList.contains("hidden");
        const overflowAfter = document.documentElement.scrollWidth - document.documentElement.clientWidth;

        return {
          statusBefore,
          countWithPii,
          draftPreserved: draftAfterPii.includes("parent@example.com"),
          piiStatus,
          countLong,
          finalStatus,
          formHiddenAfter,
          overflowAfter,
        };
      })()`
    );
    assertCheck(
      feedbackCheck.statusBefore.includes("optional note") && !feedbackCheck.statusBefore.includes("1-line"),
      "Feedback copy invites multiline optional note",
      feedbackCheck.statusBefore
    );
    assertCheck(
      feedbackCheck.draftPreserved && /remove emails/i.test(feedbackCheck.piiStatus),
      "PII rejection preserves user draft",
      feedbackCheck.piiStatus
    );
    assertCheck(
      feedbackCheck.countLong === "260 / 500" && feedbackCheck.formHiddenAfter,
      "260-char multiline feedback note updates counter and submits cleanly",
      `${feedbackCheck.countLong} -> ${feedbackCheck.finalStatus}`
    );
    assertCheck(
      feedbackCheck.overflowAfter <= 1,
      `No horizontal overflow after story + feedback at ${viewport.width}px`,
      `overflow=${feedbackCheck.overflowAfter}px`
    );

    const notificationCheck = await evalInPage(
      cdp,
      sessionId,
      `(async () => {
        const story = JSON.parse(localStorage.getItem("storybox-stories") || "[]")[0];
        if (!story) return { ok: false, reason: "no story" };
        upsertMovieNotification(story, { status: "processing", completed: 1, total: 2, unread: false });
        updateMovieProgressCard(story, 1, 2);
        const progressVisible = !document.querySelector("#movie-progress-card")?.classList.contains("hidden");
        const progressTitle = document.querySelector("#movie-progress-title")?.textContent || "";

        document.querySelector('[data-view-link="library"]')?.click();
        await new Promise((r) => setTimeout(r, 80));
        const onLibrary = document.querySelector('.view[data-view="library"]')?.classList.contains("active");

        upsertMovieNotification(story, { status: "ready", completed: 2, total: 2, unread: true });
        updateMovieProgressCard(story, 2, 2);
        showMovieCompletionToast(story);

        const badgeCount = document.querySelector("#notification-badge")?.textContent || "";
        const toastVisible = !document.querySelector("#movie-complete-toast")?.classList.contains("hidden");
        const toastTitle = document.querySelector("#movie-complete-title")?.textContent || "";

        document.querySelector("#movie-complete-dismiss")?.click();
        const toastHiddenAfterDismiss = document.querySelector("#movie-complete-toast")?.classList.contains("hidden");

        document.querySelector("#notification-button")?.click();
        const panelOpen = !document.querySelector("#notification-panel")?.classList.contains("hidden");
        const itemCount = document.querySelectorAll("[data-movie-notification]").length;
        const badgeHiddenAfterOpen = document.querySelector("#notification-badge")?.classList.contains("hidden");

        document.querySelector("[data-movie-notification]")?.click();
        await new Promise((r) => setTimeout(r, 80));
        const returnedToCreate = document.querySelector('.view[data-view="create"]')?.classList.contains("active");

        // Verify movie modal opens directly into video mode (not read-along) when movie clips exist
        const videoBlob = await fetch("/art/storybox-preview-60s.mp4").then((r) => r.blob());
        await saveLocalMovieClip(story.id, 0, videoBlob, { contentDigest: storyContentDigest(story) });
        await openStorybookModal(story, 0, null, { preferMovie: true });
        await new Promise((r) => setTimeout(r, 150));
        const videoVisible = !document.querySelector("#storybook-video")?.classList.contains("hidden");
        const videoLooping = Boolean(document.querySelector("#storybook-video")?.loop);
        const videoMuted = Boolean(document.querySelector("#storybook-video")?.muted);
        const captionVisibleWithoutAudio = !document.querySelector("#storybook-caption")?.classList.contains("hidden");
        const movieModalStatus = document.querySelector("#storybook-status")?.textContent || "";
        closeStorybookModal();

        // Verify movie credits drawer renders Option A packs ($9 / $24 / $49) cleanly with zero overflow
        state.account = { id: "qa-parent", email: "qa-parent@example.com", firstName: "Parent" };
        state.moviePilot = {
          enabled: true,
          invited: false,
          eligible: false,
          unlimited: false,
          canPurchaseCredits: true,
          remainingClips: 0,
          packs: [
            { id: "starter", name: "First Film", priceLabel: "$9", credits: 4, approxFilms: "~1 short film", perFilmLabel: "$9 / film", description: "One complete 4-chapter 1080p bedtime film.", badge: "" },
            { id: "family", name: "Family Movie Night", priceLabel: "$24", credits: 12, approxFilms: "~3 short films", perFilmLabel: "$8 / film", description: "Three family movie nights — save 11%.", badge: "Most popular" },
            { id: "season", name: "Season Pack", priceLabel: "$49", credits: 28, approxFilms: "~7 short films", perFilmLabel: "$7 / film", description: "Seven short films for the season — save 22%.", badge: "Best value" },
          ],
        };
        await renderMoviePilotStudio(story);
        openMovieCreditsDrawer();
        const creditsDrawerVisible = !document.querySelector("#movie-credits-drawer")?.classList.contains("hidden");
        const creditPackCount = document.querySelectorAll("#movie-credits-grid .movie-credit-pack").length;
        const creditPackText = document.querySelector("#movie-credits-grid")?.textContent || "";
        const overflowAfterCredits = document.documentElement.scrollWidth - document.documentElement.clientWidth;
        closeMovieCreditsDrawer();

        // Verify failure notification state + removal on delete
        upsertMovieNotification(story, { status: "failed", completed: 1, total: 2, unread: true });
        const failedLabel = document.querySelector("#notification-list")?.textContent || "";
        removeMovieNotification(story.id);
        const clearedAfterDelete = document.querySelectorAll("[data-movie-notification]").length === 0;
        const notifAriaLabel = document.querySelector("#notification-button")?.getAttribute("aria-label") || "";
        const overflowAfterNotif = document.documentElement.scrollWidth - document.documentElement.clientWidth;

        return {
          ok: true,
          progressVisible,
          progressTitle,
          onLibrary,
          badgeCount,
          toastVisible,
          toastTitle,
          toastHiddenAfterDismiss,
          panelOpen,
          itemCount,
          badgeHiddenAfterOpen,
          returnedToCreate,
          videoVisible,
          videoLooping,
          videoMuted,
          captionVisibleWithoutAudio,
          movieModalStatus,
          failedLabel,
          clearedAfterDelete,
          notifAriaLabel,
          overflowAfterNotif,
          creditsDrawerVisible,
          creditPackCount,
          creditPackText,
          overflowAfterCredits,
        };
      })()`
    );
    assertCheck(
      notificationCheck.ok &&
        notificationCheck.progressVisible &&
        notificationCheck.progressTitle.includes("as a movie"),
      "Movie progress card clearly shows movie generation",
      notificationCheck.progressTitle || notificationCheck.reason
    );
    assertCheck(
      notificationCheck.onLibrary &&
        notificationCheck.toastVisible &&
        notificationCheck.toastHiddenAfterDismiss &&
        notificationCheck.badgeCount === "1",
      "Completion overlay and unread badge appear while browsing another tab and dismiss cleanly",
      `${notificationCheck.toastTitle} (badge=${notificationCheck.badgeCount})`
    );
    assertCheck(
      notificationCheck.videoVisible &&
        notificationCheck.videoLooping &&
        notificationCheck.videoMuted &&
        notificationCheck.captionVisibleWithoutAudio &&
        notificationCheck.movieModalStatus.includes("Animated short film mode"),
      "Watch film opens directly into the muted looping motion-picture video player and keeps story text visible when unnarrated",
      notificationCheck.movieModalStatus
    );
    assertCheck(
      notificationCheck.panelOpen &&
        notificationCheck.itemCount >= 1 &&
        notificationCheck.badgeHiddenAfterOpen &&
        notificationCheck.returnedToCreate &&
        notificationCheck.failedLabel.includes("Needs attention") &&
        notificationCheck.clearedAfterDelete &&
        notificationCheck.notifAriaLabel.startsWith("Notifications") &&
        notificationCheck.overflowAfterNotif <= 1,
      `Notifications menu lists finished/failed films, clears on delete, keeps accessible label, and jumps back with zero overflow at ${viewport.width}px`,
      `items=${notificationCheck.itemCount}, aria=${notificationCheck.notifAriaLabel}, overflow=${notificationCheck.overflowAfterNotif}px`
    );
    assertCheck(
      notificationCheck.creditsDrawerVisible &&
        notificationCheck.creditPackCount === 3 &&
        notificationCheck.creditPackText.includes("$9") &&
        notificationCheck.creditPackText.includes("$24") &&
        notificationCheck.creditPackText.includes("$49") &&
        notificationCheck.overflowAfterCredits <= 1,
      `Movie credit packs drawer renders Option A packs ($9/$24/$49) with zero overflow at ${viewport.width}px`,
      `packs=${notificationCheck.creditPackCount}, overflow=${notificationCheck.overflowAfterCredits}px`
    );

    const learnPlaybackCheck = await evalInPage(
      cdp,
      sessionId,
      `(async () => {
        document.querySelector('[data-view-link="learn"]')?.click();
        for (let i = 0; i < 40; i++) {
          if (document.querySelector('[data-learn-open="learn-math-qa"]')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        const openBtn = document.querySelector('[data-learn-open="learn-math-qa"]');
        if (!openBtn) return { ok: false, reason: "learn card missing" };
        openBtn.click();
        await new Promise((r) => setTimeout(r, 150));
        const video = document.querySelector('#learn-detail-modal video');
        const track = document.querySelector('#learn-detail-modal track[kind="captions"]');
        if (!video) return { ok: false, reason: "learn video element missing" };
        if (video.readyState < 1) {
          await new Promise((resolve) => {
            const done = () => resolve();
            video.addEventListener("loadedmetadata", done, { once: true });
            setTimeout(done, 4000);
          });
        }
        video.muted = true;
        let played = false;
        try {
          await video.play();
          played = !video.paused;
          video.pause();
        } catch {}
        const capSrc = track?.getAttribute("src") || "";
        const capText = capSrc ? await fetch(capSrc).then((r) => (r.ok ? r.text() : "")) : "";
        const overflow = document.documentElement.scrollWidth - window.innerWidth;
        document.querySelector("#learn-detail-close")?.click();
        return {
          ok: true,
          src: video.querySelector("source")?.getAttribute("src") || video.currentSrc || "",
          width: video.videoWidth || 0,
          height: video.videoHeight || 0,
          played,
          capSrc,
          capVtt: /^WEBVTT\\b/.test(capText.trim()) && capText.includes("Tap, tap, glow!"),
          overflow,
        };
      })()`
    );
    assertCheck(
      learnPlaybackCheck.ok &&
        learnPlaybackCheck.src.includes("/api/learn?video=learn-math-qa") &&
        learnPlaybackCheck.width === 1920 &&
        learnPlaybackCheck.height === 1080 &&
        learnPlaybackCheck.played &&
        learnPlaybackCheck.capVtt &&
        learnPlaybackCheck.overflow <= 1,
      `Learn modal plays hosted 1080p video inline with WebVTT captions and zero overflow at ${viewport.width}px`,
      `${learnPlaybackCheck.reason || `${learnPlaybackCheck.width}x${learnPlaybackCheck.height}`}, played=${learnPlaybackCheck.played}, vtt=${learnPlaybackCheck.capVtt}, overflow=${learnPlaybackCheck.overflow}px`
    );
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

async function runEditorialInboxQa(cdp, baseUrl, getEditorialPatchLog) {
  console.log("\nRunning Admin Editorial Inbox one-click Approve & publish QA...");
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  try {
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);
    await cdp.send(
      "Emulation.setDeviceMetricsOverride",
      { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false },
      sessionId
    );
    await cdp.send("Page.navigate", { url: `${baseUrl}/` }, sessionId);
    await evalInPage(
      cdp,
      sessionId,
      `new Promise((resolve) => {
        if (document.readyState === "complete" && location.protocol === "http:") return resolve(true);
        const timer = setInterval(() => {
          if (document.readyState === "complete" && location.protocol === "http:") {
            clearInterval(timer);
            resolve(true);
          }
        }, 50);
      })`
    );
    const check = await evalInPage(
      cdp,
      sessionId,
      `(async () => {
        for (let i = 0; i < 60; i++) {
          const btn = document.querySelector('[data-view-link="factory"]');
          if (btn && !btn.classList.contains("hidden")) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        document.querySelector('[data-view-link="factory"]')?.click();
        for (let i = 0; i < 60; i++) {
          if (document.querySelector('[data-editorial-id="qa-learn-ready"]')) break;
          await new Promise((r) => setTimeout(r, 100));
        }
        const readyCard = document.querySelector('[data-editorial-id="qa-learn-ready"]');
        const nonLearnCard = document.querySelector('[data-editorial-id="qa-non-learn"]');
        if (!readyCard || !nonLearnCard) {
          return {
            ok: false,
            reason:
              "cards missing (navHidden=" +
              document.querySelector('[data-view-link="factory"]')?.classList.contains("hidden") +
              ", status=" +
              (document.querySelector("#editorial-inbox-status")?.textContent || "") +
              ")",
          };
        }
        const nonLearnBtn = nonLearnCard.querySelector('[data-editorial-action="approved"]');
        const nonLearnPublishBtn = nonLearnCard.querySelector('[data-editorial-action="published"]');
        const readyBtn = readyCard.querySelector('[data-editorial-action="published"]');
        if (!nonLearnBtn || nonLearnPublishBtn || !readyBtn) {
          return { ok: false, reason: "button gating mismatch" };
        }
        // Clicking Approve & publish without rubric scores must block, open the rubric drawer, and focus the first score
        readyBtn.click();
        await new Promise((r) => setTimeout(r, 100));
        const blockedStatus = readyCard.querySelector(".editorial-item-status")?.textContent || "";
        const studioOpenAfterBlock = Boolean(readyCard.querySelector(".editorial-learn-studio")?.open);
        const focusedScoreOnBlock = Boolean(document.activeElement?.matches?.("[data-learn-score]"));
        // Scoring 28/35 (all 4s, below 32/35 bar) must also stay blocked
        readyCard.querySelectorAll("[data-learn-score]").forEach((sel) => {
          sel.value = "4";
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        });
        readyBtn.click();
        await new Promise((r) => setTimeout(r, 100));
        // Score all 7 rubric fields (5/5 = 35/35) and click Approve & publish in one click
        readyCard.querySelectorAll("[data-learn-score]").forEach((sel) => {
          sel.value = "5";
          sel.dispatchEvent(new Event("change", { bubbles: true }));
        });
        readyBtn.click();
        await new Promise((r) => setTimeout(r, 250));
        return {
          ok: true,
          nonLearnLabel: nonLearnBtn.textContent.trim(),
          readyLabel: readyBtn.textContent.trim(),
          blockedStatus,
          studioOpenAfterBlock,
          focusedScoreOnBlock,
        };
      })()`
    );
    const patches = getEditorialPatchLog();
    assertCheck(
      check.ok &&
        check.nonLearnLabel === "Approve" &&
        check.readyLabel === "Approve & publish" &&
        check.blockedStatus.includes("32/35") &&
        check.studioOpenAfterBlock &&
        check.focusedScoreOnBlock &&
        patches.length === 1 &&
        patches[0].id === "qa-learn-ready" &&
        patches[0].status === "published" &&
        patches[0].qualityReview?.scores?.accuracy === 5,
      "Editorial Inbox gates incomplete items to Approve, blocks unreviewed Learn publishing, and publishes scored Learn items in one click",
      `reason=${check.reason || "none"}, nonLearn=${check.nonLearnLabel}, ready=${check.readyLabel}, studioOpened=${check.studioOpenAfterBlock}, patches=${patches.length}`
    );
  } finally {
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
}

async function main() {
  const chromeBin = findChromeBinary();
  const { server, baseUrl, setAdminMode, getEditorialPatchLog } = await startLocalServer();
  const { proc, wsUrl, userDataDir } = await launchHeadlessChrome(chromeBin);
  const cdp = await CdpClient.connect(wsUrl);
  try {
    await runParentJourneyAtViewport(cdp, baseUrl, { width: 1280, height: 900 });
    await runParentJourneyAtViewport(cdp, baseUrl, { width: 390, height: 844 });
    setAdminMode(true);
    await runEditorialInboxQa(cdp, baseUrl, getEditorialPatchLog);
    console.log("\nALL PARENT GOLDEN-PATH QA CHECKS PASSED.");
  } finally {
    cdp.close();
    proc.kill("SIGTERM");
    await new Promise((resolve) => {
      proc.once("exit", resolve);
      setTimeout(resolve, 1000);
    });
    server.close();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // ignore tmp cleanup race
    }
  }
}

main().catch((err) => {
  console.error(err?.message || err);
  process.exit(1);
});
