import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { createHash } from "node:crypto";
import {
  ALLOWED_AGES,
  ALLOWED_LEARNING_FOCUSES,
  buildIllustrationPrompt,
  buildStoryChapterPrompt,
  buildStoryPrompt,
  buildStorySpreads,
  demoStory,
  issueApprovalToken,
  normalizeLearningFocus,
  openrouterIllustration,
  parseModelJsonObject,
  sanitizeLearningGuide,
  sanitizeStyleAnchorReference,
  storyDigest,
} from "../netlify/lib/storybox.mjs";
import { sanitizeCloudStory } from "../netlify/lib/cloud-library.mjs";
import {
  computeEditorialCounts,
  deleteEditorialInboxItem,
  getEditorialFeedback,
  getEditorialInboxThumbnail,
  listEditorialInboxItems,
  sanitizeArtProvenance,
  sanitizeEditorialPatch,
  sanitizeEditorialSubmission,
  sanitizeHttpsUrl,
  updateEditorialInboxItem,
  upsertEditorialInboxItem,
  validateEditorialApproval,
  verifyDirectorBearerToken,
} from "../netlify/lib/editorial-inbox.mjs";
import {
  MOVIE_CLIP_DURATION_SECONDS,
  MOVIE_MODEL,
  buildMovieClipPrompt,
  getMoviePilotAccess,
  isInvitedMovieUser,
  isUnlimitedMovieUser,
  issueIllustrationToken,
  issueMovieJobToken,
  refundMoviePilotClip,
  reserveMoviePilotClip,
  selectHybridMovieShots,
  validateFrameDataUrl,
  verifyIllustrationToken,
  verifyMovieJobToken,
} from "../netlify/lib/movie-pilot.mjs";
import movieClipHandler from "../netlify/functions/movie-clip.mjs";
import illustrateChapter from "../netlify/functions/illustrate-chapter.mjs";
import narrateStory from "../netlify/functions/narrate.mjs";
import pilotMetrics, {
  ALLOWED_PILOT_EVENTS,
  MAX_FEEDBACK_NOTE_LENGTH,
  containsFeedbackPii,
  conversionRate,
  hashVisitorId,
  normalizeFeedbackSentiment,
  readDashboardData,
  recordFeedbackNote,
  recordMetricEvent,
  sanitizeFeedbackNote,
} from "../netlify/functions/pilot-metrics.mjs";

test("one-to-two-year-old stories use toddler-safe rhythm and simple language guidance", () => {
  assert.equal(ALLOWED_AGES.has("1-2"), true);
  const prompt = buildStoryPrompt({
    nickname: "",
    age: "1-2",
    interests: "a yellow duck and bath bubbles",
    characters: "a small duck",
    lesson: "feeling safe at bedtime",
    mood: "cozy and sleepy",
    minutes: 3,
    targetWords: 390,
  });
  assert.match(prompt, /simple concrete words and sentences under 10 words/);
  assert.match(prompt, /Repeat one warm refrain/);
  assert.match(prompt, /Avoid suspense, separation, villains/);
});

test("editorial inbox accepts broad educational content from birth onward and sanitizes delivery metadata", () => {
  const item = sanitizeEditorialSubmission({
    id: "math-patterns-001",
    title: "  The   Pattern Parade\u0000 ",
    contentType: "math-adventure",
    ageBand: "0-12m",
    learningGoal: "Notice repeating sound and color patterns.",
    qualityScore: 94,
    qualityRubric: "Story craft 24/25; learning clarity 24/25; visual continuity 23/25; accessibility 23/25.",
    hook: "A calm first pattern film for babies and parents.",
    videoUrl: "https://cdn.example.com/pattern-parade.mp4",
    sessionUrl: "https://app.devin.ai/sessions/director-run",
    status: "published",
  });
  assert.equal(item.id, "math-patterns-001");
  assert.equal(item.title, "The Pattern Parade");
  assert.equal(item.contentType, "math-adventure");
  assert.equal(item.ageBand, "0-12m");
  assert.equal(item.qualityScore, 94);
  assert.match(item.qualityRubric, /learning clarity/);
  assert.equal(item.status, "inbox");
  const unscored = sanitizeEditorialSubmission(
    {
      id: item.id,
      title: item.title,
      qualityRubric: item.qualityRubric,
      qualityScore: null,
    },
    { ...item, qualityScore: null }
  );
  assert.equal(unscored.qualityScore, null);
  assert.equal(sanitizeHttpsUrl("javascript:alert(1)"), "");
  assert.throws(
    () => sanitizeEditorialSubmission({ title: "Unaged lesson" }),
    /valid age band/
  );
  assert.throws(
    () => sanitizeEditorialSubmission({ title: "Unsafe", videoUrl: "http://example.com/video.mp4" }),
    /https/
  );

  const revised = sanitizeEditorialPatch(
    { status: "revisions", rating: 3, editorNote: "Slow down the middle section." },
    item
  );
  assert.equal(revised.status, "revisions");
  assert.equal(revised.rating, 3);
  assert.equal(revised.editorNote, "Slow down the middle section.");
  assert.throws(() => sanitizeEditorialPatch({ rating: 6 }, item), /between 1 and 5/);
  assert.deepEqual(computeEditorialCounts([item, revised]), {
    all: 2,
    inbox: 1,
    approved: 0,
    revisions: 1,
    published: 0,
    archived: 0,
  });
});

test("editorial thumbnails require provenance and stay out of list responses", async () => {
  const records = new Map();
  const store = {
    async get(key) {
      return structuredClone(records.get(key) ?? null);
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async delete(key) {
      records.delete(key);
    },
  };
  const tinyPng = `data:image/png;base64,${Buffer.from("thumbnail").toString("base64")}`;
  const videoHash = "a".repeat(64);
  const captionsHash = "b".repeat(64);
  assert.equal(sanitizeArtProvenance({ model: "x", prompt: "", sourceRecord: "manifest.json" }), null);
  await assert.rejects(
    () =>
      upsertEditorialInboxItem(
        { id: "missing-provenance", title: "Missing provenance", ageBand: "6-7", thumbnailDataUrl: tinyPng },
        { store }
      ),
    /requires provenance/
  );
  await upsertEditorialInboxItem(
    {
      id: "pattern-film",
      title: "Pattern Film",
      contentType: "story-film",
      ageBand: "6-7",
      learningGoal: "Notice repeating sound and visual patterns.",
      qualityRubric: "Developmental fit 25/25; craft 25/25; safety 25/25; accessibility 25/25.",
      thumbnailDataUrl: tinyPng,
      artProvenance: {
        model: "google/gemini-image",
        prompt: "A calm watercolor pattern parade.",
        sourceRecord: "factory/output/pattern-film/manifest.json",
        contentHash: createHash("sha256").update(tinyPng).digest("hex"),
        license: "original-storybox",
        generationSettings: "Model defaults; 16:9 watercolor; no reference artist.",
        rightsRecord: "factory/output/pattern-film/manifest.json",
        containsChildPhoto: false,
        livingArtistImitation: false,
        thirdPartyFranchise: false,
      },
      sceneProvenance: {
        model: "google/gemini-image",
        prompt: "Series-wide original watercolor scene direction.",
        sourceRecord: `https://cdn.example.com/scene-${"9".repeat(16)}.json`,
        contentHash: "9".repeat(64),
        license: "original-storybox",
        generationSettings: "16:9 watercolor; no reference artist.",
        rightsRecord: "factory/output/pattern-film/rights.json",
        containsChildPhoto: false,
        livingArtistImitation: false,
        thirdPartyFranchise: false,
      },
      videoUrl: `https://cdn.example.com/pattern-${videoHash.slice(0, 16)}.mp4`,
      captionsUrl: `https://cdn.example.com/pattern-${captionsHash.slice(0, 16)}.srt`,
      mediaIntegrity: {
        videoSha256: videoHash,
        captionsSha256: captionsHash,
      },
    },
    { store }
  );
  const listed = await listEditorialInboxItems({ store, gitItems: [] });
  assert.equal(listed.items.length, 1);
  assert.equal("thumbnailDataUrl" in listed.items[0], false);
  assert.equal(listed.items[0].thumbnailUrl, "/api/editorial-inbox?thumbnail=pattern-film");
  const thumbnail = await getEditorialInboxThumbnail("pattern-film", { store, gitItems: [] });
  assert.equal(thumbnail.contentType, "image/png");
  assert.equal(thumbnail.body.toString(), "thumbnail");

  const reviewed = await updateEditorialInboxItem(
    "pattern-film",
    {
      revisionId: listed.items[0].revisionId,
      status: "approved",
      rating: 5,
      editorNote: "Ship it.",
      trustClearances: { moderation: true, rights: true, provider: true },
    },
    { store, gitItems: [] }
  );
  assert.equal(reviewed.item.status, "approved");
  assert.equal(reviewed.item.rating, 5);
  await upsertEditorialInboxItem(
    {
      id: "pattern-film",
      title: "Pattern Film, revised",
      hook: "A clearer opening.",
    },
    { store, gitItems: [] }
  );
  const afterRevision = await listEditorialInboxItems({ store, gitItems: [] });
  assert.equal(afterRevision.items[0].title, "Pattern Film, revised");
  assert.equal(afterRevision.items[0].status, "inbox");
  assert.equal(afterRevision.items[0].editorNote, "");
  assert.match(afterRevision.items[0].videoUrl, new RegExp(videoHash.slice(0, 16)));
  const captionsOnlyUpdate = sanitizeEditorialSubmission(
    {
      id: afterRevision.items[0].id,
      title: afterRevision.items[0].title,
      mediaIntegrity: { captionsSha256: "f".repeat(64) },
    },
    afterRevision.items[0]
  );
  assert.equal(captionsOnlyUpdate.mediaIntegrity.videoSha256, videoHash);
  assert.equal(captionsOnlyUpdate.mediaIntegrity.captionsSha256, "f".repeat(64));
  records.set(`deletion/pattern-film/${afterRevision.items[0].revisionId}`, {
    revisionId: afterRevision.items[0].revisionId,
    deletedAt: new Date().toISOString(),
  });
  assert.equal(await getEditorialInboxThumbnail("pattern-film", { store, gitItems: [] }), null);
  assert.equal(await getEditorialFeedback("pattern-film", { store, gitItems: [] }), null);
  assert.equal(
    await updateEditorialInboxItem(
      "pattern-film",
      {
        revisionId: afterRevision.items[0].revisionId,
        status: "revisions",
      },
      { store, gitItems: [] }
    ),
    null
  );

  const capacityIds = Array.from({ length: 120 }, (_, index) => `existing-${index}`);
  records.set("items-index", capacityIds);
  capacityIds.forEach((id, index) => {
    records.set(`item/${id}`, {
      id,
      title: `Existing ${index}`,
      revisionId: `revision-${index}`,
      createdAt: new Date(index).toISOString(),
      updatedAt: new Date(index).toISOString(),
    });
  });
  await assert.rejects(
    () => upsertEditorialInboxItem({ id: "overflow", title: "Overflow", ageBand: "6-7" }, { store, gitItems: [] }),
    /Inbox is full/
  );
  await assert.rejects(
    () => upsertEditorialInboxItem({ id: "invalid", title: "" }, { store, gitItems: [] }),
    /title is required/
  );
  await assert.rejects(
    () => upsertEditorialInboxItem({ id: "replacement", title: "Replacement", ageBand: "6-7" }, { store, gitItems: [] }),
    /Remove an archived/
  );
  records.set("review/existing-0/revision-0", {
    revisionId: "revision-0",
    status: "archived",
  });
  await assert.rejects(
    () =>
      deleteEditorialInboxItem("existing-0", {
        revisionId: "stale-revision",
        store,
        gitItems: [],
      }),
    /newer Director revision/
  );
  await deleteEditorialInboxItem("existing-0", {
    revisionId: "revision-0",
    store,
    gitItems: [],
  });
  assert.equal(records.has("item/existing-0"), true);
  assert.equal(records.has("deletion/existing-0/revision-0"), true);
  await assert.doesNotReject(() =>
    upsertEditorialInboxItem({ id: "replacement", title: "Replacement", ageBand: "6-7" }, { store, gitItems: [] })
  );
  await assert.rejects(
    () => upsertEditorialInboxItem({ id: "existing-0", title: "Reactivated", ageBand: "6-7" }, { store, gitItems: [] }),
    /Inbox is full/
  );
});

test("editorial approval requires inspectable deliverables and captions for films", () => {
  const cleared = { moderation: true, rights: true, provider: true };
  const videoHash = "c".repeat(64);
  const captionsHash = "d".repeat(64);
  const deliverableHash = "e".repeat(64);
  const deliverableArtProvenance = {
    model: "Storybox human editorial",
    prompt: "Original diagrams and typography for this lesson.",
    sourceRecord: "factory/lesson-visual-record.json",
    contentHash: deliverableHash,
    license: "original-storybox",
    generationSettings: "Human-reviewed vector layout.",
    rightsRecord: "factory/lesson-rights.json",
    containsChildPhoto: false,
    livingArtistImitation: false,
    thirdPartyFranchise: false,
  };
  const sceneProvenance = {
    model: "google/gemini-image",
    prompt: "Original watercolor scenes.",
    sourceRecord: `https://cdn.example.com/scene-${"8".repeat(16)}.json`,
    contentHash: "8".repeat(64),
    license: "original-storybox",
    generationSettings: "16:9 watercolor; no artist imitation.",
    rightsRecord: "factory/rights.json",
    containsChildPhoto: false,
    livingArtistImitation: false,
    thirdPartyFranchise: false,
  };
  const learningCriteria = {
    learningGoal: "Compare quantities and describe repeating patterns aloud.",
    qualityRubric: "Accuracy 25/25; developmental fit 25/25; craft 25/25; accessibility 25/25.",
  };
  assert.throws(
    () =>
      validateEditorialApproval(
        {
          contentType: "story-film",
          videoUrl: `https://cdn.example.com/video-${videoHash.slice(0, 16)}.mp4`,
          captionsUrl: `https://cdn.example.com/video-${captionsHash.slice(0, 16)}.srt`,
          mediaIntegrity: { videoSha256: videoHash, captionsSha256: captionsHash },
          sceneProvenance,
        },
        "approved",
        cleared
      ),
    /learning goal and quality rubric/
  );
  assert.throws(
    () => validateEditorialApproval({ contentType: "story-film", ...learningCriteria }, "approved", cleared),
    /video is required/
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        { contentType: "story-film", ...learningCriteria, videoUrl: "https://cdn.example.com/video.mp4" },
        "published",
        cleared
      ),
    /Captions are required/
  );
  assert.doesNotThrow(() =>
    validateEditorialApproval(
      {
        contentType: "story-film",
        ...learningCriteria,
        videoUrl: `https://cdn.example.com/video-${videoHash.slice(0, 16)}.mp4`,
        captionsUrl: `https://cdn.example.com/video-${captionsHash.slice(0, 16)}.srt`,
        mediaIntegrity: { videoSha256: videoHash, captionsSha256: captionsHash },
        sceneProvenance,
      },
      "approved",
      cleared
    )
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        {
          contentType: "story-film",
          ...learningCriteria,
          videoUrl: `https://cdn.example.com/video-${videoHash.slice(0, 16)}.mp4`,
          captionsUrl: `https://cdn.example.com/video-${captionsHash.slice(0, 16)}.srt`,
          mediaIntegrity: { videoSha256: videoHash, captionsSha256: captionsHash },
          sceneProvenance: {
            ...sceneProvenance,
            sourceRecord: "factory/scene-manifest.json",
          },
        },
        "approved",
        cleared
      ),
    /content-addressed source manifest/
  );
  assert.throws(
    () => validateEditorialApproval({ contentType: "lesson", ...learningCriteria }, "approved", cleared),
    /reviewable deliverable/
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        { contentType: "lesson", ...learningCriteria, deliverableUrl: "https://cdn.example.com/lesson.pdf" },
        "approved",
        cleared
      ),
    /content-addressed/
  );
  assert.doesNotThrow(() =>
    validateEditorialApproval(
      {
        contentType: "lesson",
        ...learningCriteria,
        deliverableUrl: `https://cdn.example.com/lesson-${deliverableHash.slice(0, 16)}.pdf`,
        mediaIntegrity: { deliverableSha256: deliverableHash },
        deliverableArtProvenance,
      },
      "approved",
      cleared
    )
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        {
          contentType: "lesson",
          ...learningCriteria,
          deliverableUrl: `https://cdn.example.com/lesson-${deliverableHash.slice(0, 16)}.pdf`,
          mediaIntegrity: { deliverableSha256: deliverableHash },
        },
        "approved",
        cleared
      ),
    /Visual provenance/
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        {
          contentType: "lesson",
          ...learningCriteria,
          videoUrl: `https://cdn.example.com/lesson-${videoHash.slice(0, 16)}.mp4`,
          mediaIntegrity: { videoSha256: videoHash },
        },
        "approved",
        cleared
      ),
    /Captions are required/
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        {
          contentType: "lesson",
          ...learningCriteria,
          videoUrl: `https://cdn.example.com/lesson-${videoHash.slice(0, 16)}.mp4`,
          captionsUrl: `https://cdn.example.com/lesson-${captionsHash.slice(0, 16)}.srt`,
          deliverableUrl: `https://cdn.example.com/lesson-${deliverableHash.slice(0, 16)}.pdf`,
          mediaIntegrity: {
            videoSha256: videoHash,
            captionsSha256: captionsHash,
            deliverableSha256: deliverableHash,
          },
          sceneProvenance,
        },
        "approved",
        cleared
      ),
    /Visual provenance/
  );
  assert.throws(
    () =>
      validateEditorialApproval(
        {
          contentType: "story-film",
          ...learningCriteria,
          videoUrl: `https://cdn.example.com/video-${videoHash.slice(0, 16)}.mp4`,
          captionsUrl: `https://cdn.example.com/video-${captionsHash.slice(0, 16)}.srt`,
          mediaIntegrity: { videoSha256: videoHash, captionsSha256: captionsHash },
          sceneProvenance,
        },
        "approved",
        { moderation: true, rights: false, provider: true }
      ),
    /clearances are required/
  );
  const originalFilm = sanitizeEditorialSubmission({
    id: "replacement-film",
    submissionId: "cut-one",
    title: "Replacement Film",
    ageBand: "6-7",
    contentType: "story-film",
    videoUrl: `https://cdn.example.com/video-${videoHash.slice(0, 16)}.mp4`,
    captionsUrl: `https://cdn.example.com/video-${captionsHash.slice(0, 16)}.srt`,
    mediaIntegrity: { videoSha256: videoHash, captionsSha256: captionsHash },
    sceneProvenance,
  });
  const relocatedFilm = sanitizeEditorialSubmission(
    {
      id: "replacement-film",
      submissionId: "cut-two",
      title: "Replacement Film",
      videoUrl: `https://backup.example.com/video-${videoHash.slice(0, 16)}.mp4`,
      mediaIntegrity: { videoSha256: videoHash },
    },
    originalFilm
  );
  assert.deepEqual(relocatedFilm.sceneProvenance, originalFilm.sceneProvenance);
  const replacementFilm = sanitizeEditorialSubmission(
    {
      id: "replacement-film",
      submissionId: "cut-two",
      title: "Replacement Film",
      videoUrl: `https://cdn.example.com/video-${"f".repeat(16)}.mp4`,
      mediaIntegrity: { videoSha256: "f".repeat(64) },
    },
    originalFilm
  );
  assert.equal(replacementFilm.sceneProvenance, null);
});

test("editorial reviews are revision-bound and Director feedback exposes only the review receipt", async () => {
  const records = new Map();
  const store = {
    async get(key) {
      return structuredClone(records.get(key) ?? null);
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async delete(key) {
      records.delete(key);
    },
  };
  const created = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      title: "Revision One",
      contentType: "lesson",
      ageBand: "6-7",
      deliverableUrl: "https://cdn.example.com/lesson.pdf",
    },
    { store }
  );
  const idempotent = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      submissionId: "run-one",
      title: "Revision One",
      contentType: "lesson",
      deliverableUrl: "https://cdn.example.com/lesson.pdf",
    },
    { store }
  );
  const idempotentRetry = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      submissionId: "run-one",
      title: "Revision One",
      contentType: "lesson",
      deliverableUrl: "https://cdn.example.com/lesson.pdf",
    },
    { store }
  );
  assert.equal(idempotent.revisionId, undefined);
  assert.equal(idempotent.item.revisionId, idempotentRetry.item.revisionId);
  await assert.rejects(
    () =>
      deleteEditorialInboxItem("revision-bound", {
        revisionId: idempotentRetry.item.revisionId,
        store,
      }),
    /Only archived/
  );
  await assert.rejects(
    () =>
      updateEditorialInboxItem(
        "revision-bound",
        { revisionId: "stale", status: "revisions", editorNote: "Try again." },
        { store }
      ),
    /newer Director revision/
  );
  await updateEditorialInboxItem(
    "revision-bound",
    {
      revisionId: idempotentRetry.item.revisionId,
      status: "revisions",
      editorNote: "Make the example more concrete.",
    },
    { store }
  );
  const feedback = await getEditorialFeedback("revision-bound", { store });
  assert.deepEqual(Object.keys(feedback).sort(), [
    "editorNote",
    "id",
    "rating",
    "reviewedAt",
    "revisionId",
    "status",
  ]);
  assert.equal(feedback.status, "revisions");
  assert.equal(feedback.editorNote, "Make the example more concrete.");
  assert.equal("videoUrl" in feedback, false);
  const reviewedRetry = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      submissionId: "run-one",
      title: "Revision One",
      contentType: "lesson",
      deliverableUrl: "https://cdn.example.com/lesson.pdf",
    },
    { store }
  );
  assert.equal(reviewedRetry.item.revisionId, idempotentRetry.item.revisionId);
  assert.equal(reviewedRetry.item.status, "revisions");
  assert.equal(reviewedRetry.item.editorNote, "Make the example more concrete.");
  const changedSameSubmission = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      submissionId: "run-one",
      title: "Changed content",
      contentType: "lesson",
      deliverableUrl: "https://cdn.example.com/lesson.pdf",
    },
    { store }
  );
  assert.notEqual(changedSameSubmission.item.revisionId, idempotentRetry.item.revisionId);
  assert.equal(changedSameSubmission.item.status, "inbox");

  const second = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      title: "Revision Two",
      contentType: "lesson",
      deliverableUrl: "https://cdn.example.com/lesson-v2.pdf",
    },
    { store }
  );
  records.set(`review/revision-bound/${created.item.revisionId}`, {
    revisionId: created.item.revisionId,
    status: "approved",
    rating: 5,
    editorNote: "Old approval",
  });
  const current = await listEditorialInboxItems({ store });
  assert.equal(current.items[0].revisionId, second.item.revisionId);
  assert.equal(current.items[0].status, "inbox");
  assert.equal(current.items[0].editorNote, "");

  const reverted = await upsertEditorialInboxItem(
    {
      id: "revision-bound",
      title: "Revision One",
      contentType: "lesson",
      deliverableUrl: "https://cdn.example.com/lesson.pdf",
    },
    { store }
  );
  assert.notEqual(reverted.item.revisionId, created.item.revisionId);
  const revertedList = await listEditorialInboxItems({ store });
  assert.equal(revertedList.items[0].status, "inbox");
});

test("director Editorial Inbox submissions require an exact bearer secret", () => {
  const request = (token) => ({
    headers: new Headers(token ? { Authorization: `Bearer ${token}` } : {}),
  });
  assert.equal(verifyDirectorBearerToken(request("correct-director-token"), "correct-director-token"), true);
  assert.equal(verifyDirectorBearerToken(request("wrong-director-token"), "correct-director-token"), false);
  assert.equal(verifyDirectorBearerToken(request("correct-director-token"), "short"), false);
});

test("admin Educational Studio exposes a reviewable Editorial Inbox without public publishing", () => {
  const htmlSource = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const appSource = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const endpointSource = fs.readFileSync(
    new URL("../netlify/functions/editorial-inbox.mjs", import.meta.url),
    "utf8"
  );
  const submitSource = fs.readFileSync(
    new URL("../scripts/submit_editorial_inbox.py", import.meta.url),
    "utf8"
  );
  const factorySource = fs.readFileSync(
    new URL("../scripts/build_youtube_episode.py", import.meta.url),
    "utf8"
  );
  assert.match(htmlSource, /id="editorial-inbox-list"/);
  assert.match(htmlSource, /data-editorial-filter="inbox"/);
  assert.match(htmlSource, /educational media from birth onward/);
  assert.match(appSource, /Math adventure/);
  assert.match(appSource, /What would make this exceptional\?/);
  assert.match(appSource, /data-editorial-action="published"/);
  assert.match(appSource, /data-editorial-action="approved"/);
  assert.match(appSource, /Approve &amp; publish/);
  assert.match(appSource, /hasLearnMetadata/);
  assert.match(appSource, /Score all 7 Storybox quality rubric criteria/);
  assert.match(appSource, /data-editorial-action="revisions"/);
  assert.doesNotMatch(appSource, /data-editorial-action="publish-now"/);
  assert.match(appSource, /Director preflight/);
  assert.match(appSource, /Review captions/);
  assert.match(appSource, /item\.videoUrl === `\/api\/editorial-inbox\?video=/);
  assert.match(appSource, /item\.captionsUrl === `\/api\/editorial-inbox\?captions=/);
  assert.match(appSource, /Trust clearance/);
  assert.match(appSource, /item\.qualityRubric \|\|/);
  assert.match(appSource, /event\.key !== "ArrowRight"/);
  assert.match(appSource, /revisionId: card\.dataset\.editorialRevision/);
  assert.match(appSource, /data-editorial-delete/);
  assert.match(appSource, /aria-pressed=/);
  assert.match(appSource, /isContentAddressedHttpsUrl/);
  assert.match(appSource, /Scene generation settings:/);
  assert.match(appSource, /renderEditorialProvenanceSource/);
  assert.match(appSource, /deliverableArtBound/);
  assert.match(appSource, /captureEditorialDraft/);
  assert.match(appSource, /restoreEditorialDrafts/);
  assert.match(endpointSource, /verifyDirectorBearerToken/);
  assert.match(endpointSource, /isYouTubeFactoryAdmin/);
  assert.match(endpointSource, /allowDirectorToken = method === "POST"/);
  assert.match(endpointSource, /access\.mode !== "director"/);
  assert.match(submitSource, /endpoint\.scheme != "https"/);
  assert.match(submitSource, /--art-source-record/);
  assert.match(submitSource, /--check-feedback/);
  assert.match(submitSource, /--confirm-no-child-photo/);
  assert.match(submitSource, /--scene-provenance-file/);
  assert.match(submitSource, /--scene-manifest-url/);
  assert.match(submitSource, /--deliverable-art-provenance-file/);
  assert.match(submitSource, /scene_record\["scene_provenance"\]/);
  assert.match(submitSource, /factory scene manifest does not match the submitted video/);
  assert.match(submitSource, /deliverable art provenance does not match the submitted deliverable/);
  assert.match(submitSource, /--submission-id requires --id/);
  assert.match(submitSource, /default=None/);
  assert.match(factorySource, /"scene_assets": scene_assets/);
  assert.match(factorySource, /"scene_provenance": \{/);
  assert.match(factorySource, /"video_sha256": file_sha256\(final_video\)/);
  assert.match(factorySource, /"generation": json\.loads/);
});

test("approval starts missing media automatically and generation uses branded book art", () => {
  const appSource = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const htmlSource = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  assert.match(htmlSource, /Approve story &amp; create book/);
  assert.match(htmlSource, /class="story-making-book"/);
  assert.match(htmlSource, /src="\/art\/s6-bedtime-story\.webp"/);
  assert.match(appSource, /function startApprovedStoryMedia\(story\)/);
  assert.match(appSource, /if \(createAudio\) \$\("#narrate-button"\)\.click\(\)/);
  assert.match(appSource, /if \(createIllustrations\) \$\("#illustrate-button"\)\.click\(\)/);
});

test("buildIllustrationPrompt uses only parent-approved story text and child-safe rules", () => {
  const prompt = buildIllustrationPrompt({
    title: "Pippa and the Lantern",
    chapters: [
      {
        title: "The Garden Gate",
        text: "Pippa wore her mustard knit sweater and blue boots beside a small brown fox.",
      },
      {
        title: "The Mossy Bridge",
        text: "Pippa stepped gently onto the mossy bridge while fireflies danced overhead.",
      },
    ],
    chapterIndex: 1,
    visualBible: "Pippa always wears a mustard knit sweater and blue boots beside a small brown fox.",
  });

  assert.match(prompt, /mustard knit sweater/i);
  assert.match(prompt, /chapter 2 of 2/i);
  assert.match(prompt, /no text/i);
  assert.match(prompt, /cold-press watercolor/i);
  assert.match(prompt, /parent-approved visual continuity guide/i);
});

test("model JSON parser tolerates explanatory wrapper text", () => {
  const result = parseModelJsonObject('Here is the review: {"safe":true,"original":true} Thanks.');
  assert.deepEqual(result, { safe: true, original: true });
});

test("sanitizeCloudStory preserves a bounded visual_bible", () => {
  const sanitized = sanitizeCloudStory(
    {
      id: "story-visual-1",
      title: "Lantern Walk",
      summary: "A gentle walk.",
      visual_bible: "A".repeat(800),
      chapters: [{ title: "One", text: "Hello forest." }],
    },
    { approved: true, hasAudio: false }
  );

  assert.equal(sanitized.visual_bible.length, 600);
});

test("story approval digest binds the parent-reviewed visual guide", () => {
  const chapters = [{ title: "One", text: "A fox crossed a mossy bridge." }];
  const first = storyDigest("Lantern Walk", chapters, "Fox wears a blue scarf.");
  const second = storyDigest("Lantern Walk", chapters, "Fox wears a red scarf.");

  assert.notEqual(first, second);
});

test("illustrate-chapter requires parent approval and a valid chapter index", async () => {
  const chapters = [
    { title: "Chapter One", text: "A fox found a shiny acorn." },
    { title: "Chapter Two", text: "The fox shared it with an owl." },
  ];

  const missingApproval = await illustrateChapter(
    new Request("https://storybox.example/api/illustrate-chapter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "The Acorn",
        chapters,
        chapter_index: 0,
      }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(missingApproval.status, 403);

  const token = issueApprovalToken(
    storyDigest("The Acorn", chapters),
    Math.floor(Date.now() / 1000)
  );
  const badIndex = await illustrateChapter(
    new Request("https://storybox.example/api/illustrate-chapter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "The Acorn",
        chapters,
        chapter_index: 9,
        approval_token: token,
      }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(badIndex.status, 400);
});

test("pilot-metrics enforces same-origin and event allowlist", async () => {
  assert.ok(ALLOWED_PILOT_EVENTS.has("story_created"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("storybook_illustrated"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("video_interest_yes"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("landing_visit"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("create_opened"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("story_submitted"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("seven_day_return"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("onboarding_recipe_used"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("generation_failed"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("story_feedback_positive"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("story_feedback_negative"));

  const crossOrigin = await pilotMetrics(
    new Request("https://storybox.example/api/pilot-metrics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ event: "story_created" }),
    })
  );
  assert.equal(crossOrigin.status, 403);

  const badEvent = await pilotMetrics(
    new Request("https://storybox.example/api/pilot-metrics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://storybox.example",
      },
      body: JSON.stringify({ event: "child_name_leak" }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(badEvent.status, 400);

  const duplicateVote = await pilotMetrics(
    new Request("https://storybox.example/api/pilot-metrics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://storybox.example",
        Cookie: "storybox-video-vote=1",
      },
      body: JSON.stringify({ event: "video_interest_yes" }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(duplicateVote.status, 200);
  const dupBody = await duplicateVote.json();
  assert.equal(dupBody.alreadyCounted, true);

  assert.equal(conversionRate(5, 0), 0);
  assert.equal(conversionRate(1, 3), 33.3);
  assert.equal(conversionRate(25, 100), 25);

  const rawVisitor = "550e8400-e29b-41d4-a716-446655440000";
  const hashedVisitor = hashVisitorId(rawVisitor);
  assert.match(hashedVisitor, /^[a-f0-9]{64}$/);
  assert.notEqual(hashedVisitor, rawVisitor);
  assert.equal(hashedVisitor, hashVisitorId(rawVisitor));

  const prevClientId = process.env.WORKOS_CLIENT_ID;
  const prevApiKey = process.env.WORKOS_API_KEY;
  const prevCookieSecret = process.env.WORKOS_COOKIE_PASSWORD;
  try {
    delete process.env.WORKOS_CLIENT_ID;
    delete process.env.WORKOS_API_KEY;
    delete process.env.WORKOS_COOKIE_PASSWORD;
    const authDisabledRes = await pilotMetrics(
      new Request("https://storybox.example/api/pilot-metrics", { method: "GET" })
    );
    assert.equal(authDisabledRes.status, 503);

    process.env.WORKOS_CLIENT_ID = "client_test_123";
    process.env.WORKOS_API_KEY = "sk_test_123";
    process.env.WORKOS_COOKIE_PASSWORD = "a".repeat(32);
    const unauthDashboardRes = await pilotMetrics(
      new Request("https://storybox.example/api/pilot-metrics", { method: "GET" })
    );
    assert.equal(unauthDashboardRes.status, 401);
  } finally {
    if (prevClientId === undefined) delete process.env.WORKOS_CLIENT_ID;
    else process.env.WORKOS_CLIENT_ID = prevClientId;
    if (prevApiKey === undefined) delete process.env.WORKOS_API_KEY;
    else process.env.WORKOS_API_KEY = prevApiKey;
    if (prevCookieSecret === undefined) delete process.env.WORKOS_COOKIE_PASSWORD;
    else process.env.WORKOS_COOKIE_PASSWORD = prevCookieSecret;
  }

  // Real-data funnel recording, CAS concurrency, rollback on write failure, and dashboard read
  const blobs = new Map();
  let version = 0;
  let failKeyOnce = null;
  const memStore = {
    async get(key) {
      return blobs.has(key) ? structuredClone(blobs.get(key).data) : null;
    },
    async getWithMetadata(key) {
      if (!blobs.has(key)) return null;
      const entry = blobs.get(key);
      return { data: structuredClone(entry.data), etag: entry.etag, metadata: {} };
    },
    async set(key, value, opts = {}) {
      if (opts.onlyIfNew && blobs.has(key)) return { modified: false };
      if (opts.onlyIfMatch && blobs.get(key)?.etag !== opts.onlyIfMatch) return { modified: false };
      const etag = `v${++version}`;
      blobs.set(key, { data: value, etag });
      return { modified: true, etag };
    },
    async setJSON(key, value, opts = {}) {
      if (failKeyOnce === key) {
        failKeyOnce = null;
        throw new Error("Simulated write outage");
      }
      return this.set(key, structuredClone(value), opts);
    },
    async delete(key) {
      blobs.delete(key);
    },
  };

  const day = new Date("2026-12-27T12:00:00.000Z");
  const visitorA = "550e8400-e29b-41d4-a716-446655440001";
  const visitorB = "550e8400-e29b-41d4-a716-446655440002";
  await Promise.all([
    recordMetricEvent(memStore, "landing_visit", visitorA, day),
    recordMetricEvent(memStore, "landing_visit", visitorB, day),
  ]);
  // Repeat visit from visitorA should increment totals but not unique visits
  await recordMetricEvent(memStore, "landing_visit", visitorA, day);
  await recordMetricEvent(memStore, "story_created", visitorA, day);

  // If unique/totals write fails after marking visitorB, rollback lets retry succeed
  failKeyOnce = "unique/totals";
  await assert.rejects(() => recordMetricEvent(memStore, "story_approved", visitorB, day));
  await recordMetricEvent(memStore, "story_approved", visitorB, day);

  const dashboard = await readDashboardData(memStore, day);
  assert.equal(dashboard.totals.landing_visit, 3);
  assert.equal(dashboard.unique.landing_visit, 2);
  assert.equal(dashboard.unique.story_created, 1);
  assert.equal(dashboard.unique.story_approved, 1);
  assert.equal(dashboard.conversions.visitToStory, 50);
  assert.equal(dashboard.conversions.visitToApproval, 50);

  await recordMetricEvent(memStore, "story_feedback_positive", visitorA, day);
  assert.equal((await readDashboardData(memStore, day)).totals.story_feedback_positive, 1);

  // Server-side visitor markers must be domain-separated per event and per day
  const markerKeys = [...blobs.keys()].filter((k) => k.startsWith("unique/landing_visit/") || k.startsWith("unique/story_created/") || k.startsWith("daily-unique/"));
  const markerHashes = markerKeys.map((k) => k.split("/").pop());
  assert.equal(new Set(markerHashes).size, markerHashes.length);

  // Storage read failure must reject instead of returning empty funnel data
  const brokenStore = {
    async get() {
      throw new Error("Blob store unavailable");
    },
  };
  await assert.rejects(() => readDashboardData(brokenStore, day));
});

test("first-story onboarding, recovery, feedback, and accessibility controls are present", () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../static/styles.css", import.meta.url), "utf8");

  assert.match(html, /class="skip-link"/);
  assert.match(html, /data-story-spark="moon"/);
  assert.match(html, /id="generation-progress" role="progressbar"/);
  assert.match(html, /id="generation-recovery"/);
  assert.match(html, /data-story-feedback="positive"/);
  assert.match(app, /function applyFirstStorySpark/);
  assert.match(app, /trackPilotEvent\("generation_failed"\)/);
  assert.match(app, /JSON\.stringify\(\{\s*event:\s*`story_feedback_\$\{feedback\}`\s*\}\)/);
  assert.doesNotMatch(
    app,
    /startWritingStudio\(\);\s*if \(state\.currentStory\) invalidateApproval/
  );
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /button:focus-visible/);
});

test("buildStorySpreads splits chapters into 2-3 balanced scenes capped at 12", () => {
  const chapters = [
    {
      title: "Morning Gate",
      text: "Pippa tied her yellow scarf tight. Bramble barked softly by the gate. They stepped onto the dewy trail together. The oak trees glowed in early sunlight.",
    },
    {
      title: "Stream Crossing",
      text: "A silver stream wound between mossy stones. Pippa folded a tiny red paper boat. Bramble splashed happily near the shallow edge. The boat sailed under a fern bridge.",
    },
    {
      title: "Lantern Glade",
      text: "Fireflies drifted across a quiet glade. A sleepy owl blinked from an oak branch. Pippa shared an apple slice with Bramble. Warm amber light filled the twilight.",
    },
    {
      title: "Cozy Home",
      text: "They walked back along the garden path. The kitchen window shone like a lantern. Pippa tucked her boots neatly by the door. Bramble curled up on the quilt.",
    },
  ];
  const spreads = buildStorySpreads(chapters);
  assert.ok(spreads.length >= 8 && spreads.length <= 12);
  assert.equal(spreads[0].index, 0);
  assert.equal(spreads[0].total, spreads.length);
  assert.equal(spreads[spreads.length - 1].chapterIndex, 3);
  assert.ok(spreads.every((spread) => spread.text.length > 0));

  const prompt = buildIllustrationPrompt({
    title: "Pippa's Walk",
    chapters,
    spreadIndex: 2,
    visualBible: "Pippa wears a yellow scarf beside Bramble.",
  });
  assert.match(prompt, /Scene 3 of/);
  assert.match(prompt, /Stream Crossing/);
});

test("illustrate-chapter validates spread_index bounds", async () => {
  const chapters = [
    { title: "One", text: "First sentence. Second sentence." },
    { title: "Two", text: "Third sentence. Fourth sentence." },
  ];
  const token = issueApprovalToken(
    storyDigest("Spread Test", chapters),
    Math.floor(Date.now() / 1000)
  );
  const badSpread = await illustrateChapter(
    new Request("https://storybox.example/api/illustrate-chapter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Spread Test",
        chapters,
        spread_index: 99,
        approval_token: token,
      }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(badSpread.status, 400);
});

test("buildStorySpreads handles quoted dialogue and title abbreviations without mid-name breaks", () => {
  const chapters = [
    {
      title: "Tea with Mr. Badger",
      text: '"Look at that glow!" said Pippa. Mr. Badger smiled warmly by the door. "Shall we follow the lantern?" he asked. Together they stepped into the garden.',
    },
  ];
  const spreads = buildStorySpreads(chapters);
  assert.equal(spreads.length, 2);
  assert.ok(!spreads[0].text.endsWith("Mr."));
  assert.match(spreads[0].text, /Mr\. Badger/);
});

test("narrate validates chapter_index bounds when narrating per chapter", async () => {
  const chapters = [
    { title: "One", text: "Hello forest." },
    { title: "Two", text: "Goodnight moon." },
  ];
  const token = issueApprovalToken(
    storyDigest("Bedtime Tale", chapters),
    Math.floor(Date.now() / 1000)
  );
  const badChapter = await narrateStory(
    new Request("https://storybox.example/api/narrate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: "Bedtime Tale",
        chapters,
        voice: "Charon",
        approval_token: token,
        chapter_index: 5,
      }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(badChapter.status, 400);
});

function loadWavHelpers() {
  const source = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const start = source.indexOf("function parseWavBuffer(");
  const end = source.indexOf("function trackPilotEvent(");
  assert.ok(start > 0 && end > start);
  const context = { Blob, ArrayBuffer, DataView, Uint8Array, Math, Error, String };
  vm.runInNewContext(source.slice(start, end), context);
  return { parseWavBuffer: context.parseWavBuffer, stitchWavBuffers: context.stitchWavBuffers };
}

function makeTestWav(pcmBytes, sampleRate = 24000, channels = 1, bitsPerSample = 16) {
  const blockAlign = (channels * bitsPerSample) / 8;
  const buffer = new ArrayBuffer(44 + pcmBytes.length);
  const view = new DataView(buffer);
  const writeTag = (pos, str) => {
    for (let i = 0; i < 4; i += 1) view.setUint8(pos + i, str.charCodeAt(i));
  };
  writeTag(0, "RIFF");
  view.setUint32(4, 36 + pcmBytes.length, true);
  writeTag(8, "WAVE");
  writeTag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeTag(36, "data");
  view.setUint32(40, pcmBytes.length, true);
  new Uint8Array(buffer, 44).set(pcmBytes);
  return buffer;
}

test("stitchWavBuffers combines chapter WAVs with pause and exact chapterStarts", async () => {
  const { parseWavBuffer, stitchWavBuffers } = loadWavHelpers();
  const sampleRate = 24000;
  const oneSecondPcm = new Uint8Array(sampleRate * 2).fill(7);
  const halfSecondPcm = new Uint8Array(sampleRate).fill(3);
  const { blob, chapterStarts } = stitchWavBuffers(
    [makeTestWav(oneSecondPcm, sampleRate), makeTestWav(halfSecondPcm, sampleRate)],
    0.5
  );
  assert.deepEqual(Array.from(chapterStarts), [0, 1.5]);
  const stitched = parseWavBuffer(await blob.arrayBuffer());
  assert.equal(stitched.fmt.sampleRate, sampleRate);
  assert.equal(stitched.pcm.byteLength, oneSecondPcm.length + sampleRate + halfSecondPcm.length);
});

test("parseWavBuffer rejects truncated WAV data and stitchWavBuffers rejects format mismatch", () => {
  const { parseWavBuffer, stitchWavBuffers } = loadWavHelpers();
  const valid = makeTestWav(new Uint8Array(4800), 24000);
  const truncated = valid.slice(0, 100);
  assert.throws(() => parseWavBuffer(truncated), /truncated/i);

  const otherRate = makeTestWav(new Uint8Array(4800), 16000);
  assert.throws(() => stitchWavBuffers([valid, otherRate]), /formats did not match/i);
});

test("sanitizeCloudStory preserves valid chapterAudioStarts and drops malformed timing", () => {
  const story = sanitizeCloudStory({
    id: "story-timing-1",
    title: "Starlight Boat",
    chapters: [
      { title: "One", text: "First." },
      { title: "Two", text: "Second." },
    ],
    chapterAudioStarts: [0, 42.5],
  });
  assert.deepEqual(story.chapterAudioStarts, [0, 42.5]);

  const badTiming = sanitizeCloudStory({
    id: "story-timing-2",
    title: "Starlight Boat",
    chapters: [
      { title: "One", text: "First." },
      { title: "Two", text: "Second." },
    ],
    chapterAudioStarts: [10, 5],
  });
  assert.equal(badTiming.chapterAudioStarts, undefined);
});

test("isUnlimitedMovieUser grants unlimited access only to verified kllyjsn@gmail.com", () => {
  assert.equal(isUnlimitedMovieUser({ id: "u1", email: "kllyjsn@gmail.com", emailVerified: true }), true);
  assert.equal(isUnlimitedMovieUser({ id: "u1", email: "  KLLYJSN@GMAIL.COM ", emailVerified: true }), true);
  assert.equal(isUnlimitedMovieUser({ id: "u1", email: "kllyjsn@gmail.com", emailVerified: false }), false);
  assert.equal(isUnlimitedMovieUser({ id: "u2", email: "parent@example.com", emailVerified: true }), false);
  assert.equal(isUnlimitedMovieUser(null), false);
});

test("movie pilot enforces invite-only allowlist, atomic quota, single refund per job, and unlimited kllyjsn@gmail.com", async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  const prevInvited = process.env.MOVIE_PILOT_INVITED_EMAILS;
  const prevEnv = process.env.NODE_ENV;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.MOVIE_PILOT_INVITED_EMAILS = "friend@example.com";
  process.env.NODE_ENV = "test";
  try {
    const guest = await getMoviePilotAccess(null);
    assert.equal(guest.eligible, false);
    assert.equal(guest.requiresSignIn, true);
    assert.equal(guest.model, MOVIE_MODEL);

    const uninvitedUser = { id: "user-uninvited", email: "random@example.com", emailVerified: true };
    assert.equal(isInvitedMovieUser(uninvitedUser), false);
    const uninvitedAccess = await getMoviePilotAccess(uninvitedUser);
    assert.equal(uninvitedAccess.invited, false);
    assert.equal(uninvitedAccess.eligible, false);
    const uninvitedReserve = await reserveMoviePilotClip(uninvitedUser);
    assert.equal(uninvitedReserve.allowed, false);

    const unlimitedUser = { id: "user-jason-test", email: "kllyjsn@gmail.com", emailVerified: true };
    const unlimitedAccess = await getMoviePilotAccess(unlimitedUser);
    assert.equal(unlimitedAccess.unlimited, true);
    assert.equal(unlimitedAccess.eligible, true);
    assert.equal(unlimitedAccess.remainingClips, null);
    for (let i = 0; i < 6; i += 1) {
      const res = await reserveMoviePilotClip(unlimitedUser);
      assert.equal(res.allowed, true);
      assert.equal(res.unlimited, true);
    }

    const invitedUser = { id: `user-invited-${Date.now()}`, email: "friend@example.com", emailVerified: true };
    assert.equal(isInvitedMovieUser(invitedUser), true);
    const initial = await getMoviePilotAccess(invitedUser);
    assert.equal(initial.invited, true);
    assert.equal(initial.unlimited, false);
    assert.equal(initial.eligible, true);
    assert.equal(initial.remainingClips, 4);

    // Parallel reservation test: 5 concurrent calls for 4 slots must allow exactly 4
    const parallel = await Promise.all(
      Array.from({ length: 5 }, () => reserveMoviePilotClip(invitedUser))
    );
    assert.equal(parallel.filter((r) => r.allowed).length, 4);
    assert.equal(parallel.filter((r) => !r.allowed).length, 1);

    // Idempotent refund per jobId: calling refund twice for the same failed job only refunds once
    const firstRefund = await refundMoviePilotClip(invitedUser, "job-fail-1", "free");
    assert.equal(firstRefund.refunded, true);
    assert.equal(firstRefund.remainingClips, 1);
    const secondRefund = await refundMoviePilotClip(invitedUser, "job-fail-1", "free");
    assert.equal(secondRefund.refunded, false);
    assert.equal(secondRefund.remainingClips, 1);
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
    if (prevInvited === undefined) delete process.env.MOVIE_PILOT_INVITED_EMAILS;
    else process.env.MOVIE_PILOT_INVITED_EMAILS = prevInvited;
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test("issueIllustrationToken binds storyDigest, spreadIndex, and exact image bytes", () => {
  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "test";
  try {
    const bytes = Buffer.from("fake-watercolor-png-bytes-1234567890");
    const token = issueIllustrationToken({
      storyDigest: "digest-abc",
      spreadIndex: 2,
      imageBytes: bytes,
      issuedAt: 1000,
    });
    assert.equal(
      verifyIllustrationToken({
        token,
        storyDigest: "digest-abc",
        spreadIndex: 2,
        imageBytes: bytes,
        nowSeconds: 1100,
      }),
      true
    );
    assert.equal(
      verifyIllustrationToken({
        token,
        storyDigest: "digest-abc",
        spreadIndex: 3,
        imageBytes: bytes,
        nowSeconds: 1100,
      }),
      false
    );
    assert.equal(
      verifyIllustrationToken({
        token,
        storyDigest: "digest-abc",
        spreadIndex: 2,
        imageBytes: Buffer.from("different-image-bytes"),
        nowSeconds: 1100,
      }),
      false
    );
  } finally {
    if (prevEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevEnv;
  }
});

test("selectHybridMovieShots picks one hero spread per chapter (~40% mix)", () => {
  const spreads = Array.from({ length: 8 }, (_, idx) => ({
    index: idx,
    chapterIndex: Math.floor(idx / 2),
    chapterTitle: `Ch ${Math.floor(idx / 2) + 1}`,
    text: "Warm lantern light by the quiet pond.",
  }));
  const shots = selectHybridMovieShots(spreads);
  assert.deepEqual(shots, [0, 2, 4]);
});

test("issueMovieJobToken binds userId, pollingUrl, and TTL securely", () => {
  const pollingUrl = "https://openrouter.ai/api/v1/videos/gen-vid-123";
  const token = issueMovieJobToken({
    userId: "user-1",
    jobId: "gen-vid-123",
    pollingUrl,
    bucket: "free",
    issuedAt: 1000,
  });
  const ok = verifyMovieJobToken(token, "user-1", 1100);
  assert.equal(ok?.jobId, "gen-vid-123");
  assert.equal(ok?.pollingUrl, pollingUrl);
  assert.equal(ok?.bucket, "free");
  assert.equal(verifyMovieJobToken(token, "user-2", 1100), null);
  assert.equal(verifyMovieJobToken(token, "user-1", 1000 + 3600)?.jobId, "gen-vid-123");
  assert.equal(verifyMovieJobToken(token, "user-1", 1000 + 60 * 60 * 24 + 60), null);
  assert.equal(verifyMovieJobToken(`${token}tampered`, "user-1", 1100), null);

  const ssrfToken = issueMovieJobToken({
    userId: "user-1",
    jobId: "gen-vid-evil",
    pollingUrl: "https://evil.example.com/api/v1/videos/gen-vid-evil",
    issuedAt: 1000,
  });
  assert.equal(verifyMovieJobToken(ssrfToken, "user-1", 1100), null);
});

test("validateFrameDataUrl and buildMovieClipPrompt enforce safe inputs", () => {
  const pngData = `data:image/png;base64,${Buffer.alloc(256, 1).toString("base64")}`;
  assert.equal(validateFrameDataUrl(pngData).startsWith("data:image/png;base64,"), true);
  assert.throws(() => validateFrameDataUrl("https://example.com/img.png"), /approved watercolor/i);
  assert.throws(() => validateFrameDataUrl("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="), /Unsupported/i);

  const prompt = buildMovieClipPrompt({
    title: "The Red Paper Boat",
    chapters: [{ title: "Morning Kitchen", text: "Pippa folded a red paper boat while Bramble wagged his tail." }],
    spreadIndex: 0,
    visualBible: "Pippa wears an ochre beanie and sage cardigan.",
  });
  assert.match(prompt, /watercolor/i);
  assert.match(prompt, /No text, letters/i);
});

test("movie-clip handler rejects unauthenticated callers with 401", async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  try {
    const postRes = await movieClipHandler(
      new Request("https://storybox-studio.netlify.app/api/movie-clip", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      })
    );
    assert.equal(postRes.status, 401);

    const getRes = await movieClipHandler(
      new Request("https://storybox-studio.netlify.app/api/movie-clip?job_token=abc", {
        method: "GET",
      })
    );
    assert.equal(getRes.status, 401);
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test("getMoviePilotAccess exposes 3, 5, 8, and 10 minute movie lengths only to verified kllyjsn@gmail.com", async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  const prevInvited = process.env.MOVIE_PILOT_INVITED_EMAILS;
  process.env.OPENROUTER_API_KEY = "test-key";
  process.env.MOVIE_PILOT_INVITED_EMAILS = "invited@example.com";
  try {
    const unlimitedAccess = await getMoviePilotAccess({
      id: "user_kllyjsn_lengths",
      email: "kllyjsn@gmail.com",
      emailVerified: true,
    });
    assert.equal(unlimitedAccess.unlimited, true);
    assert.deepEqual(unlimitedAccess.allowedMovieLengths, [3, 5, 8, 10]);

    const invitedAccess = await getMoviePilotAccess({
      id: "user_invited_lengths",
      email: "invited@example.com",
      emailVerified: true,
    });
    assert.equal(invitedAccess.unlimited, false);
    assert.deepEqual(invitedAccess.allowedMovieLengths, []);

    const guestAccess = await getMoviePilotAccess(null);
    assert.deepEqual(guestAccess.allowedMovieLengths, []);
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
    if (prevInvited === undefined) delete process.env.MOVIE_PILOT_INVITED_EMAILS;
    else process.env.MOVIE_PILOT_INVITED_EMAILS = prevInvited;
  }
});

test("sanitizeCloudStory preserves valid movieTargetMinutes (3, 5, 8, 10) and drops invalid lengths", () => {
  const base = {
    id: "story-lengths-1",
    title: "The Moon Garden",
    summary: "A gentle garden adventure.",
    chapters: [{ title: "Chapter 1", text: "Milo planted starlight seeds." }],
  };
  for (const minutes of [3, 5, 8, 10]) {
    const saved = sanitizeCloudStory({ ...base, movieTargetMinutes: minutes }, { approved: true });
    assert.equal(saved.movieTargetMinutes, minutes);
  }
  const invalid = sanitizeCloudStory({ ...base, movieTargetMinutes: 99 }, { approved: true });
  assert.equal(invalid.movieTargetMinutes, undefined);
});

test("Short films default to 8-second 1080p Veo 3.1 Fast clips with scene-specific director prompts and bounded parent directorNotes", () => {
  assert.equal(MOVIE_MODEL, "google/veo-3.1-fast");
  assert.equal(MOVIE_CLIP_DURATION_SECONDS, 8);
  const prompt = buildMovieClipPrompt({
    title: "Pippa and the Lantern",
    chapters: [
      {
        title: "Twilight Creek",
        text: "Pippa watched her red paper boat drift under the willow tree while fireflies glowed.",
      },
    ],
    spreadIndex: 0,
    visualBible: "Pippa in mustard sweater and blue boots.",
    directorNotes: "Warmer lantern glow and gentler river ripples " + "x".repeat(400),
  });
  assert.match(prompt, /8-second storybook motion/);
  assert.match(prompt, /Camera:/);
  assert.match(prompt, /Atmosphere & physics:/);
  assert.match(prompt, /strictly NO spoken dialogue/i);
  assert.match(prompt, /Parent direction for this revision: Warmer lantern glow and gentler river ripples/);
  assert.match(prompt, /Strictly wholesome and child-safe/);
  assert.ok(prompt.length < 2200);

  assert.throws(
    () =>
      buildMovieClipPrompt({
        title: "Pippa and the Lantern",
        chapters: [{ title: "Twilight Creek", text: "Pippa walked by the creek." }],
        spreadIndex: 0,
        directorNotes: "Show our house at 123 Maple Street or email parent@example.com",
      }),
    /remove addresses, emails, phone numbers, or links/i
  );

  assert.throws(
    () =>
      buildMovieClipPrompt({
        title: "Pippa and the Lantern",
        chapters: [{ title: "Twilight Creek", text: "Pippa walked by the creek." }],
        spreadIndex: 0,
        directorNotes: "paint 123 maple street in the background",
      }),
    /remove addresses, emails, phone numbers, or links/i
  );

  const safeRoadPrompt = buildMovieClipPrompt({
    title: "Pippa and the Lantern",
    chapters: [{ title: "Twilight Creek", text: "Pippa walked by the creek." }],
    spreadIndex: 0,
    directorNotes: "Show 12 foxes crossing the road slowly",
  });
  assert.match(safeRoadPrompt, /Show 12 foxes crossing the road slowly/);
});

test("StoryboxCinema infers story moods and builds deterministic particle fields", () => {
  const code = fs.readFileSync(new URL("../static/cinema-engine.js", import.meta.url), "utf8");
  const sandbox = { module: { exports: {} }, globalThis: {} };
  vm.runInNewContext(code, sandbox);
  const cinema = sandbox.module.exports;

  assert.equal(cinema.inferStoryMood({ title: "Goodnight Moon Lantern" }).id, "lullaby");
  assert.equal(cinema.inferStoryMood({ title: "The Snowy Mountain Sled" }).id, "winter");
  assert.equal(cinema.inferStoryMood({ title: "Sail the Red Paper Boat" }).id, "adventure");
  assert.equal(cinema.inferStoryMood({ title: "Pippa in the Sunny Garden" }).id, "meadow");

  const particles = cinema.createParticleField("lullaby", 20);
  assert.equal(particles.length, 20);
  assert.ok(particles.every((p) => p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1));

  // Verify multi-shot living watercolor frame settles cleanly to full frame before a scene bridge
  const drawCalls = [];
  const fakeCtx = {
    globalAlpha: 1,
    save() {},
    restore() {},
    translate() {},
    fillRect() {},
    createRadialGradient() {
      return { addColorStop() {} };
    },
    drawImage(_src, dx, dy, dw, dh) {
      drawCalls.push({ dx, dy, dw, dh });
    },
  };
  cinema.drawLivingWatercolorFrame(fakeCtx, 1280, 720, { mock: true }, 1, 0, 1, {
    durationSec: 24,
    settleToFullFrame: true,
  });
  assert.equal(drawCalls.length, 1);
  assert.ok(Math.abs(drawCalls[0].dx) < 0.01 && Math.abs(drawCalls[0].dy) < 0.01);
  assert.ok(Math.abs(drawCalls[0].dw - 1280) < 0.01 && Math.abs(drawCalls[0].dh - 720) < 0.01);

  let prevAlpha = -1;
  let nextAlpha = -1;
  cinema.drawSceneTransition(
    fakeCtx,
    1280,
    720,
    (a) => {
      prevAlpha = a;
    },
    (a) => {
      nextAlpha = a;
    },
    0.5,
    1
  );
  assert.ok(prevAlpha > 0 && prevAlpha < 1);
  assert.ok(nextAlpha > 0 && nextAlpha < 1);
});

test("buildMovieClipPrompt generates non-looping scene-to-scene transition prompts when bridging", async () => {
  const bridgePrompt = buildMovieClipPrompt({
    title: "Pippa and the Lantern",
    chapters: [
      { title: "Twilight Creek", text: "Pippa launched her paper boat onto the quiet creek." },
      { title: "Willow Bridge", text: "Bramble waited under the mossy stone bridge with a lantern." },
    ],
    spreadIndex: 0,
    visualBible: "Pippa in mustard sweater; Bramble with mossy scarf.",
    bridgeToNextScene: true,
  });
  assert.match(bridgePrompt, /Transition smoothly over 8 seconds from Scene 1 \(Twilight Creek\) into Scene 2 \(Willow Bridge\)/);
  assert.match(bridgePrompt, /without looping or sudden cuts/i);
  assert.match(bridgePrompt, /Flowing naturally into the next scene: Bramble waited/);
  assert.match(bridgePrompt, /Camera:/);
  assert.doesNotMatch(bridgePrompt, /Soundscape:/);

  const { MOVIE_GENERATE_AUDIO } = await import("../netlify/lib/movie-pilot.mjs");
  assert.equal(MOVIE_GENERATE_AUDIO, false);

  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  assert.match(app, /canvas\.width = 1920;\s*canvas\.height = 1080;/);
  assert.match(app, /canvas\.captureStream\(30\)/);
  assert.match(app, /videoBitsPerSecond: 10_000_000/);
  assert.match(app, /audioBitsPerSecond: 192_000/);
  assert.doesNotMatch(app, /video\.muted = false/);
  assert.doesNotMatch(app, /createMediaElementSource\(vid\)/);

  const storybox = fs.readFileSync(new URL("../netlify/lib/storybox.mjs", import.meta.url), "utf8");
  assert.match(storybox, /Narrate in clear, natural British English, reading the exact approved story text aloud/);
  assert.match(storybox, /Narrate in clear, natural English, reading the exact approved story text aloud/);
});

test("YouTube Factory admin access is strictly restricted to kllyjsn@gmail.com", async () => {
  const {
    isYouTubeFactoryAdmin,
    getFactorySeriesCatalog,
    buildStudioPresetForEpisode,
  } = await import("../netlify/lib/youtube-factory.mjs");

  assert.equal(isYouTubeFactoryAdmin({ email: "kllyjsn@gmail.com" }), true);
  assert.equal(isYouTubeFactoryAdmin({ email: " KLLYJSN@GMAIL.COM " }), true);
  assert.equal(isYouTubeFactoryAdmin({ email: "other@example.com" }), false);
  assert.equal(isYouTubeFactoryAdmin(null), false);

  const catalog = getFactorySeriesCatalog();
  assert.equal(catalog.episodes.length, 5);
  assert.equal(catalog.targetMinutes, 10);

  const preset = buildStudioPresetForEpisode("ep01-red-paper-boat");
  assert.equal(preset.minutes, 10);
  assert.equal(preset.age, "6-7");
  assert.equal(preset.nickname, "Pippa");
  assert.ok(preset.interests.length <= 240);
  assert.match(preset.interests, /Twilight Lantern Pond & Bedtime Home/);
  assert.equal(buildStudioPresetForEpisode("unknown-ep"), null);
});

test("Characters library sanitizes inputs, builds original portrait prompts, and composes bounded visual guides", async () => {
  const {
    sanitizeCharacter,
    buildCharacterPortraitPrompt,
    composeCharactersVisualBible,
    composeCharactersPromptSummary,
  } = await import("../netlify/lib/characters.mjs");

  const pippa = sanitizeCharacter({
    id: "char-pippa-1",
    name: "  Pippa  ",
    role: "Child hero",
    appearance: "Six-year-old girl with curly chestnut hair and rosy cheeks",
    outfit: "Ochre beanie and sage cardigan",
    palette: "Honey gold and moss green",
    personality: "Curious and kind",
    hasPortrait: true,
  });
  assert.equal(pippa.name, "Pippa");
  assert.equal(pippa.role, "Child hero");
  assert.equal(pippa.hasPortrait, true);

  assert.throws(() => sanitizeCharacter({ id: "bad id!", name: "Pippa", appearance: "Curly hair" }), /valid character ID/i);
  assert.throws(() => sanitizeCharacter({ id: "char-2", name: "", appearance: "Curly hair" }), /name/i);
  assert.throws(() => sanitizeCharacter({ id: "char-3", name: "Bramble", appearance: "" }), /looks like/i);

  const portraitPrompt = buildCharacterPortraitPrompt(pippa);
  assert.match(portraitPrompt, /Pippa \(child hero\)/);
  assert.match(portraitPrompt, /Ochre beanie and sage cardigan/);
  assert.match(portraitPrompt, /No text, letters/i);

  const bramble = sanitizeCharacter({
    id: "char-bramble-1",
    name: "Bramble",
    role: "Animal companion",
    appearance: "Scruffy warm-brown terrier puppy",
    outfit: "Red neckerchief",
    personality: "Loyal and bouncy",
  });
  const guide = composeCharactersVisualBible([pippa, bramble]);
  assert.ok(guide.length <= 600);
  assert.match(guide, /Pippa/);
  assert.match(guide, /Bramble/);
  assert.match(guide, /Red neckerchief/);

  const summary = composeCharactersPromptSummary([pippa, bramble], "a shy lantern owl");
  assert.ok(summary.length <= 180);
  assert.match(summary, /Pippa \(Curious and kind\)/);
  assert.match(summary, /a shy lantern owl/);

  const longCast = [1, 2, 3, 4].map((n) =>
    sanitizeCharacter({
      id: `char-long-${n}`,
      name: `Hero${n}`,
      role: "Child hero",
      appearance: "A wonderfully detailed storybook character with rosy cheeks, warm expressive eyes, and soft curly hair",
      outfit: "Hand-knitted golden sweater, bright scarf, sturdy boots, and a satchel",
      palette: "Warm ochre, sage green, twilight blue, cream paper",
      personality: "Thoughtful, curious, brave, gentle, and inventive",
      hasPortrait: true,
      portraitStale: n === 1,
      portraitModel: "google/gemini-2.5-flash-image",
      portraitGeneratedAt: "2026-12-27T11:30:00.000Z",
    })
  );
  assert.equal(longCast[0].portraitStale, true);
  assert.equal(longCast[0].portraitModel, "google/gemini-2.5-flash-image");

  const multiBible = composeCharactersVisualBible(longCast);
  assert.ok(multiBible.length <= 600);
  for (const n of [1, 2, 3, 4]) {
    assert.match(multiBible, new RegExp(`Hero${n}`));
  }
  const multiSummary = composeCharactersPromptSummary(longCast, "moonlit fireflies");
  assert.ok(multiSummary.length <= 180);
  for (const n of [1, 2, 3, 4]) {
    assert.match(multiSummary, new RegExp(`Hero${n}`));
  }
  assert.match(multiSummary, /moonlit/);

  const { default: portraitHandler } = await import("../netlify/functions/character-portrait.mjs");
  const unauthReq = new Request("https://storybox-studio.netlify.app/api/character-portrait", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://storybox-studio.netlify.app",
    },
    body: JSON.stringify({ character: pippa }),
  });
  const unauthRes = await portraitHandler(unauthReq, {});
  assert.equal(unauthRes.status, 401);

  assert.throws(
    () =>
      sanitizeCharacter({
        id: "char-pii-1",
        name: "Pippa",
        appearance: "Goes to Oakridge Elementary School",
      }),
    /school names/i
  );
  assert.throws(
    () =>
      sanitizeCharacter({
        id: "char-pii-2",
        name: "Pippa",
        appearance: "Lives at 421 Maple Street",
      }),
    /addresses/i
  );
  const preschoolHero = sanitizeCharacter({
    id: "char-luna-1",
    name: "Luna",
    appearance: "Preschool-age girl who is too young for preschool with freckles and curly hair",
    portraitUrl: "/art/characters/pippa.webp",
  });
  assert.equal(preschoolHero.name, "Luna");
  assert.equal(preschoolHero.portraitUrl, "/art/characters/pippa.webp");
  assert.equal(preschoolHero.hasPortrait, true);
  const badUrlChar = sanitizeCharacter({
    id: "char-bad-url",
    name: "Milo",
    appearance: "Red fox kit in a striped scarf",
    portraitUrl: "https://evil.example.com/fox.png",
  });
  assert.equal(badUrlChar.portraitUrl, "");
  const shortCastLongExtra = composeCharactersPromptSummary(
    [pippa],
    "a tiny silver clockwork mouse who collects fallen autumn leaves by the quiet creek"
  );
  assert.match(shortCastLongExtra, /quiet creek/);
  const fourStarters = [
    {
      name: "Pippa",
      role: "Child hero",
      appearance: "6yo girl, curly chestnut hair, rosy cheeks",
      outfit: "ochre beanie, sage cardigan, overalls, brass compass",
      palette: "honey gold & moss",
    },
    {
      name: "Bramble",
      role: "Animal companion",
      appearance: "scruffy brown terrier puppy, floppy ears",
      outfit: "terracotta-red neckerchief",
      palette: "warm brown & terracotta",
    },
    {
      name: "Barnaby",
      role: "Wise guide",
      appearance: "round speckled tawny owl",
      outfit: "brass spectacles, blue scarf, glowing lantern",
      palette: "twilight blue & amber",
    },
    {
      name: "Milo",
      role: "Playful sidekick",
      appearance: "little russet fox kit, cream-tipped tail",
      outfit: "green-striped scarf, rolled treasure map",
      palette: "autumn russet & pine",
    },
  ];
  const fourStarterGuide = composeCharactersVisualBible(fourStarters);
  assert.ok(fourStarterGuide.length <= 600);
  assert.match(fourStarterGuide, /terracotta-red neckerchief/i);
  assert.match(fourStarterGuide, /honey gold & moss/i);
  assert.match(fourStarterGuide, /twilight blue & amber/i);
  assert.match(fourStarterGuide, /autumn russet & pine/i);
});
test("Visual Character Lock, Story Series sequels, and cloud metadata sanitize safely", async () => {
  const { sanitizeCharacterReferences, sanitizeSeriesContext, buildStoryPrompt } = await import(
    "../netlify/lib/storybox.mjs"
  );
  const { sanitizeCloudStory } = await import("../netlify/lib/cloud-library.mjs");

  const validRefs = sanitizeCharacterReferences([
    { name: "Pippa", image_data_url: "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=" },
    { name: "Evil", image_data_url: "https://evil.example.com/pic.png" },
    { name: "BadSvg", image_data_url: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
  ]);
  assert.equal(validRefs.length, 1);
  assert.equal(validRefs[0].name, "Pippa");

  const seq = sanitizeSeriesContext({
    series_title: "Pippa & Bramble",
    part_number: 2,
    prior_title: "The Red Paper Boat",
    prior_summary: "Pippa and Bramble sailed a paper boat down Willow Creek.",
    prior_visual_bible: "Pippa in yellow beanie; Bramble in red bandana.",
  });
  assert.equal(seq.partNumber, 2);
  const sequelPrompt = buildStoryPrompt({
    nickname: "Milo",
    age: "4-5",
    interests: "treehouse lantern",
    characters: "Pippa and Bramble",
    lesson: "teamwork",
    mood: "gentle adventure",
    minutes: 5,
    targetWords: 650,
    seriesContext: seq,
  });
  assert.match(sequelPrompt, /Part 2 of "Pippa & Bramble"/);
  assert.match(sequelPrompt, /The Red Paper Boat/);

  const cloudStory = sanitizeCloudStory({
    id: "story-seq-2",
    title: "The Lantern Treehouse",
    summary: "Part 2 in the twilight woods.",
    chapters: [{ title: "Chapter 1", text: "Pippa climbed up the wooden ladder." }],
    characterIds: ["starter-pippa", "starter-bramble"],
    seriesId: "story-seq-1",
    seriesTitle: "Pippa & Bramble",
    partNumber: 2,
  });
  assert.deepEqual(cloudStory.characterIds, ["starter-pippa", "starter-bramble"]);
  assert.equal(cloudStory.seriesId, "story-seq-1");
  assert.equal(cloudStory.partNumber, 2);
});

test("My Stories renders playful visual covers with approved artwork and a title-card fallback", () => {
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../static/styles.css", import.meta.url), "utf8");

  assert.match(app, /class="library-cover library-cover-tone-/);
  assert.match(app, /length > 52 \? " is-long" : ""/);
  assert.match(app, /A Storybox story/);
  assert.match(app, /const coverTone = getLibraryCoverTone\(story\)/);
  assert.match(app, /hash = \(hash \* 31 \+ character\.codePointAt\(0\)\) >>> 0/);
  assert.match(app, /story\.hasIllustrations !== true/);
  assert.match(app, /getLocalIllustration\(story\.id, 0, layout\)/);
  assert.match(app, /await artwork\.decode\(\)/);
  assert.match(app, /Artwork couldn’t be opened/);
  assert.match(app, /Promise\.all\(\[coverLoads, audioLoads\]\)/);
  assert.match(app, /libraryCoverUrls\.add\(url\)/);
  assert.match(app, /libraryCoverUrls\.forEach\(\(url\) => URL\.revokeObjectURL\(url\)\)/);
  assert.match(css, /\.library-cover\.has-art img/);
  assert.match(css, /\.library-cover-art-title/);
  assert.match(css, /\.library-cover-art-title \{[^}]*background: rgb\(28 22 17 \/ 68%\)/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(css, /\.library-cover\.is-long strong/);
  assert.match(css, /\.library-cover\.has-art\.is-long \.library-cover-art-title/);
  assert.match(css, /min-height: 300px/);
  assert.match(css, /-webkit-line-clamp: unset/);
  assert.match(css, /-webkit-line-clamp: 6/);
  assert.match(css, /\.library-card h2 \{[^}]*overflow-wrap: anywhere/);
  assert.match(css, /\.library-cover\.has-art img \{ object-fit: contain/);
});

test("StoryboxBookReader splits read-along sentences cleanly, computes timings, and builds XSS-safe printable book HTML", async () => {
  await import("../static/book-reader.js");
  const reader = globalThis.StoryboxBookReader;

  const sentences = reader.splitReadAlongSentences(
    'Mr. Barnaby smiled. "Look at the red boat!" Pippa cheered. Did Bramble splash? Yes!'
  );
  assert.equal(sentences.length, 5);
  assert.equal(sentences[0], "Mr. Barnaby smiled.");
  assert.equal(sentences[1], '"Look at the red boat!"');
  assert.equal(sentences[2], "Pippa cheered.");
  assert.equal(sentences[3], "Did Bramble splash?");
  assert.equal(sentences[4], "Yes!");

  const timings = reader.computeSentenceTimings(sentences, 10, 22);
  assert.equal(timings.length, 5);
  assert.equal(timings[0].start, 10);
  assert.equal(timings[4].end, 22);
  assert.equal(reader.activeSentenceIndexAtTime(timings, 10.1), 0);
  assert.equal(reader.activeSentenceIndexAtTime(timings, 21.95), 4);

  const timingsWithLeadIn = reader.computeSentenceTimings(sentences, 10, 22, {
    leadInText: "Chapter 1. Willow Creek.",
  });
  assert.ok(timingsWithLeadIn[0].start > 10.5);
  assert.equal(reader.activeSentenceIndexAtTime(timingsWithLeadIn, 10.05), -1);

  const html = reader.buildPrintableBookHtml(
    {
      title: 'Pippa & <script>alert(1)</script> Boat',
      summary: "A gentle creek adventure.",
      estimated_minutes: 5,
      parent_note: "Read slowly at bedtime.",
    },
    [
      { chapterIndex: 0, chapterTitle: "Willow Creek", text: "Pippa folded a red boat." },
      { chapterIndex: 1, chapterTitle: "Lantern Bend", text: "Barnaby lit the warm lantern." },
    ],
    ["/art/characters/pippa.webp", "javascript:alert(1)"]
  );
  assert.ok(!html.includes("<style>"));
  assert.ok(html.includes('<link rel="stylesheet" href="/print-book.css">'));
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("/art/characters/pippa.webp"));
  assert.ok(!html.includes("javascript:alert(1)"));
  assert.ok(html.includes("Page 2 of 4"));
  assert.ok(html.includes("Page 3 of 4"));
  assert.ok(html.includes("The End"));
  assert.ok(html.includes("2 story pages · 4 pages total"));

  const longChapter = Array.from({ length: 24 }, (_, i) => `Pippa walked further down the sunlit creek path past willow tree number ${i + 1}.`).join(" ");
  const longHtml = reader.buildPrintableBookHtml(
    { title: "Long Creek", estimated_minutes: 8 },
    [
      { chapterIndex: 0, chapterTitle: "The Long Walk", text: longChapter },
      { chapterIndex: 0, chapterTitle: "The Long Walk", text: "She reached the wooden footbridge as the fireflies began to glow." },
      { chapterIndex: 1, chapterTitle: "The Lantern Bridge", text: "Across the bridge waited a warm cedar bench." },
    ],
    ["/art/characters/pippa.webp", "/art/characters/pippa.webp", "/art/characters/pippa.webp"]
  );
  assert.ok(!longHtml.includes("(continued)"));
  assert.equal((longHtml.match(/<h2>The Long Walk<\/h2>/g) || []).length, 1);
  assert.equal((longHtml.match(/<h2>The Lantern Bridge<\/h2>/g) || []).length, 1);
  assert.equal((longHtml.match(/Chapter 1<\/span>/g) || []).length, 1);
  assert.equal((longHtml.match(/Chapter 2<\/span>/g) || []).length, 1);
  assert.ok(longHtml.includes("Page 3 of 6"));
});

test("StoryboxStoryCircle defines 4 spoken-friendly steps, builds bounded parent-review drafts, and enforces parent consent gate", async () => {
  await import("../static/story-circle.js");
  const sc = globalThis.StoryboxStoryCircle;
  assert.equal(sc.STORY_CIRCLE_STEPS.length, 4);
  assert.equal(sc.STORY_CIRCLE_PLACES.length, 6);
  assert.equal(sc.STORY_CIRCLE_QUESTS.length, 6);
  assert.equal(sc.STORY_CIRCLE_MOODS.length, 3);
  assert.ok(ALLOWED_PILOT_EVENTS.has("story_circle_opened"));
  assert.ok(ALLOWED_PILOT_EVENTS.has("story_circle_completed"));

  const draft = sc.buildStoryCircleDraft({
    selectedCharacters: [
      { id: "starter-pippa", name: "Pippa" },
      { id: "starter-bramble", name: "Bramble" },
      { id: "c3", name: "Barnaby" },
      { id: "c4", name: "Milo" },
      { id: "c5", name: "Clover" },
    ],
    placeId: "pond",
    questId: "bedtime",
    moodValue: "cozy and sleepy",
    maxCharacters: 4,
  });
  assert.equal(draft.characterIds.length, 4);
  assert.equal(draft.mood, "cozy and sleepy");
  assert.ok(draft.interests.length > 20 && draft.interests.length <= 240);
  assert.ok(draft.lesson.length > 5 && draft.lesson.length <= 180);
  assert.equal(draft.summaryLines.length, 4);
  assert.match(draft.summaryLines[0].value, /Pippa \(Custom\), Bramble \(Custom\)/);
  assert.equal(draft.summaryLines[1].value, "Firefly Lantern Pond");

  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  assert.match(html, /id="story-circle-panel"/);
  assert.match(html, /id="story-circle-speak-btn"/);
  assert.match(html, /id="story-circle-apply-btn"/);
  assert.match(html, /<script src="\/story-circle\.js" defer><\/script>/);
  const applyStart = app.indexOf("async function applyStoryCircleToForm()");
  const applyEnd = app.indexOf('$("#open-story-circle-btn")', applyStart);
  assert.ok(applyStart > 0 && applyEnd > applyStart);
  const applyFn = app.slice(applyStart, applyEnd);
  assert.doesNotMatch(applyFn, /parent-confirm.*checked\s*=\s*true/);
  assert.match(applyFn, /parent-confirm.*checked\s*=\s*false/);
});
test("buildPdfFromJpegPages generates a valid binary PDF 1.4 and printStorybookPdf uses real PDF + same-document print", async () => {
  await import("../static/book-reader.js");
  const reader = globalThis.StoryboxBookReader;
  const fakeJpeg1 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const fakeJpeg2 = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x11, 0xff, 0xd9]);
  const longPdfLine = "A".repeat(120);
  const pdfBytes = reader.buildPdfFromJpegPages([
    {
      bytes: fakeJpeg1,
      width: 1275,
      height: 1650,
      accessibleText: "Storybook cover title",
      textRuns: [
        { text: "Storybook cover title", x: 100, y: 260, fontSize: 58 },
        { text: longPdfLine, x: 100, y: 340, fontSize: 28 },
      ],
    },
    { bytes: fakeJpeg2, width: 1275, height: 1650, accessibleText: "Chapter 1\nThe moon shone." },
  ]);
  assert.ok(pdfBytes instanceof Uint8Array);
  const text = Buffer.from(pdfBytes).toString("latin1");
  assert.ok(text.startsWith("%PDF-1.4\n"));
  assert.ok(text.includes("/Count 2 /Kids [3 0 R 6 0 R]"));
  assert.ok(text.includes("/Filter /DCTDecode /Length 8"));
  assert.ok(text.includes("/MediaBox [0 0 612 792]"));
  assert.ok(text.includes("/BaseFont /Helvetica"));
  assert.ok(text.includes("3 Tr"));
  assert.ok(text.includes("(Storybook cover title) Tj"));
  assert.ok(text.includes("1 0 0 1 48.00 667.20 Tm"));
  assert.equal((text.match(/1 0 0 1/g) || []).length, 2);
  assert.ok(text.includes("(The moon shone.) Tj"));
  assert.ok(text.endsWith("%%EOF\n"));

  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  assert.match(html, /id="pdf-ready-modal"/);
  assert.match(html, /id="pdf-ready-download"/);
  assert.match(html, /id="pdf-ready-share"/);
  assert.match(html, /id="pdf-ready-print"/);
  assert.match(html, /Open \/ download PDF to print/);
  assert.match(app, /reader\.renderStorybookPdfBlob/);
  assert.match(app, /Your browser opened or downloaded the picture-book PDF/);
  assert.match(app, /link\.target = "_blank"/);
  assert.doesNotMatch(app, /window\.print\(\)/);
});

test("StoryboxFamilyVoice supports detection, timer formatting, mic error messaging, voice source resolution, and recorder lifecycle", async () => {
  await import("../static/family-voice.js");
  const fv = globalThis.StoryboxFamilyVoice;
  assert.ok(fv);

  assert.equal(fv.isRecordingSupported({}), false);
  assert.equal(
    fv.isRecordingSupported({
      MediaRecorder: function MockRecorder() {},
      navigator: { mediaDevices: { getUserMedia: async () => ({}) } },
    }),
    true
  );

  assert.equal(fv.formatRecordingTimer(-5), "0:00");
  assert.equal(fv.formatRecordingTimer(0), "0:00");
  assert.equal(fv.formatRecordingTimer(65.9), "1:05");
  assert.equal(fv.formatRecordingTimer(600), "10:00");

  assert.equal(fv.sanitizeReaderLabel("  Grandma\n  Rose  "), "Grandma Rose");
  assert.equal(fv.sanitizeReaderLabel("A".repeat(80)).length, fv.MAX_READER_LABEL_LENGTH);

  assert.equal(fv.fileExtensionForMimeType("audio/webm;codecs=opus"), "webm");
  assert.equal(fv.fileExtensionForMimeType("audio/mp4"), "m4a");
  assert.equal(fv.fileExtensionForMimeType("audio/ogg;codecs=opus"), "ogg");
  assert.equal(
    fv.selectSupportedMimeType({ isTypeSupported: (t) => t === "audio/mp4" }),
    "audio/mp4"
  );
  assert.equal(fv.selectSupportedMimeType({ isTypeSupported: () => false }), "");

  assert.match(fv.describeMicrophoneError({ name: "NotAllowedError" }), /blocked|permission/i);
  assert.match(fv.describeMicrophoneError({ name: "NotFoundError" }), /no microphone/i);
  assert.match(fv.describeMicrophoneError({ name: "NotReadableError" }), /busy/i);
  assert.match(fv.describeMicrophoneError({ name: "SecurityError" }), /HTTPS/i);

  assert.deepEqual(
    fv.resolveVoiceSource({ preferred: "", hasAiAudio: true, hasFamilyAudio: false }),
    { active: "ai", showToggle: false, canUseAi: true, canUseFamily: false }
  );
  assert.deepEqual(
    fv.resolveVoiceSource({ preferred: "family", hasAiAudio: true, hasFamilyAudio: true }),
    { active: "family", showToggle: true, canUseAi: true, canUseFamily: true }
  );
  assert.deepEqual(
    fv.resolveVoiceSource({ preferred: "ai", hasAiAudio: true, hasFamilyAudio: true }),
    { active: "ai", showToggle: true, canUseAi: true, canUseFamily: true }
  );
  assert.deepEqual(
    fv.resolveVoiceSource({ preferred: "ai", hasAiAudio: false, hasFamilyAudio: true }),
    { active: "family", showToggle: true, canUseAi: false, canUseFamily: true }
  );

  // Preference storage round-trip
  const memStore = new Map();
  const fakeStorage = {
    getItem: (k) => (memStore.has(k) ? memStore.get(k) : null),
    setItem: (k, v) => memStore.set(k, String(v)),
  };
  fv.setStoryVoicePreference("story-1", "family", fakeStorage);
  assert.equal(fv.getStoryVoicePreference("story-1", fakeStorage), "family");
  fv.setStoryVoicePreference("story-1", "ai", fakeStorage);
  assert.equal(fv.getStoryVoicePreference("story-1", fakeStorage), "ai");
  fv.setStoryVoicePreference("story-1", "", fakeStorage);
  assert.equal(fv.getStoryVoicePreference("story-1", fakeStorage), "");

  // Recorder controller state machine (start -> pause -> resume -> stop)
  let currentNow = 1000;
  let stoppedTracks = 0;
  class FakeMediaRecorder {
    static isTypeSupported(type) {
      return type === "audio/webm;codecs=opus";
    }
    constructor(stream, opts) {
      this.stream = stream;
      this.mimeType = opts?.mimeType || "audio/webm";
      this.state = "inactive";
    }
    start() {
      this.state = "recording";
    }
    pause() {
      this.state = "paused";
    }
    resume() {
      this.state = "recording";
    }
    stop() {
      this.state = "inactive";
      if (this.ondataavailable) {
        this.ondataavailable({ data: new Blob(["fake-audio"], { type: this.mimeType }) });
      }
      if (this.onstop) this.onstop();
    }
  }

  let completed = null;
  const states = [];
  const controller = fv.createRecorderController({
    mediaDevices: {
      getUserMedia: async () => ({
        getTracks: () => [{ stop: () => { stoppedTracks += 1; } }],
      }),
    },
    MediaRecorderCtor: FakeMediaRecorder,
    now: () => currentNow,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
    onStateChange: (s) => states.push(s.status),
    onComplete: (res) => {
      completed = res;
    },
  });

  await controller.start();
  assert.equal(controller.getState().status, "recording");
  currentNow = 4000; // +3s
  assert.equal(controller.pause(), true);
  assert.equal(controller.getState().status, "paused");
  currentNow = 9000; // paused for 5s (should not count)
  assert.equal(controller.resume(), true);
  currentNow = 11000; // +2s
  assert.equal(controller.stop(), true);
  assert.equal(controller.getState().status, "idle");
  assert.equal(stoppedTracks, 1);
  assert.ok(completed && completed.blob.size > 0);
  assert.equal(completed.durationSeconds, 5);
  assert.equal(completed.mimeType, "audio/webm;codecs=opus");
  assert.ok(states.includes("recording") && states.includes("paused") && states.at(-1) === "idle");

  // Cancel + retry before first getUserMedia resolves must release stale stream tracks
  let resolveFirst;
  let resolveSecond;
  let staleStopped = 0;
  let liveStopped = 0;
  let callCount = 0;
  const raceController = fv.createRecorderController({
    mediaDevices: {
      getUserMedia: () => {
        callCount += 1;
        if (callCount === 1) {
          return new Promise((r) => {
            resolveFirst = () => r({ getTracks: () => [{ stop: () => { staleStopped += 1; } }] });
          });
        }
        return new Promise((r) => {
          resolveSecond = () => r({ getTracks: () => [{ stop: () => { liveStopped += 1; } }] });
        });
      },
    },
    MediaRecorderCtor: FakeMediaRecorder,
    now: () => currentNow,
    setIntervalFn: () => 1,
    clearIntervalFn: () => {},
  });
  const firstStart = raceController.start();
  raceController.cancel();
  const secondStart = raceController.start();
  resolveFirst();
  await firstStart;
  assert.equal(staleStopped, 1);
  resolveSecond();
  await secondStart;
  assert.equal(raceController.getState().status, "recording");
  raceController.cancel();
  assert.equal(liveStopped, 1);
});

test("Private on-device family voice UI hooks, Permissions-Policy, and privacy boundaries are wired cleanly", () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const toml = fs.readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
  const serverPy = fs.readFileSync(new URL("../server.py", import.meta.url), "utf8");

  assert.match(html, /<script src="\/family-voice\.js" defer><\/script>/);
  assert.match(html, /id="preview-voice-toggle"/);
  assert.match(html, /id="family-voice-box"/);
  assert.match(html, /id="family-voice-record-btn"/);
  assert.match(html, /id="family-voice-pause-btn"/);
  assert.match(html, /id="family-voice-stop-btn"/);
  assert.match(html, /id="family-voice-draft-player"/);
  assert.match(html, /id="family-voice-save-btn"/);
  assert.match(html, /id="family-voice-delete-btn"/);
  assert.match(html, /id="storybook-voice-toggle"/);
  assert.match(app, /setupFamilyVoiceControls\(\)/);
  assert.match(app, /syncPreviewVoicePlayback/);
  assert.match(app, /switchStorybookVoiceSource/);
  assert.match(app, /data-library-voice="family"/);
  assert.match(toml, /Permissions-Policy\s*=\s*"camera=\(\), geolocation=\(\), microphone=\(self\)"/);
  assert.match(serverPy, /microphone=\(self\)/);
});

test("Swiss + Massachusetts inquiry themes power First-Story Sparks and Story Circle without auto-consent", async () => {
  await import("../static/story-circle.js");
  const sc = globalThis.StoryboxStoryCircle;
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");

  for (const spark of ["waldkindergarten", "pattern-detective", "pestalozzi-courage", "world-words", "moon"]) {
    assert.match(html, new RegExp(`data-story-spark="${spark}"`));
  }

  const placeIds = new Set(sc.STORY_CIRCLE_PLACES.map((p) => p.id));
  assert.ok(placeIds.has("alpine-woods"));
  assert.ok(placeIds.has("harbor-workshop"));

  const questIds = new Set(sc.STORY_CIRCLE_QUESTS.map((q) => q.id));
  for (const id of ["nature-explorer", "pattern-detective", "empathy-courage", "world-words"]) {
    assert.ok(questIds.has(id));
  }

  const inquiryDraft = sc.buildStoryCircleDraft({
    selectedCharacters: [{ id: "starter-pippa", name: "Pippa", isStarter: true }],
    placeId: "alpine-woods",
    questId: "world-words",
    moodValue: "gentle adventure",
  });
  assert.equal(inquiryDraft.place.title, "Alpine Forest Trail");
  assert.equal(inquiryDraft.quest.title, "Gentle world words");
  assert.equal(inquiryDraft.inquiryTag, "Swiss Multilingual");
  assert.ok(inquiryDraft.interests.length > 20 && inquiryDraft.interests.length <= 180);
  assert.ok(inquiryDraft.lesson.length > 5 && inquiryDraft.lesson.length <= 180);

  for (const place of sc.STORY_CIRCLE_PLACES) {
    for (const quest of sc.STORY_CIRCLE_QUESTS) {
      const combo = sc.buildStoryCircleDraft({ placeId: place.id, questId: quest.id });
      assert.ok(
        combo.interests.length <= 180,
        `${place.id} + ${quest.id} left too little budget for parent interests (${combo.interests.length} chars)`
      );
    }
  }

  const sparkStart = app.indexOf("function applyFirstStorySpark(");
  const sparkEnd = app.indexOf("function escapeHtml(", sparkStart);
  assert.ok(sparkStart > 0 && sparkEnd > sparkStart);
  const sparkFn = app.slice(sparkStart, sparkEnd);
  assert.doesNotMatch(sparkFn, /parent-confirm.*checked\s*=\s*true/);
  assert.match(sparkFn, /parent-confirm.*checked\s*=\s*false/);
});

test("Pause & Wonder drawer reads story.learning_guide and falls back cleanly for existing stories", async () => {
  await import("../static/story-circle.js");
  const sc = globalThis.StoryboxStoryCircle;
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../static/styles.css", import.meta.url), "utf8");

  assert.match(html, /id="storybook-toggle-wonder"/);
  assert.match(html, /class="storybook-wonder-drawer hidden" id="storybook-wonder-drawer"/);
  assert.match(html, /id="storybook-wonder-stw"/);
  assert.match(html, /id="storybook-wonder-words"/);
  assert.match(html, /id="storybook-wonder-activity"/);
  assert.match(app, /function renderStorybookWonderDrawer/);
  assert.match(app, /function setStorybookWonderOpen/);
  assert.match(css, /\.storybook-wonder-drawer/);

  const guidedStory = {
    title: "The Alpine Lantern",
    chapters: [{ title: "Pine Trail", text: "Pippa said Bonjour to the curious squirrel." }],
    learning_guide: {
      pedagogy_focus: "Swiss Waldkindergarten",
      see_think_wonder: {
        see: "Which mossy shapes do you spot along the trail?",
        think: "Why do you think Pippa paused to listen?",
        wonder: "What might live underneath the damp log?",
      },
      rich_words: [
        { word: "Bonjour", meaning: "A friendly French hello", language: "French" },
        { word: "Mossy", meaning: "Covered in soft green forest moss" },
      ],
      head_heart_hand: {
        title: "Pinecone Observation",
        description: "Hold a leaf or household object and describe two textures together.",
        head: "Notice small patterns",
        heart: "Appreciate living things",
        hand: "Trace the edges gently",
      },
    },
  };
  const fromGuide = sc.buildPauseAndWonderGuide({
    story: guidedStory,
    spread: { chapterIndex: 0, chapterTitle: "Pine Trail", text: "Pippa said Bonjour to the curious squirrel." },
    spreadIndex: 0,
    totalSpreads: 4,
  });
  assert.equal(fromGuide.source, "learning_guide");
  assert.equal(fromGuide.focusLabel, "Swiss Waldkindergarten");
  assert.equal(fromGuide.seeThinkWonder.see, "Which mossy shapes do you spot along the trail?");
  assert.equal(fromGuide.richWords.length, 2);
  assert.equal(fromGuide.richWords[0].word, "Bonjour");
  assert.match(fromGuide.richWords[0].meaning, /\(French\)/);
  assert.equal(fromGuide.activity.title, "Pinecone Observation");
  assert.equal(fromGuide.activity.hand, "Trace the edges gently");

  const legacyStory = {
    title: "The Mossy Creek Boat",
    summary: "Pippa and Bramble notice patterns by the lantern stream.",
    chapters: [
      {
        title: "Morning Creek",
        text: "Pippa held her warm lantern beside the mossy stream and spotted footprints in the mud.",
      },
    ],
  };
  const fallback = sc.buildPauseAndWonderGuide({
    story: legacyStory,
    spread: {
      chapterIndex: 0,
      chapterTitle: "Morning Creek",
      text: "Pippa held her warm lantern beside the mossy stream and spotted footprints in the mud.",
    },
    spreadIndex: 0,
    totalSpreads: 3,
  });
  assert.equal(fallback.source, "fallback");
  assert.match(fallback.seeThinkWonder.see, /Morning Creek/);
  assert.ok(fallback.seeThinkWonder.think.length > 15);
  assert.ok(fallback.seeThinkWonder.wonder.length > 15);
  assert.ok(fallback.richWords.length >= 2);
  assert.ok(fallback.richWords.some((w) => w.word === "Lantern" || w.word === "Mossy"));
  assert.ok(fallback.activity.title.length > 5);
  assert.ok(fallback.activity.description.length > 20);

  const ciaoFallback = sc.buildPauseAndWonderGuide({
    story: { title: "Sunny Wave", chapters: [{ title: "Hello", text: '"Ciao!" waved Pippa.' }] },
    spread: { chapterIndex: 0, chapterTitle: "Hello", text: '"Ciao!" waved Pippa.' },
    spreadIndex: 0,
    totalSpreads: 1,
  });
  assert.ok(ciaoFallback.richWords.some((w) => w.word === "Ciao" && /Italian/i.test(w.meaning)));

  const marketFallback = sc.buildPauseAndWonderGuide({
    story: { title: "Sunday Market", chapters: [{ title: "Apples", text: "Pippa carried warm apples through the village market." }] },
    spread: { chapterIndex: 0, chapterTitle: "Apples", text: "Pippa carried warm apples through the village market." },
    spreadIndex: 0,
    totalSpreads: 1,
  });
  assert.doesNotMatch(marketFallback.activity.title, /World-Word Greeting/i);
});

test("Swiss and Massachusetts learning engine calibrates prompts, bounds learning_guide, and wires UI + PDF back page", () => {
  assert.equal(ALLOWED_LEARNING_FOCUSES.size, 6);
  assert.equal(normalizeLearningFocus("nature-wonder"), "nature-wonder");
  assert.equal(normalizeLearningFocus("unknown-mode"), "whole-child");

  const prompt = buildStoryPrompt({
    nickname: "Avery",
    age: "4-5",
    interests: "forest streams and mossy rocks",
    characters: "Pippa and Bramble",
    lesson: "noticing small clues",
    mood: "gentle adventure",
    minutes: 5,
    targetWords: 650,
    learningFocus: "nature-wonder",
  });
  assert.match(prompt, /Swiss Waldkindergarten \/ Lehrplan 21/);
  assert.match(prompt, /See-Think-Wonder/);
  assert.match(prompt, /Head-Heart-Hand/);
  assert.match(prompt, /never lecture, quiz, or sound like a worksheet/);

  const chapterPrompt = buildStoryChapterPrompt({
    outline: {
      title: "The Mossy Bridge",
      summary: "Pippa explores a quiet stream.",
      visual_bible: "Warm watercolor forest.",
      chapters: [
        { title: "Morning Mist", beat: "Pippa notices deer tracks." },
        { title: "The Stream", beat: "They count smooth stones." },
      ],
    },
    chapterIndex: 0,
    targetWords: 160,
    profile: {
      nickname: "Avery",
      age: "6-7",
      interests: "streams",
      characters: "Pippa",
      lesson: "curiosity",
      mood: "gentle adventure",
      learningFocus: "patterns-math",
    },
  });
  assert.match(chapterPrompt, /Patterns, Shapes & Problem-Solving/);
  assert.match(chapterPrompt, /See-Think-Wonder/);

  const guide = sanitizeLearningGuide({
    wonder_questions: ["Q1?", "Q2?", "Q3?", "Q4?"],
    story_words: [
      { word: "mossy", meaning: "Covered in soft green forest moss." },
      { word: "", meaning: "ignored" },
      { word: "ripple", meaning: "A small ring moving across water." },
    ],
    hands_on_activity: "Find three different leaf shapes outside.",
  });
  assert.equal(guide.wonder_questions.length, 3);
  assert.equal(guide.story_words.length, 2);
  assert.equal(guide.hands_on_activity, "Find three different leaf shapes outside.");

  const matchingGuide = sanitizeLearningGuide({
    wonder_questions: ["Which colors match best?"],
    story_words: [{ word: "pattern", meaning: "A shape or color that repeats." }],
    hands_on_activity: "Match the socks by color together on the rug.",
  });
  assert.equal(matchingGuide.hands_on_activity, "Match the socks by color together on the rug.");

  const unsafeGuide = sanitizeLearningGuide({
    wonder_questions: ["What did Pippa notice?", "Should you keep a secret from your parents?"],
    story_words: [{ word: "mossy", meaning: "Covered in soft green moss." }],
    hands_on_activity: "Use a sharp knife near the hot stove together.",
  });
  assert.equal(unsafeGuide.wonder_questions.length, 1);
  assert.equal(unsafeGuide.hands_on_activity, "");

  const digestWithoutGuide = storyDigest("The Mossy Bridge", [{ title: "One", text: "Hello." }], "");
  const digestWithGuide = storyDigest("The Mossy Bridge", [{ title: "One", text: "Hello." }], "", guide);
  assert.notEqual(digestWithoutGuide, digestWithGuide);

  const demo = demoStory("Avery", "lanterns", "curiosity", 3, "language-inquiry");
  assert.equal(demo.learning_focus, "language-inquiry");
  assert.ok(demo.learning_guide.wonder_questions.length >= 2);

  const cloud = sanitizeCloudStory({
    id: "story-edu-1",
    title: "The Mossy Bridge",
    summary: "A quiet forest walk.",
    learning_focus: "world-languages",
    learning_guide: guide,
    chapters: [{ title: "One", text: "Bonjour, little wren." }],
  });
  assert.equal(cloud.learning_focus, "world-languages");
  assert.deepEqual(cloud.learning_guide, guide);

  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const readerSrc = fs.readFileSync(new URL("../static/book-reader.js", import.meta.url), "utf8");
  const serverPy = fs.readFileSync(new URL("../server.py", import.meta.url), "utf8");
  assert.match(html, /id="learning-focus"/);
  assert.match(html, /id="learning-guide-panel"/);
  assert.match(html, /id="remove-learning-guide-button"/);
  assert.match(app, /learning_focus: form\.get\("learning_focus"\)/);
  assert.match(app, /renderLearningGuide\(story\)/);
  assert.match(app, /MOVIE_VISUAL_MOTION_CUE_RE/);
  assert.match(readerSrc, /AFTER THE STORY · TALK & WONDER TOGETHER/);
  assert.match(readerSrc, /TALK & WONDER TOGETHER \(CONTINUED\)/);
  assert.doesNotMatch(readerSrc, /wrapCanvasLines/);
  assert.match(serverPy, /normalize_learning_focus/);
});

test("Cinema and video quality upgrades pick dynamic hero shots, enforce anti-artifact watercolor prompts, and expose film grade + chapter banners", async () => {
  const spreads = [
    { index: 0, chapterIndex: 0, chapterTitle: "Arrival", text: "Milo sat inside the quiet garden." },
    { index: 1, chapterIndex: 0, chapterTitle: "Arrival", text: "Fireflies fluttered above the water ripples." },
    { index: 2, chapterIndex: 1, chapterTitle: "Home", text: "A warm breeze carried starlight across the leaves." },
    { index: 3, chapterIndex: 1, chapterTitle: "Home", text: "Then everyone went to sleep." },
  ];
  const selected = selectHybridMovieShots(spreads);
  assert.deepEqual(selected, [1, 2]);

  const clipPrompt = buildMovieClipPrompt({
    title: "Lantern Walk",
    chapters: [
      { title: "One", text: "Milo walked by the glowing stream. The leaves danced in the breeze." },
      { title: "Two", text: "An owl blinked gently from the oak tree. The moon rose over the garden." },
    ],
    spreadIndex: 0,
    visualBible: "Warm watercolor world",
  });
  assert.match(clipPrompt, /slow, welcoming theatrical establishing dolly-in/i);
  assert.match(clipPrompt, /rock-solid character faces, hands, clothing, and proportions/);
  assert.match(clipPrompt, /low-stimulation pacing/);

  const illustrationPrompt = buildIllustrationPrompt({
    title: "Lantern Walk",
    chapters: [{ title: "One", text: "Milo carried a brass lantern." }],
    chapterIndex: 0,
  });
  assert.match(illustrationPrompt, /foreground, midground, and background depth/);

  await import("../static/cinema-engine.js");
  const cinema = globalThis.StoryboxCinema;
  assert.equal(typeof cinema.drawWatercolorFilmGrade, "function");
  assert.equal(typeof cinema.drawChapterBanner, "function");

  const drawnTexts = [];
  const fakeGrad = { addColorStop() {} };
  const fakeCtx = {
    save() {},
    restore() {},
    fillRect() {},
    drawImage() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    closePath() {},
    fill() {},
    createRadialGradient: () => fakeGrad,
    createLinearGradient: () => fakeGrad,
    measureText: (t) => ({ width: String(t).length * 10 }),
    fillText(text) {
      drawnTexts.push(String(text));
    },
  };
  cinema.drawWatercolorFilmGrade(fakeCtx, 1280, 720, "lullaby", 1.2);
  cinema.drawChapterBanner(fakeCtx, 1280, 720, 2, "The Silver Stream", 0.9);
  cinema.drawEndCreditsCard(fakeCtx, 1280, 720, {
    title: "Lantern Walk",
    learning_guide: { wonder_questions: ["What clue did Milo notice first?"] },
  });
  assert.ok(drawnTexts.includes("CHAPTER 2"));
  assert.ok(drawnTexts.includes("The Silver Stream"));
  assert.ok(drawnTexts.includes("TALK & WONDER TOGETHER"));
  assert.ok(drawnTexts.some((t) => t.includes("What clue did Milo notice first?")));
});

test("Keepsake 8x8 square PDF format, dedication sanitization, page-count math, canvas rendering, and UI hooks", async () => {
  await import("../static/book-reader.js");
  const reader = globalThis.StoryboxBookReader;

  // 1. Format specs: Letter default + 8x8 Keepsake Square with 0.125" print-shop bleed at 300 DPI
  const letterSpec = reader.getPdfFormatSpec("letter");
  assert.equal(letterSpec.ptWidth, 612);
  assert.equal(letterSpec.ptHeight, 792);
  assert.equal(letterSpec.bleedPt, 0);
  assert.equal(letterSpec.trimBox, null);
  assert.equal(letterSpec.pageW, 1275);
  assert.equal(letterSpec.pageH, 1650);

  const squareSpec = reader.getPdfFormatSpec("keepsake-square");
  assert.equal(squareSpec.ptWidth, 594);
  assert.equal(squareSpec.ptHeight, 594);
  assert.equal(squareSpec.bleedPt, 9);
  assert.deepEqual([...squareSpec.trimBox], [9, 9, 585, 585]);
  assert.equal(squareSpec.pageW, 2475);
  assert.equal(squareSpec.pageH, 2475);
  assert.equal(squareSpec.dpi, 300);

  // Unknown format falls back safely to Letter
  assert.equal(reader.getPdfFormatSpec("unknown-size").id, "letter");

  // 2. Dedication sanitization & inclusion rules
  assert.equal(reader.sanitizePdfDedication("  <b>For Avery</b>\n\t— Love, Dad  "), "For Avery — Love, Dad");
  assert.equal(reader.sanitizePdfDedication("A".repeat(200)).length, reader.MAX_PDF_DEDICATION_LENGTH);
  assert.equal(reader.sanitizePdfDedication("<script>alert(1)</script>"), "alert(1)");
  assert.equal(reader.shouldIncludeDedicationPage({ format: "letter", dedication: "" }), false);
  assert.equal(reader.shouldIncludeDedicationPage({ format: "letter", dedication: "For Avery" }), true);
  assert.equal(reader.shouldIncludeDedicationPage({ format: "keepsake-square", dedication: "" }), true);

  // 3. Page-count math including Dedication + Talk & Wonder Guide continuation pages
  assert.deepEqual(
    reader.computePdfPageCounts({ storyPageCount: 4, guidePageCount: 1, hasDedicationPage: false }),
    { coverPages: 1, dedicationPages: 0, interiorPages: 4, backPages: 1, totalPages: 6, firstStoryPageNumber: 2 }
  );
  assert.deepEqual(
    reader.computePdfPageCounts({ storyPageCount: 4, guidePageCount: 2, hasDedicationPage: true }),
    { coverPages: 1, dedicationPages: 1, interiorPages: 4, backPages: 2, totalPages: 8, firstStoryPageNumber: 3 }
  );

  // 4. End-to-end renderStorybookPdfBlob with mock canvas for Letter, Letter+Dedication, and 8x8 Keepsake Square
  const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
  const prevDocument = globalThis.document;
  try {
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, "canvas");
        const canvasObj = {
          width: 0,
          height: 0,
          getContext() {
            return {
              font: "",
              fillStyle: "",
              strokeStyle: "",
              lineWidth: 1,
              textAlign: "left",
              save() {},
              restore() {},
              fillRect() {},
              strokeRect() {},
              beginPath() {},
              moveTo() {},
              lineTo() {},
              quadraticCurveTo() {},
              closePath() {},
              clip() {},
              stroke() {},
              drawImage() {},
              measureText(text) {
                const match = String(this.font).match(/(\d+)px/);
                const px = match ? Number(match[1]) : 24;
                return { width: String(text || "").length * (px * 0.55) };
              },
              fillText() {},
            };
          },
          toBlob(cb) {
            cb({ arrayBuffer: async () => fakeJpeg.buffer });
          },
        };
        return canvasObj;
      },
    };

    const sampleStory = {
      id: "story-keepsake-1",
      title: "The Lantern Bridge",
      summary: "Two siblings follow warm fireflies across a quiet stream.",
      estimated_minutes: 5,
      chapters: [{ heading: "Evening Glow", text: "Avery held the brass lantern high as soft ripples sparkled below." }],
      learning_guide: {
        wonder_questions: [
          "What small detail by the stream did Avery notice first when the mist lifted?",
          "Why do you think the fireflies gathered near the mossy stones along the bridge?",
          "If you stepped onto that bridge at dusk, what sound would you listen for first?",
        ],
        story_words: [
          { word: "lantern", meaning: "A glowing lamp with a handle you can carry through the twilight forest." },
          { word: "ripple", meaning: "A gentle ring of moving water spreading softly across the surface." },
          { word: "mossy", meaning: "Covered with soft green velvet moss growing on shady stones." },
        ],
        hands_on_activity:
          "Gather three smooth pebbles and trace how ripples spread in a bowl of water together, noticing which pebble makes the widest ring and why.",
      },
    };
    const sampleSpreads = [
      { chapterIndex: 0, chapterTitle: "Evening Glow", text: sampleStory.chapters[0].text },
    ];

    // 4a. Letter without dedication -> preserved default (no dedication page, Story Page 1 is Page 2)
    const letterBlob = await reader.renderStorybookPdfBlob(sampleStory, sampleSpreads, []);
    const letterPdf = Buffer.from(await letterBlob.arrayBuffer()).toString("latin1");
    assert.ok(letterPdf.includes("/MediaBox [0 0 612 792]"));
    assert.ok(!letterPdf.includes("/TrimBox"));
    assert.ok(!letterPdf.includes("(DEDICATION) Tj"));
    assert.ok(letterPdf.includes("(Page 2 of "));

    // 4b. Letter with dedication -> Dedication page inserted right after cover, Story Page 1 is Page 3
    const letterDedBlob = await reader.renderStorybookPdfBlob(sampleStory, sampleSpreads, [], {
      format: "letter",
      dedication: "<i>For Avery</i> — Love, Dad",
    });
    const letterDedPdf = Buffer.from(await letterDedBlob.arrayBuffer()).toString("latin1");
    assert.ok(letterDedPdf.includes("/MediaBox [0 0 612 792]"));
    assert.ok(letterDedPdf.includes("(DEDICATION) Tj"));
    assert.ok(letterDedPdf.includes("(For Avery - Love, Dad) Tj"));
    assert.ok(letterDedPdf.includes("(Page 3 of "));
    const dedCountMatch = letterDedPdf.match(/\/Count (\d+) \/Kids/);
    assert.ok(dedCountMatch);
    assert.ok(letterDedPdf.includes(`${dedCountMatch[1]} pages total`));

    // 4c. 8x8 Keepsake Square -> 594x594 MediaBox + TrimBox + BleedBox + 2475x2475 image + Dedication page + accurate total count
    const squareBlob = await reader.renderStorybookPdfBlob(sampleStory, sampleSpreads, [], {
      format: "keepsake-square",
      dedication: "For Avery — Love, Dad",
    });
    const squarePdf = Buffer.from(await squareBlob.arrayBuffer()).toString("latin1");
    assert.ok(squarePdf.includes("/MediaBox [0 0 594 594] /BleedBox [0 0 594 594] /TrimBox [9 9 585 585]"));
    assert.ok(squarePdf.includes("/Width 2475 /Height 2475"));
    assert.ok(squarePdf.includes("(DEDICATION) Tj"));
    assert.ok(squarePdf.includes("(For Avery - Love, Dad) Tj"));
    assert.ok(squarePdf.includes("(Page 3 of "));
    const squareCountMatch = squarePdf.match(/\/Count (\d+) \/Kids/);
    assert.ok(squareCountMatch);
    const squareTotalPages = Number(squareCountMatch[1]);
    assert.ok(squareTotalPages >= 4);
    assert.ok(squarePdf.includes(`${squareTotalPages} pages total`));
    // 4d. Unbroken long dedication text wraps across multiple lines instead of clipping
    const longTokenDed = "Supercalifragilisticexpialidocious".repeat(3);
    const wrappedBlob = await reader.renderStorybookPdfBlob(sampleStory, sampleSpreads, [], {
      format: "letter",
      dedication: longTokenDed,
    });
    const wrappedPdf = Buffer.from(await wrappedBlob.arrayBuffer()).toString("latin1");
    assert.ok(wrappedPdf.includes("(DEDICATION) Tj"));
    assert.ok(!wrappedPdf.includes(`(${longTokenDed}) Tj`));
  } finally {
    globalThis.document = prevDocument;
  }

  // 5. UI hooks & privacy boundaries in index.html, app.js, styles.css
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../static/styles.css", import.meta.url), "utf8");
  assert.match(html, /id="pdf-format-letter"[^>]*data-pdf-format="letter"/);
  assert.match(html, /id="pdf-format-square"[^>]*data-pdf-format="keepsake-square"/);
  assert.match(html, /id="pdf-dedication-input"[^>]*maxlength="120"/);
  assert.match(html, /private on this device/i);
  assert.match(app, /regenerateReadyPdf/);
  assert.match(app, /PDF_DEDICATION_STORAGE_PREFIX/);
  assert.match(app, /if \(!modalState \|\| pdfReadyState\) return;/);
  assert.match(app, /pdfReadyState !== stateRef \|\| stateRef\.renderToken !== token/);
  assert.match(app, /saveLocalPdfDedication\(evictedStory\.id, ""\)/);
  assert.match(app, /saveLocalPdfDedication\(button\.dataset\.deleteStory, ""\)/);
  assert.match(app, /#pdf-ready-modal button, #pdf-ready-modal a\[href\], #pdf-ready-modal input/);
  assert.doesNotMatch(app, /window\.print\(\)/);
  assert.match(css, /\.pdf-format-grid/);
  assert.match(css, /\.pdf-dedication-input[\s\S]*min-height:\s*44px/);
  assert.match(css, /@media\s*\(max-width:\s*440px\)/);
});

test("parent invite URL builder creates clean origin links without leaking family or story data", () => {
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const start = app.indexOf("const ALLOWED_INVITE_AGES =");
  const end = app.indexOf("function applyLandingPresetParams(", start);
  assert.ok(start > 0 && end > start);

  const sandbox = {
    URL,
    URLSearchParams,
    window: { location: { origin: "https://storybox-studio.netlify.app" } },
    firstStorySparks: {
      waldkindergarten: {},
      "pattern-detective": {},
      "pestalozzi-courage": {},
      "world-words": {},
      moon: {},
      garden: {},
      space: {},
    },
  };
  vm.runInNewContext(
    `${app.slice(start, end)}
     globalThis.__inviteExports = {
       parseLandingPresetParams,
       buildParentInviteUrl,
       buildParentInviteMessage,
     };`,
    sandbox
  );
  const { parseLandingPresetParams, buildParentInviteUrl, buildParentInviteMessage } =
    sandbox.__inviteExports;

  assert.equal(
    buildParentInviteUrl({ origin: "https://storybox-studio.netlify.app", age: "1-2" }),
    "https://storybox-studio.netlify.app/?age=1-2"
  );
  assert.equal(
    buildParentInviteUrl({
      origin: "https://storybox-studio.netlify.app/story/private-123?nickname=Milo&storyId=secret#hash",
      age: "4-5",
      spark: "waldkindergarten",
    }),
    "https://storybox-studio.netlify.app/?age=4-5&spark=waldkindergarten"
  );
  // Extra private fields or invalid age/spark must never leak into invite URL
  const sanitizedUrl = buildParentInviteUrl({
    origin: "https://storybox-studio.netlify.app",
    age: "99-100",
    spark: "unknown-spark",
    storyId: "story-private-999",
    nickname: "Milo",
    childName: "Secret Child",
  });
  assert.equal(sanitizedUrl, "https://storybox-studio.netlify.app/");
  assert.doesNotMatch(sanitizedUrl, /Milo|Secret|story-private|99-100|unknown-spark/i);

  const msg = buildParentInviteMessage({ origin: "https://storybox-studio.netlify.app", age: "2-3" });
  assert.equal(msg.url, "https://storybox-studio.netlify.app/?age=2-3");
  assert.match(msg.text, /2–3 years/);
  assert.match(msg.text, /https:\/\/storybox-studio\.netlify\.app\/\?age=2-3/);

  assert.deepEqual({ ...parseLandingPresetParams("?age=1-2&spark=moon&storyId=abc") }, {
    age: "1-2",
    spark: "moon",
  });
  assert.deepEqual({ ...parseLandingPresetParams("?age=invalid&spark=evil") }, {
    age: "",
    spark: "",
  });
});

test("landing ?age= and ?spark= presets switch to Create without auto-checking parent consent", () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  const css = fs.readFileSync(new URL("../static/styles.css", import.meta.url), "utf8");

  assert.match(html, /id="parent-invite-panel"/);
  assert.match(html, /id="parent-invite-age"/);
  for (const age of ["1-2", "2-3", "4-5", "6-7", "8-10"]) {
    assert.match(html, new RegExp(`id="parent-invite-age"[\\s\\S]*?value="${age}"`));
  }
  assert.match(html, /id="copy-parent-invite-btn"/);
  assert.match(html, /id="share-parent-invite-btn"/);
  assert.match(css, /\.parent-invite-actions button\s*\{\s*min-height:\s*44px;/);
  assert.match(css, /\.story-feedback-note-form button\s*\{\s*min-height:\s*44px;/);

  const fnStart = app.indexOf("function applyLandingPresetParams(");
  const fnEnd = app.indexOf("async function copyTextToClipboard(", fnStart);
  assert.ok(fnStart > 0 && fnEnd > fnStart);
  const fnSrc = app.slice(fnStart, fnEnd);
  assert.doesNotMatch(fnSrc, /parent-confirm.*checked\s*=\s*true/);
  assert.match(fnSrc, /parent-confirm.*checked\s*=\s*false/);

  // Execute applyLandingPresetParams against a minimal mock DOM
  const elements = {
    '.view[data-view="create"]': { classList: { contains: () => false } },
    "#age": { value: "" },
    "#parent-confirm": { checked: true },
    "#form-status": { textContent: "" },
  };
  let switchedTo = "";
  let appliedSpark = "";
  let statusMessage = "";
  const helperStart = app.indexOf("const ALLOWED_INVITE_AGES =");
  const sandbox = {
    URL,
    URLSearchParams,
    window: { location: { origin: "https://storybox.example", search: "?age=1-2&spark=moon" } },
    firstStorySparks: { moon: { label: "Bedtime Calm", age: "4-5" } },
    $: (selector) => elements[selector] || null,
    showView: (name) => {
      switchedTo = name;
    },
    applyFirstStorySpark: (sparkName) => {
      appliedSpark = sparkName;
      elements["#age"].value = "4-5";
      elements["#parent-confirm"].checked = false;
    },
    setStatus: (_el, msg) => {
      statusMessage = msg;
    },
  };
  vm.runInNewContext(
    `${app.slice(helperStart, fnEnd)}
     globalThis.__result = applyLandingPresetParams("?age=1-2&spark=moon");`,
    sandbox
  );
  assert.equal(sandbox.__result, true);
  assert.equal(switchedTo, "create");
  assert.equal(appliedSpark, "moon");
  assert.equal(elements["#age"].value, "1-2");
  assert.equal(elements["#parent-confirm"].checked, false);
  assert.match(statusMessage, /1–2 years/);

  // Age-only invite preset must survive picking a spark afterwards
  const sparkFnStart = app.indexOf("let invitedAgePreset =");
  const sparkFnEnd = app.indexOf("function escapeHtml(", sparkFnStart);
  assert.ok(sparkFnStart > 0 && sparkFnEnd > sparkFnStart);
  const ageOnlyElements = {
    '.view[data-view="create"]': { classList: { contains: () => true } },
    "#age": { value: "" },
    "#interests": { value: "" },
    "#characters": { value: "" },
    "#lesson": { value: "" },
    "#parent-confirm": { checked: true },
    "#form-status": { textContent: "" },
    "#nickname": { focus() {} },
  };
  const ageOnlySandbox = {
    URL,
    URLSearchParams,
    window: { location: { origin: "https://storybox.example", search: "?age=1-2" } },
    firstStorySparks: {
      waldkindergarten: {
        label: "Swiss Waldkindergarten",
        age: "4-5",
        interests: "mossy trails",
        characters: "squirrel",
        lesson: "wonder",
        mood: "gentle adventure",
      },
    },
    $: (selector) => ageOnlyElements[selector] || null,
    $$: () => [],
    showView() {},
    setStatus() {},
    trackPilotEvent() {},
  };
  vm.runInNewContext(
    `${app.slice(sparkFnStart, sparkFnEnd)}
     ${app.slice(helperStart, fnEnd)}
     applyLandingPresetParams("?age=1-2");
     applyFirstStorySpark("waldkindergarten");`,
    ageOnlySandbox
  );
  assert.equal(ageOnlyElements["#age"].value, "1-2");
  assert.equal(ageOnlyElements["#parent-confirm"].checked, false);
});

test("pilot-metrics validates bounded anonymous feedback notes and surfaces them for admin", async () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");

  assert.ok(ALLOWED_PILOT_EVENTS.has("story_feedback_note"));
  assert.equal(MAX_FEEDBACK_NOTE_LENGTH, 500);
  assert.match(html, /<textarea[^>]*id="story-feedback-note"[^>]*maxlength="500"/);
  assert.match(html, /id="story-feedback-note-count"/);
  assert.match(html, /id="story-feedback-note-submit"/);
  assert.match(html, /id="admin-feedback-notes"/);
  assert.match(app, /event:\s*"story_feedback_note"/);

  // Sanitization strips control chars, collapses whitespace, and caps at 500 chars
  assert.equal(sanitizeFeedbackNote("  Loved\u0000 the\r\nwatercolor\tfox!\u007F  "), "Loved the watercolor fox!");
  assert.equal(sanitizeFeedbackNote("\u0000\u0007   \n\t"), "");
  assert.equal(sanitizeFeedbackNote(null), "");
  const longInput = `  ${"a".repeat(620)}  `;
  const cleanedLong = sanitizeFeedbackNote(longInput);
  assert.equal(cleanedLong.length, 500);

  assert.equal(normalizeFeedbackSentiment("positive"), "positive");
  assert.equal(normalizeFeedbackSentiment("negative"), "negative");
  assert.equal(normalizeFeedbackSentiment("evil", "story_feedback_positive"), "positive");
  assert.equal(normalizeFeedbackSentiment("evil"), "");

  // Handler rejects empty or control-only story_feedback_note with 400
  const emptyNoteRes = await pilotMetrics(
    new Request("https://storybox.example/api/pilot-metrics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://storybox.example",
      },
      body: JSON.stringify({ event: "story_feedback_note", sentiment: "positive", note: " \u0000\n " }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(emptyNoteRes.status, 400);

  const piiNoteRes = await pilotMetrics(
    new Request("https://storybox.example/api/pilot-metrics", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "https://storybox.example",
      },
      body: JSON.stringify({
        event: "story_feedback_note",
        sentiment: "positive",
        note: "Email me at parent@example.com about this",
      }),
    }),
    { ip: "127.0.0.1" }
  );
  assert.equal(piiNoteRes.status, 400);
  assert.equal(containsFeedbackPii("Great for our 20 minute drive!"), false);
  assert.equal(containsFeedbackPii("Loved this on a 15 min way home"), false);
  assert.equal(containsFeedbackPii("Call 555-123-4567"), true);

  // Storage records bounded anonymous notes (no visitor_id) and returns newest first in admin dashboard
  const blobs = new Map();
  let version = 0;
  const memStore = {
    async get(key) {
      return blobs.has(key) ? structuredClone(blobs.get(key).data) : null;
    },
    async getWithMetadata(key) {
      if (!blobs.has(key)) return null;
      const entry = blobs.get(key);
      return { data: structuredClone(entry.data), etag: entry.etag, metadata: {} };
    },
    async set(key, value, opts = {}) {
      if (opts.onlyIfNew && blobs.has(key)) return { modified: false };
      if (opts.onlyIfMatch && blobs.get(key)?.etag !== opts.onlyIfMatch) return { modified: false };
      const etag = `v${++version}`;
      blobs.set(key, { data: value, etag });
      return { modified: true, etag };
    },
    async setJSON(key, value, opts = {}) {
      return this.set(key, structuredClone(value), opts);
    },
    async delete(key) {
      blobs.delete(key);
    },
  };

  const t1 = new Date("2026-12-28T10:00:00.000Z");
  const t2 = new Date("2026-12-28T10:05:00.000Z");
  assert.equal(await recordFeedbackNote(memStore, { sentiment: "positive", note: "   " }, t1), null);
  const first = await recordFeedbackNote(
    memStore,
    { sentiment: "positive", note: "My toddler loved the sleepy owl!" },
    t1
  );
  const second = await recordFeedbackNote(
    memStore,
    { sentiment: "negative", note: "Chapter 2\n\u0000 felt a bit long" },
    t2
  );
  assert.equal(first.note, "My toddler loved the sleepy owl!");
  assert.equal(second.note, "Chapter 2 felt a bit long");
  assert.equal("visitor_id" in first, false);

  await recordMetricEvent(memStore, "story_feedback_note", "", t2);
  const dashboard = await readDashboardData(memStore, t2);
  assert.equal(dashboard.totals.story_feedback_note, 1);
  assert.equal(dashboard.feedbackNotes.length, 2);
  assert.equal(dashboard.feedbackNotes[0].note, "Chapter 2 felt a bit long");
  assert.equal(dashboard.feedbackNotes[0].sentiment, "negative");
  assert.equal(dashboard.feedbackNotes[1].note, "My toddler loved the sleepy owl!");
  assert.equal(dashboard.feedbackNotes[1].sentiment, "positive");
  assert.equal(
    [...blobs.keys()].some((k) => k.startsWith("unique/story_feedback") || k.startsWith("daily-unique/")),
    false
  );
});

test("True Multi-Spread Art Consistency sanitizes style anchors, locks watercolor palette, and anchors spreads 2..N to Spread 1", async () => {
  const validPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

  const anchor = sanitizeStyleAnchorReference({
    spread_index: 0,
    image_data_url: validPng,
    palette_hint: "#f1e4cf, #8aa17f, #d79c59, #5a7496",
  });
  assert.deepEqual(anchor, {
    spread_index: 0,
    image_data_url: validPng,
    palette_hint: "#f1e4cf, #8aa17f, #d79c59, #5a7496",
  });

  assert.equal(sanitizeStyleAnchorReference(null), null);
  assert.equal(sanitizeStyleAnchorReference({ spread_index: -1, image_data_url: validPng }), null);
  assert.equal(sanitizeStyleAnchorReference({ spread_index: 0, image_data_url: "https://example.com/a.png" }), null);
  assert.equal(
    sanitizeStyleAnchorReference({ spread_index: 0, image_data_url: `data:image/png;base64,${"A".repeat(460000)}` }),
    null
  );

  const anchoredPrompt = buildIllustrationPrompt({
    title: "The Paper Boat",
    chapters: [
      { title: "One", text: "Milo folded a tiny cream paper boat by the window. Rain tapped gently on the sill." },
      { title: "Two", text: "The boat sailed past mossy stones and willow roots in the sunlit stream." },
    ],
    chapterIndex: 1,
    spreadIndex: 1,
    visualBible: "Milo wears a soft mustard raincoat and red boots.",
    styleAnchorPalette: "#f1e4cf, #8aa17f, #d79c59",
    hasStyleAnchor: true,
  });
  assert.match(anchoredPrompt, /Locked picture-book watercolor palette.*#f1e4cf, #8aa17f, #d79c59/);
  assert.match(anchoredPrompt, /Series continuity: match the attached Spread 1 style anchor/);

  const unanchoredPrompt = buildIllustrationPrompt({
    title: "The Paper Boat",
    chapters: [{ title: "One", text: "Milo folded a tiny cream paper boat." }],
    chapterIndex: 0,
    spreadIndex: 0,
  });
  assert.doesNotMatch(unanchoredPrompt, /Series continuity: match the attached Spread 1 style anchor/);

  const origFetch = globalThis.fetch;
  const origKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-key";
  try {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(
        JSON.stringify({
          choices: [{ message: { images: [{ image_url: { url: validPng } }] } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const rendered = await openrouterIllustration(anchoredPrompt, { styleAnchor: anchor });
    assert.equal(rendered.styleAnchorApplied, true);
    assert.equal(rendered.endpoint, "chat/completions");
    assert.equal(rendered.referenceHashes.length, 1);
    assert.match(calls[0].url, /\/chat\/completions$/);
    const content = calls[0].body.messages[0].content;
    assert.ok(content.some((part) => part.type === "image_url" && part.image_url?.url === validPng));
    assert.ok(content.some((part) => part.type === "text" && /do NOT copy or repeat this layout/i.test(part.text)));

    // Fallback to /images when multimodal endpoint is unavailable
    let fallbackStep = 0;
    globalThis.fetch = async (url) => {
      fallbackStep += 1;
      if (fallbackStep === 1) return new Response("unavailable", { status: 503 });
      assert.match(String(url), /\/images$/);
      return new Response(
        JSON.stringify({ data: [{ b64_json: Buffer.from("pngdata").toString("base64"), media_type: "image/png" }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };
    const fallback = await openrouterIllustration(anchoredPrompt, { styleAnchor: anchor });
    assert.equal(fallback.styleAnchorApplied, false);
    assert.equal(fallback.endpoint, "images");
  } finally {
    globalThis.fetch = origFetch;
    if (origKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = origKey;
  }

  const fnSource = fs.readFileSync(new URL("../netlify/functions/illustrate-chapter.mjs", import.meta.url), "utf8");
  const appSource = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  assert.match(fnSource, /sanitizeStyleAnchorReference\(body\.style_anchor\)/);
  assert.match(fnSource, /rawStyleAnchor\.spread_index !== spreadIndex/);
  assert.match(fnSource, /moderateIllustrationPromptInput\(prompt, characterReferences, styleAnchor\)/);
  assert.match(fnSource, /X-Storybox-Style-Anchor-Applied/);
  assert.match(appSource, /function extractDominantWatercolorPalette/);
  assert.match(appSource, /function buildStyleAnchorFromBlob/);
  assert.match(appSource, /if \(pending\.includes\(0\)\)/);
  assert.match(appSource, /style_anchor: activeStyleAnchor/);
  assert.match(appSource, /styleAnchorDowngradedCount/);
  assert.match(appSource, /const reanchorBook = needsRefresh\(existingRecords\[0\]\)/);
});

test("Storybox Learn enforces quality review, Take it offline companion, privacy boundary, and reversible overrides", async () => {
  const {
    getPublicLearnCatalog,
    getPublicLearnThumbnail,
    sanitizeOfflineCompanion,
    sanitizeQualityReview,
    validateLearnPublication,
  } = await import("../netlify/lib/learn.mjs");
  const { handleLearnRequest } = await import("../netlify/functions/learn.mjs");
  const {
    upsertEditorialInboxItem,
    updateEditorialInboxItem,
  } = await import("../netlify/lib/editorial-inbox.mjs");

  const passingScores = {
    accuracy: 5,
    developmentalFit: 5,
    learningDesign: 5,
    craft: 5,
    safety: 5,
    accessibility: 4,
    culturalCare: 4,
  };
  assert.equal(sanitizeQualityReview({ scores: passingScores }).passed, true);
  assert.equal(
    sanitizeQualityReview({ scores: { ...passingScores, safety: 3 } }).passed,
    false
  );
  assert.equal(
    sanitizeOfflineCompanion({ title: "Walk", activity: "", materials: ["Spoons"], prompts: ["Count"] }),
    null
  );

  const records = new Map();
  const store = {
    async get(key) {
      return records.has(key) ? structuredClone(records.get(key)) : null;
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: [...records.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };

  const tinyPng = `data:image/png;base64,${Buffer.from("learn-thumb").toString("base64")}`;
  const videoHash = "1".repeat(64);
  const captionsHash = "2".repeat(64);
  const sceneHash = "3".repeat(64);
  const submitted = await upsertEditorialInboxItem(
    {
      id: "math-pattern-boat",
      title: "The Red Paper Boat Pattern Walk",
      contentType: "math-adventure",
      ageBand: "2-3",
      topic: "math",
      learningGoal: "Notice and continue an AB repeating pattern using everyday objects.",
      qualityRubric: "Accuracy 25/25; developmental fit 25/25; craft 25/25; accessibility 25/25.",
      directorNote: "Internal director pacing note",
      estimatedCostUsd: "$0.14",
      sessionUrl: "https://app.devin.ai/sessions/internal-only",
      transcript: "Pippa places one red leaf, then one smooth pebble, then one red leaf.",
      parentGuide: {
        whyItMatters: "Early pattern recognition lays the foundation for algebraic reasoning.",
        talkAbout: ["What comes next after the pebble?", "Where do you see repeating patterns at home?"],
        tryTogether: "Line up two kinds of kitchen spoons in a repeating AB pattern.",
      },
      offlineCompanion: {
        title: "Kitchen & Porch Pattern Walk",
        activity: "Collect six small safe objects of two kinds and take turns building and extending repeating patterns on the table.",
        materials: ["3 wooden spoons", "3 cups", "Blank paper and crayon"],
        prompts: ["Which piece belongs next?", "Can you make a new pattern for me to guess?"],
        drawingPrompt: "Draw your favorite repeating pattern below.",
      },
      standardsAlignments: [
        {
          frameworkId: "head-start-elof",
          code: "IT-C / P-MATH",
          description: "Recognizes, duplicates, and extends simple repeating patterns.",
        },
        {
          frameworkId: "lehrplan-21",
          code: "MA.1",
          description: "Explores regularity and patterns through concrete objects.",
        },
      ],
      sourceNotes: [
        {
          title: "Head Start Early Learning Outcomes Framework",
          organization: "HHS Office of Head Start",
          url: "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
          note: "Birth-to-five math progression reference.",
        },
      ],
      thumbnailDataUrl: tinyPng,
      artProvenance: {
        model: "google/gemini-image",
        prompt: "Calm watercolor red paper boat with leaf and pebble pattern.",
        sourceRecord: "factory/output/math-pattern-boat/manifest.json",
        contentHash: createHash("sha256").update(tinyPng).digest("hex"),
        license: "original-storybox",
        generationSettings: "16:9 watercolor; original Storybox cast.",
        rightsRecord: "factory/output/math-pattern-boat/rights.json",
        containsChildPhoto: false,
        livingArtistImitation: false,
        thirdPartyFranchise: false,
      },
      sceneProvenance: {
        model: "google/gemini-image",
        prompt: "Original watercolor math adventure scenes.",
        sourceRecord: `https://cdn.example.com/scene-${sceneHash.slice(0, 16)}.json`,
        contentHash: sceneHash,
        license: "original-storybox",
        generationSettings: "16:9 watercolor; original Storybox cast.",
        rightsRecord: "factory/output/math-pattern-boat/rights.json",
        containsChildPhoto: false,
        livingArtistImitation: false,
        thirdPartyFranchise: false,
      },
      videoUrl: `https://cdn.example.com/math-${videoHash.slice(0, 16)}.mp4`,
      captionsUrl: `https://cdn.example.com/math-${captionsHash.slice(0, 16)}.srt`,
      mediaIntegrity: {
        videoSha256: videoHash,
        captionsSha256: captionsHash,
      },
    },
    { store }
  );

  // Unpublished items never appear in public Learn
  const beforePublish = await getPublicLearnCatalog({ store });
  assert.equal(beforePublish.items.length, 0);
  assert.equal(await getPublicLearnThumbnail("math-pattern-boat", { store }), null);

  // Publish with passing 7-part quality review + reversible editorial override
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      status: "published",
      rating: 5,
      editorNote: "Private admin note that must never leak.",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
      editorialOverrides: {
        learningGoal: "Spot, name, and extend an AB pattern together using household objects.",
      },
    },
    { store }
  );

  const afterPublish = await getPublicLearnCatalog({ store });
  assert.equal(afterPublish.items.length, 1);
  assert.equal(
    afterPublish.items[0].learningGoal,
    "Spot, name, and extend an AB pattern together using household objects."
  );
  assert.equal("editorNote" in afterPublish.items[0], false);
  assert.equal("directorNote" in afterPublish.items[0], false);
  assert.equal("sessionUrl" in afterPublish.items[0], false);
  assert.equal("estimatedCostUsd" in afterPublish.items[0], false);
  assert.equal("revisionId" in afterPublish.items[0], false);
  assert.equal(afterPublish.items[0].offlineCompanion.title, "Kitchen & Porch Pattern Walk");
  assert.ok(afterPublish.mathPaths.length >= 6);
  assert.match(afterPublish.standardsDisclaimer, /not affiliated with or endorsed/i);

  // Reverting editorialOverrides on a published item without reconfirming moves it back to inbox
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      editorialOverrides: null,
    },
    { store }
  );
  assert.equal((await getPublicLearnCatalog({ store })).items.length, 0);

  // Re-confirming publish restores the Director's untouched original cut in public Learn
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
    },
    { store }
  );
  const afterRevert = await getPublicLearnCatalog({ store });
  assert.equal(
    afterRevert.items[0].learningGoal,
    "Notice and continue an AB repeating pattern using everyday objects."
  );

  // Saving unchanged inherited Learn fields on a published item preserves published status
  const unchangedSave = await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      editorialOverrides: {
        learningGoal: "Notice and continue an AB repeating pattern using everyday objects.",
        topic: "math",
      },
    },
    { store }
  );
  assert.equal(unchangedSave.item.status, "published");
  assert.equal((await getPublicLearnCatalog({ store })).items.length, 1);

  // Explicitly clearing an override field clears it instead of reviving prior content
  const clearedTranscript = await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      editorialOverrides: { transcript: "" },
    },
    { store }
  );
  assert.equal(clearedTranscript.item.transcript, "");
  assert.equal(clearedTranscript.item.status, "inbox");

  // Restore Director's untouched original cut and reconfirm publish for HTTP handler checks
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      editorialOverrides: null,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
    },
    { store }
  );

  // Clearing qualityReview removes passing score and hides item from public Learn
  const clearedReview = await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      qualityReview: null,
    },
    { store }
  );
  assert.equal(clearedReview.item.qualityReview, null);
  assert.equal((await getPublicLearnCatalog({ store })).items.length, 0);

  // Restore passing review for HTTP handler checks
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: submitted.item.revisionId,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
    },
    { store }
  );

  // Revision-bound thumbnail guard prevents serving a mismatched revision's artwork
  const { getEditorialInboxThumbnail } = await import("../netlify/lib/editorial-inbox.mjs");
  assert.equal(
    await getEditorialInboxThumbnail("math-pattern-boat", {
      revisionId: "wrong-revision-id",
      store,
    }),
    null
  );

  // HTTP handler checks
  const methodRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn", { method: "POST" }),
    { store }
  );
  assert.equal(methodRes.status, 405);

  const catalogRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn"),
    { store }
  );
  assert.equal(catalogRes.status, 200);
  const catalogJson = await catalogRes.json();
  assert.equal(catalogJson.items.length, 1);

  const thumbRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?thumbnail=math-pattern-boat"),
    { store }
  );
  assert.equal(thumbRes.status, 200);
  assert.equal(thumbRes.headers.get("content-type"), "image/png");

  // Public Learn video & captions streaming (only for published items; auto-converts SRT to WebVTT)
  const {
    EDITORIAL_MEDIA_CHUNK_SIZE,
    putEditorialVideoChunk,
    putEditorialVideoManifest,
    putEditorialCaptions,
  } = await import("../netlify/lib/editorial-inbox.mjs");
  const rawStore = {
    blobs: new Map(),
    meta: new Map(),
    async get(key, opts) {
      if (records.has(key)) return structuredClone(records.get(key));
      if (!this.blobs.has(key)) return null;
      const bytes = this.blobs.get(key);
      if (opts?.type === "arrayBuffer") return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      return bytes;
    },
    async getMetadata(key) {
      if (!this.blobs.has(key)) return null;
      return { metadata: this.meta.get(key) || {} };
    },
    async set(key, value, opts) {
      this.blobs.set(key, Buffer.isBuffer(value) ? Buffer.from(value) : Buffer.from(value));
      if (opts?.metadata) this.meta.set(key, structuredClone(opts.metadata));
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: [...records.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };
  const sampleVideo = Buffer.from("0123456789abcdefSTORYBOX_LEARN_MP4");
  const sampleSrt = "1\n00:00:00,000 --> 00:00:03,250\nTap, tap, glow!\n";
  const sampleVideoSha = createHash("sha256").update(sampleVideo).digest("hex");
  const sampleSrtSha = createHash("sha256").update(Buffer.from(sampleSrt, "utf8")).digest("hex");
  await putEditorialVideoChunk("math-pattern-boat", 0, sampleVideo, { store: rawStore });
  await putEditorialVideoManifest(
    "math-pattern-boat",
    {
      totalBytes: sampleVideo.length,
      chunkSize: EDITORIAL_MEDIA_CHUNK_SIZE,
      chunkCount: 1,
      contentType: "video/mp4",
      sha256: sampleVideoSha,
      filename: "math-pattern-boat.mp4",
    },
    { store: rawStore }
  );
  await putEditorialCaptions("math-pattern-boat", Buffer.from(sampleSrt, "utf8"), { store: rawStore });
  const hostedSubmission = await upsertEditorialInboxItem(
    {
      ...submitted.item,
      videoUrl: `https://example.test/math-${sampleVideoSha.slice(0, 16)}.mp4`,
      captionsUrl: `https://example.test/math-${sampleSrtSha.slice(0, 16)}.srt`,
      hostedVideo: true,
      hostedCaptions: true,
      videoFileName: "math-pattern-boat.mp4",
      captionsFileName: "math-pattern-boat.srt",
      mediaIntegrity: {
        videoSha256: sampleVideoSha,
        captionsSha256: sampleSrtSha,
        videoBytes: sampleVideo.length,
        durationSeconds: 58,
      },
    },
    { store: rawStore }
  );
  // Draft item must NOT serve public video or captions before publish
  const unpubVideoRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?video=math-pattern-boat"),
    { store: rawStore }
  );
  assert.equal(unpubVideoRes.status, 404);
  const unpubCapRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?captions=math-pattern-boat"),
    { store: rawStore }
  );
  assert.equal(unpubCapRes.status, 404);

  // Re-publish and verify rewritten public URLs, Range streaming, HEAD, and WebVTT captions
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: hostedSubmission.item.revisionId,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
    },
    { store: rawStore }
  );
  const pubCatalogRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn"),
    { store: rawStore }
  );
  const pubCatalogJson = await pubCatalogRes.json();
  assert.equal(pubCatalogJson.items[0].videoUrl, "/api/learn?video=math-pattern-boat");
  assert.equal(pubCatalogJson.items[0].captionsUrl, "/api/learn?captions=math-pattern-boat");

  const pubVideoRangeRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?video=math-pattern-boat", {
      headers: { range: "bytes=0-15" },
    }),
    { store: rawStore }
  );
  assert.equal(pubVideoRangeRes.status, 206);
  assert.equal(pubVideoRangeRes.headers.get("content-type"), "video/mp4");
  assert.equal(pubVideoRangeRes.headers.get("content-range"), `bytes 0-15/${sampleVideo.length}`);
  assert.equal(Buffer.from(await pubVideoRangeRes.arrayBuffer()).toString("utf8"), "0123456789abcdef");

  const pubVideoFullRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?video=math-pattern-boat"),
    { store: rawStore }
  );
  assert.equal(pubVideoFullRes.status, 200);
  assert.equal(pubVideoFullRes.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  assert.equal(Buffer.from(await pubVideoFullRes.arrayBuffer()).toString("utf8"), sampleVideo.toString("utf8"));

  const pubVideoHeadRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?video=math-pattern-boat", { method: "HEAD" }),
    { store: rawStore }
  );
  assert.equal(pubVideoHeadRes.status, 200);
  assert.equal(pubVideoHeadRes.headers.get("content-length"), String(sampleVideo.length));

  const pubCapRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?captions=math-pattern-boat"),
    { store: rawStore }
  );
  assert.equal(pubCapRes.status, 200);
  assert.equal(pubCapRes.headers.get("cache-control"), "public, max-age=0, must-revalidate");
  assert.match(pubCapRes.headers.get("content-type") || "", /text\/vtt/);
  const pubCapText = await pubCapRes.text();
  assert.match(pubCapText, /^WEBVTT\n\n/);
  assert.match(pubCapText, /00:00:00\.000 --> 00:00:03\.250/);

  // Published revision with a DIFFERENT hash must not expose an earlier revision's hosted upload
  const externalVideoSha = "a".repeat(64);
  const externalCapSha = "b".repeat(64);
  const extSub = await upsertEditorialInboxItem(
    {
      ...submitted.item,
      videoUrl: `https://example.test/external-${externalVideoSha.slice(0, 16)}.mp4`,
      captionsUrl: `https://example.test/external-${externalCapSha.slice(0, 16)}.srt`,
      mediaIntegrity: { videoSha256: externalVideoSha, captionsSha256: externalCapSha },
    },
    { store: rawStore }
  );
  await updateEditorialInboxItem(
    "math-pattern-boat",
    {
      revisionId: extSub.item.revisionId,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
    },
    { store: rawStore }
  );
  const staleHostedVideoRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?video=math-pattern-boat"),
    { store: rawStore }
  );
  assert.equal(staleHostedVideoRes.status, 404);
  const staleHostedCapRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?captions=math-pattern-boat"),
    { store: rawStore }
  );
  assert.equal(staleHostedCapRes.status, 404);

  assert.throws(
    () => validateLearnPublication({ ...afterRevert.items[0], offlineCompanion: null }, { passed: true }),
    /Take it offline/
  );

  const htmlSource = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const appSource = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");
  assert.match(htmlSource, /data-view-link="learn"/);
  assert.match(htmlSource, /id="view-learn"/);
  assert.match(htmlSource, /id="learn-detail-modal"/);
  assert.match(appSource, /function printLearnOfflineCompanion/);
  assert.match(appSource, /function renderEditorialLearnStudio/);
});

test("Git-backed Editorial Inbox loads Day 1 in inbox state and layers Netlify Blobs review state", async () => {
  const {
    clearGitEditorialInboxCache,
    getEditorialInboxThumbnail,
    listEditorialInboxItems,
    loadGitEditorialInboxItems,
    sanitizeGitEditorialItem,
    upsertEditorialInboxItem,
  } = await import("../netlify/lib/editorial-inbox.mjs");
  const { handleEditorialInboxRequest } = await import(
    "../netlify/functions/editorial-inbox.mjs"
  );
  const { handleLearnRequest } = await import("../netlify/functions/learn.mjs");

  clearGitEditorialInboxCache();

  // Strict load verifies every committed JSON in data/editorial-inbox/
  const gitMap = loadGitEditorialInboxItems({ strict: true, useCache: false });
  assert.equal(gitMap.has("ep01-red-paper-boat"), true);
  const seeded = gitMap.get("ep01-red-paper-boat");
  assert.equal(seeded.title, "Pippa & Bramble | The Red Paper Boat of Willow Creek");
  assert.equal(seeded.status, "inbox");
  assert.equal(seeded.gitBacked, true);
  assert.match(seeded.revisionId, /^git-[a-f0-9]{16}$/);
  assert.equal(seeded.topic, "math");
  assert.equal(seeded.ageBand, "4-5");
  assert.ok(seeded.learningGoal.length > 20);
  assert.match(seeded.transcript, /cherry-red paper/i);
  assert.match(seeded.transcript, /five smooth stepping stones/i);
  assert.ok(seeded.parentGuide?.talkAbout?.length >= 3);
  assert.ok(seeded.offlineCompanion?.materials?.length >= 3);
  assert.ok(seeded.standardsAlignments?.length >= 2);
  assert.ok(seeded.sourceNotes?.length >= 2);
  assert.equal("qualityReview" in seeded, false);
  assert.ok(seeded.qualityRubric.includes("Accuracy & source integrity"));

  // Deterministic revisionId across repeated loads
  const reloaded = loadGitEditorialInboxItems({ strict: true, useCache: false });
  assert.equal(reloaded.get("ep01-red-paper-boat").revisionId, seeded.revisionId);

  // Git items can never auto-publish or pre-approve editorial qualityReview even if JSON tries
  const forcedInbox = sanitizeGitEditorialItem({
    id: "no-auto-publish",
    title: "Never Auto-Publish",
    ageBand: "4-5",
    status: "published",
    rating: 5,
    editorNote: "Should be ignored",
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
      notes: "Producer self-score must never satisfy editorial review",
    },
  });
  assert.equal(forcedInbox.status, "inbox");
  assert.equal(forcedInbox.rating, null);
  assert.equal(forcedInbox.editorNote, "");
  assert.equal(forcedInbox.reviewedAt, null);
  assert.equal("qualityReview" in forcedInbox, false);

  // Thumbnail file path traversal is rejected
  assert.throws(
    () =>
      sanitizeGitEditorialItem(
        {
          id: "traversal-test",
          title: "Traversal Test",
          ageBand: "4-5",
          thumbnailFile: "../../package.json",
        },
        {
          gitInboxDir: new URL("../data/editorial-inbox", import.meta.url).pathname,
        }
      ),
    /stay inside the editorial inbox directory/
  );

  // In-memory Netlify Blobs mock store (empty — no Director POST, no bearer token)
  const records = new Map();
  const store = {
    async get(key) {
      return records.has(key) ? structuredClone(records.get(key)) : null;
    },
    async getMetadata() {
      return null;
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: [...records.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };
  const adminAuthorize = async () => ({ ok: true, mode: "admin", auth: null });

  // Day 1 appears in Jason's Editorial Inbox automatically with no bearer token
  const inboxRes = await handleEditorialInboxRequest(
    new Request("https://storybox-studio.netlify.app/api/editorial-inbox?status=inbox"),
    { authorize: adminAuthorize, store }
  );
  assert.equal(inboxRes.status, 200);
  const inboxData = await inboxRes.json();
  const day1 = inboxData.items.find((entry) => entry.id === "ep01-red-paper-boat");
  assert.ok(day1);
  assert.equal(day1.status, "inbox");
  assert.equal("thumbnailDataUrl" in day1, false);
  assert.equal(day1.thumbnailUrl, "/api/editorial-inbox?thumbnail=ep01-red-paper-boat");
  assert.equal(day1.qualityReview, null);

  // Thumbnail endpoint serves the committed JPEG artwork
  const thumbRes = await handleEditorialInboxRequest(
    new Request("https://storybox-studio.netlify.app/api/editorial-inbox?thumbnail=ep01-red-paper-boat"),
    { authorize: adminAuthorize, store }
  );
  assert.equal(thumbRes.status, 200);
  assert.equal(thumbRes.headers.get("content-type"), "image/jpeg");
  assert.ok((await thumbRes.arrayBuffer()).byteLength > 10000);

  // Unpublished Git-backed item never leaks into public /api/learn
  const publicBeforeRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn"),
    { store }
  );
  const publicBefore = await publicBeforeRes.json();
  assert.equal(publicBefore.items.some((entry) => entry.id === "ep01-red-paper-boat"), false);

  // Admin layers rating, revision notes, and editorial override in Blobs while preserving qualityReview
  const ratedRes = await handleEditorialInboxRequest(
    new Request("https://storybox-studio.netlify.app/api/editorial-inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "ep01-red-paper-boat",
        revisionId: day1.revisionId,
        rating: 5,
        editorNote: "Beautiful calm pacing — ready for Learn.",
        editorialOverrides: {
          learningGoal: "Fold a square into triangles and count five stepping stones together.",
        },
      }),
    }),
    { authorize: adminAuthorize, store }
  );
  assert.equal(ratedRes.status, 200);
  const ratedJson = await ratedRes.json();
  assert.equal(ratedJson.item.rating, 5);
  assert.equal(ratedJson.item.editorNote, "Beautiful calm pacing — ready for Learn.");
  assert.equal(
    ratedJson.item.learningGoal,
    "Fold a square into triangles and count five stepping stones together."
  );
  assert.equal(ratedJson.item.qualityReview, null);
  assert.equal(records.has("item/ep01-red-paper-boat"), false);

  // Publishing without an independent admin qualityReview never exposes Day 1 in public /api/learn
  const publishWithoutQualityRes = await handleEditorialInboxRequest(
    new Request("https://storybox-studio.netlify.app/api/editorial-inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "ep01-red-paper-boat",
        revisionId: day1.revisionId,
        status: "published",
        trustClearances: { moderation: true, rights: true, provider: true },
      }),
    }),
    { authorize: adminAuthorize, store }
  );
  assert.equal(publishWithoutQualityRes.status, 200);
  const publicWithoutQuality = await (
    await handleLearnRequest(
      new Request("https://storybox-studio.netlify.app/api/learn"),
      { store }
    )
  ).json();
  assert.equal(
    publicWithoutQuality.items.some((entry) => entry.id === "ep01-red-paper-boat"),
    false
  );

  // Admin publishes Day 1 only after providing an explicit 7-part editorial qualityReview + trust clearances
  const publishRes = await handleEditorialInboxRequest(
    new Request("https://storybox-studio.netlify.app/api/editorial-inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "ep01-red-paper-boat",
        revisionId: day1.revisionId,
        status: "published",
        trustClearances: { moderation: true, rights: true, provider: true },
        qualityReview: {
          scores: {
            accuracy: 5,
            developmentalFit: 5,
            learningDesign: 4,
            craft: 5,
            safety: 5,
            accessibility: 5,
            culturalCare: 4,
          },
          notes: "Independently reviewed by editorial.",
        },
      }),
    }),
    { authorize: adminAuthorize, store }
  );
  assert.equal(publishRes.status, 200);
  const publishedJson = await publishRes.json();
  assert.equal(publishedJson.item.status, "published");

  // Published Day 1 now appears in public /api/learn with editorial override and thumbnail
  const publicAfterRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn"),
    { store }
  );
  const publicAfter = await publicAfterRes.json();
  const publicDay1 = publicAfter.items.find((entry) => entry.id === "ep01-red-paper-boat");
  assert.ok(publicDay1);
  assert.equal(
    publicDay1.learningGoal,
    "Fold a square into triangles and count five stepping stones together."
  );
  assert.equal("editorNote" in publicDay1, false);
  assert.equal("directorNote" in publicDay1, false);

  const publicThumbRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?thumbnail=ep01-red-paper-boat"),
    { store }
  );
  assert.equal(publicThumbRes.status, 200);
  assert.equal(publicThumbRes.headers.get("content-type"), "image/jpeg");

  // Archiving and deleting hides the Git-backed revision via Blobs deletion marker
  const archiveRes = await handleEditorialInboxRequest(
    new Request("https://storybox-studio.netlify.app/api/editorial-inbox", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: "ep01-red-paper-boat",
        revisionId: day1.revisionId,
        status: "archived",
      }),
    }),
    { authorize: adminAuthorize, store }
  );
  assert.equal(archiveRes.status, 200);

  const deleteRes = await handleEditorialInboxRequest(
    new Request(
      `https://storybox-studio.netlify.app/api/editorial-inbox?id=ep01-red-paper-boat&revision=${encodeURIComponent(
        day1.revisionId
      )}`,
      { method: "DELETE" }
    ),
    { authorize: adminAuthorize, store }
  );
  assert.equal(deleteRes.status, 200);

  const afterDelete = await listEditorialInboxItems({ store });
  assert.equal(afterDelete.items.some((entry) => entry.id === "ep01-red-paper-boat"), false);
  assert.equal(await getEditorialInboxThumbnail("ep01-red-paper-boat", { store }), null);

  // A new Git revision (changed content) gets a new deterministic revisionId and re-enters inbox
  const revisedGit = await listEditorialInboxItems({
    store,
    gitItems: [
      {
        id: "ep01-red-paper-boat",
        title: "Pippa & Bramble | The Red Paper Boat of Willow Creek (Cut 2)",
        ageBand: "4-5",
      },
    ],
  });
  const revisedItem = revisedGit.items.find((entry) => entry.id === "ep01-red-paper-boat");
  assert.ok(revisedItem);
  assert.notEqual(revisedItem.revisionId, day1.revisionId);
  assert.equal(revisedItem.status, "inbox");
  assert.equal(revisedItem.rating, null);

  // Newer Git revision overrides an older Director Blob submission, and deleting a Blob submission unmasks Git
  const collisionRecords = new Map();
  const collisionStore = {
    async get(key) {
      return collisionRecords.has(key) ? structuredClone(collisionRecords.get(key)) : null;
    },
    async setJSON(key, value) {
      collisionRecords.set(key, structuredClone(value));
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: [...collisionRecords.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };
  await collisionStore.setJSON("item/ep02-collision", {
    id: "ep02-collision",
    revisionId: "blob-old-rev",
    title: "Director Older Blob Cut",
    ageBand: "4-5",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const newerGitList = await listEditorialInboxItems({
    store: collisionStore,
    gitItems: [
      {
        id: "ep02-collision",
        title: "Newer Git Cut",
        ageBand: "4-5",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  });
  assert.equal(newerGitList.items.length, 1);
  assert.equal(newerGitList.items[0].title, "Newer Git Cut");

  // Retrying the superseded Director Blob delivery does not overwrite or hide the newer Git revision
  await collisionStore.setJSON("item/ep02-collision", {
    id: "ep02-collision",
    submissionId: "dir-sub-old-1",
    revisionId: "blob-old-rev",
    title: "Director Older Blob Cut",
    ageBand: "4-5",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const retryResult = await upsertEditorialInboxItem(
    {
      id: "ep02-collision",
      submissionId: "dir-sub-old-1",
      title: "Director Older Blob Cut",
      ageBand: "4-5",
    },
    {
      store: collisionStore,
      gitItems: [
        {
          id: "ep02-collision",
          title: "Newer Git Cut",
          ageBand: "4-5",
          updatedAt: "2026-01-02T00:00:00.000Z",
        },
      ],
    }
  );
  assert.equal(retryResult.item.title, "Newer Git Cut");
  assert.equal(retryResult.created, false);

  // If the Blob submission is newer but deleted, the non-deleted Git revision is surfaced
  await collisionStore.setJSON("item/ep02-collision", {
    id: "ep02-collision",
    revisionId: "blob-newer-rev",
    title: "Director Newer Blob Cut",
    ageBand: "4-5",
    createdAt: "2026-01-03T00:00:00.000Z",
    updatedAt: "2026-01-03T00:00:00.000Z",
  });
  await collisionStore.setJSON("deletion/ep02-collision/blob-newer-rev", {
    revisionId: "blob-newer-rev",
    deletedAt: "2026-01-04T00:00:00.000Z",
  });
  const unmaskedGitList = await listEditorialInboxItems({
    store: collisionStore,
    gitItems: [
      {
        id: "ep02-collision",
        title: "Committed Git Cut",
        ageBand: "4-5",
        updatedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  });
  assert.equal(unmaskedGitList.items.length, 1);
  assert.equal(unmaskedGitList.items[0].title, "Committed Git Cut");

  // netlify.toml bundles data/editorial-inbox/** for Netlify Functions
  const netlifyToml = fs.readFileSync(new URL("../netlify.toml", import.meta.url), "utf8");
  assert.match(netlifyToml, /included_files\s*=\s*\["data\/editorial-inbox\/\*\*"\]/);
});

test("editorial media playback requires the WorkOS admin and uploads require a Director bearer token", async () => {
  const { handleEditorialInboxRequest } = await import("../netlify/functions/editorial-inbox.mjs");
  const token = "editorial-media-director-test-token";
  const deps = {
    authEnabled: () => true,
    requireUser: async (request) => request.headers.has("cookie")
      ? { user: { email: "parent@example.test" } }
      : { error: true },
    directorToken: token,
  };
  const request = (query, init) =>
    handleEditorialInboxRequest(new Request(`https://storybox.test/api/editorial-inbox?${query}`, init), deps);
  for (const query of ["video=episode", "captions=episode"]) {
    for (const method of ["GET", "HEAD"]) {
      assert.equal((await request(query, { method })).status, 401);
      assert.equal((await request(query, { method, headers: { Cookie: "session=parent" } })).status, 403);
    }
    assert.equal((await request(`${query}&feedback=episode`, {
      headers: { Authorization: `Bearer ${token}` },
    })).status, 401);
  }
  for (const [method, media] of [["PUT", "video&chunk=0"], ["PUT", "captions"], ["POST", "video-complete"]]) {
    for (const headers of [{}, { Authorization: "Bearer wrong-director-token" }]) {
      assert.equal((await request(`media=${media}&id=episode`, { method, headers })).status, 401);
    }
  }
});

test("editorial hosted video supports bounded ranges and hosted captions stay in the admin view", async () => {
  const { createHash } = await import("node:crypto");
  const { handleEditorialInboxRequest } = await import("../netlify/functions/editorial-inbox.mjs");
  const { EDITORIAL_MEDIA_CHUNK_SIZE, loadGitEditorialInboxItems } = await import("../netlify/lib/editorial-inbox.mjs");
  const chunkSize = EDITORIAL_MEDIA_CHUNK_SIZE;
  const token = "editorial-media-director-test-token";
  const id = "hosted-episode";
  const firstChunk = new Uint8Array(chunkSize).fill(17);
  const lastChunk = Uint8Array.of(21, 22, 23, 24);
  const captions = new TextEncoder().encode("1\n00:00:00,000 --> 00:00:02,000\nStory time.\n");
  const digest = (...parts) => {
    const hash = createHash("sha256");
    for (const part of parts) hash.update(part);
    return hash.digest("hex");
  };
  const videoSha256 = digest(firstChunk, lastChunk);
  const captionsSha256 = digest(captions);
  const videoUrl = `https://example.test/episode-${videoSha256.slice(0, 16)}.mp4`;
  const captionsUrl = `https://example.test/episode-${captionsSha256.slice(0, 16)}.srt`;
  const gitItems = [{
    id, title: "Hosted episode", contentType: "story-film", ageBand: "4-5", videoUrl, captionsUrl,
    mediaIntegrity: { videoSha256, captionsSha256 },
  }];
  const seed = loadGitEditorialInboxItems({ gitItems, strict: true }).get(id);
  const reviewKey = `review/${id}/${seed.revisionId}`;
  const review = { revisionId: seed.revisionId, status: "inbox", editorNote: "Keep this note." };
  const records = new Map([[reviewKey, review]]);
  const metadata = new Map();
  const chunkReads = [];
  const store = {
    async get(key) {
      if (key.includes("/chunk-")) chunkReads.push(key.split("/").at(-1));
      return structuredClone(records.get(key) ?? null);
    },
    async getMetadata(key) {
      return metadata.has(key) ? { metadata: metadata.get(key) } : null;
    },
    async set(key, bytes, options) {
      records.set(key, structuredClone(bytes));
      if (options?.metadata) metadata.set(key, options.metadata);
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async list({ prefix = "" } = {}) {
      return { blobs: [...records.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })) };
    },
  };
  const deps = {
    authEnabled: () => true,
    requireUser: async () => ({ user: { email: "kllyjsn@gmail.com" } }),
    directorToken: token,
    store,
    gitItems,
  };
  const request = (query, init) =>
    handleEditorialInboxRequest(new Request(`https://storybox.test/api/editorial-inbox?${query}`, init), deps);
  const upload = (query, body, method = "PUT", itemId = id) => request(`media=${query}&id=${itemId}`, {
    method, body, headers: { Authorization: `Bearer ${token}` },
  });
  const uploadVideoManifest = (manifest, itemId) =>
    upload("video-complete", JSON.stringify(manifest), "POST", itemId);
  const video = (range, method = "GET", itemId = id) =>
    request(`video=${itemId}`, { method, headers: range === undefined ? {} : { Range: range } });

  const before = (await (await request("status=inbox")).json()).items[0];
  assert.equal(before.videoUrl, videoUrl);
  assert.equal(before.captionsUrl, captionsUrl);
  assert.equal((await video(undefined, "HEAD")).status, 404);
  assert.equal((await request(`captions=${id}`)).status, 404);
  assert.equal((await upload("video", firstChunk)).status, 400);
  assert.equal((await upload("video&chunk=0", new Uint8Array(chunkSize + 1))).status, 413);
  assert.equal((await upload("captions", new Uint8Array())).status, 400);
  const mediaRequests = [
    ["video&chunk=0", lastChunk, "PUT"],
    ["video-complete", "{}", "POST"],
    ["captions", captions, "PUT"],
  ];
  for (const [media, body, method] of mediaRequests) {
    assert.equal((await upload(media, body, method, "missing-episode")).status, 404);
  }
  records.set(reviewKey, { ...review, status: "approved" });
  for (const [media, body, method] of mediaRequests) {
    const response = await upload(media, body, method);
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /approval/);
  }
  assert.deepEqual([...records.keys()], [reviewKey]);
  records.set(reviewKey, review);
  assert.equal((await upload("video&chunk=0", firstChunk)).status, 200);
  assert.equal((await upload("video&chunk=1", lastChunk)).status, 200);
  const totalBytes = chunkSize + lastChunk.length;
  const manifest = {
    totalBytes, chunkSize, chunkCount: 2, contentType: "video/mp4",
    sha256: videoSha256, filename: "episode.mp4",
  };
  assert.equal((await uploadVideoManifest({ ...manifest, chunkCount: 1 })).status, 400);
  const wrongVideo = await uploadVideoManifest({ ...manifest, sha256: digest(lastChunk) });
  assert.equal(wrongVideo.status, 409);
  assert.match((await wrongVideo.json()).error, /SHA-256/);
  assert.equal((await video(undefined, "HEAD")).status, 404);
  assert.equal((await uploadVideoManifest(manifest)).status, 200);
  assert.equal((await uploadVideoManifest(manifest)).status, 409);
  assert.equal((await upload("video&chunk=1", Uint8Array.of(0, 0, 0, 0))).status, 409);

  const head = await video(undefined, "HEAD");
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Type"), "video/mp4");
  assert.equal(head.headers.get("Accept-Ranges"), "bytes");
  assert.equal(head.headers.get("Content-Length"), String(totalBytes));
  assert.equal(head.headers.get("Cache-Control"), "private, no-store");
  assert.equal(head.body, null);
  assert.deepEqual(chunkReads, []);

  async function assertRange(range, start, end, expectedChunks) {
    const response = await video(range);
    assert.equal(response.status, 206);
    assert.equal(response.headers.get("Content-Length"), String(end - start + 1));
    assert.equal(response.headers.get("Content-Range"), `bytes ${start}-${end}/${totalBytes}`);
    assert.equal(response.headers.get("Accept-Ranges"), "bytes");
    assert.equal(response.headers.get("Content-Type"), "video/mp4");
    assert.equal(response.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(chunkReads.splice(0).sort(), expectedChunks);
    return new Uint8Array(await response.arrayBuffer());
  }
  assert.deepEqual(await assertRange("bytes=0-1", 0, 1, ["chunk-0"]), Uint8Array.of(17, 17));
  assert.deepEqual(
    await assertRange(`bytes=${chunkSize - 2}-${chunkSize + 1}`, chunkSize - 2, chunkSize + 1, ["chunk-0", "chunk-1"]),
    Uint8Array.of(17, 17, 21, 22)
  );
  const capped = await assertRange("bytes=1-", 1, chunkSize, ["chunk-0", "chunk-1"]);
  assert.equal(capped[0], 17);
  assert.equal(capped.at(-1), 21);
  assert.deepEqual(await assertRange("bytes=-2", totalBytes - 2, totalBytes - 1, ["chunk-1"]), Uint8Array.of(23, 24));
  assert.deepEqual(await assertRange(undefined, 0, chunkSize - 1, ["chunk-0"]), firstChunk);
  for (const invalid of ["bytes=-0", "bytes=4-3", "bytes=abc", `bytes=${totalBytes}-`, "bytes=0-1,5-7"]) {
    const response = await video(invalid);
    assert.equal(response.status, 416);
    assert.equal(response.headers.get("Content-Range"), `bytes */${totalBytes}`);
    assert.deepEqual(chunkReads, []);
  }

  const shortId = "short-episode";
  await store.setJSON(`item/${shortId}`, { id: shortId, revisionId: "short-revision" });
  assert.equal((await upload("video&chunk=0", lastChunk, "PUT", shortId)).status, 200);
  assert.equal((await uploadVideoManifest({
    ...manifest, totalBytes: lastChunk.length, chunkCount: 1, sha256: digest(lastChunk),
  }, shortId)).status, 200);
  const short = await video(undefined, "GET", shortId);
  assert.equal(short.status, 200);
  assert.equal(short.headers.get("Content-Range"), null);
  assert.deepEqual(new Uint8Array(await short.arrayBuffer()), lastChunk);

  const wrongCaptions = await upload("captions", Uint8Array.of(88));
  assert.equal(wrongCaptions.status, 409);
  assert.match((await wrongCaptions.json()).error, /SHA-256/);
  assert.equal((await request(`captions=${id}`)).status, 404);
  assert.equal((await upload("captions", captions)).status, 200);
  const finalizedCaptions = await upload("captions", Uint8Array.of(88));
  assert.equal(finalizedCaptions.status, 409);
  assert.match((await finalizedCaptions.json()).error, /finalized/);
  const captionRes = await request(`captions=${id}`);
  assert.equal(captionRes.status, 200);
  assert.equal(captionRes.headers.get("Content-Type"), "text/plain; charset=utf-8");
  assert.equal(captionRes.headers.get("Cache-Control"), "private, no-store");
  assert.deepEqual(new Uint8Array(await captionRes.arrayBuffer()), captions);
  const captionHead = await request(`captions=${id}`, { method: "HEAD" });
  assert.equal(captionHead.status, 200);
  assert.equal(captionHead.headers.get("Content-Length"), String(captions.length));
  assert.equal(captionHead.body, null);

  const after = (await (await request("status=inbox")).json()).items[0];
  assert.equal(after.videoUrl, `/api/editorial-inbox?video=${id}`);
  assert.equal(after.captionsUrl, `/api/editorial-inbox?captions=${id}`);
  assert.equal(after.revisionId, before.revisionId);
  assert.equal(after.editorNote, before.editorNote);
  assert.deepEqual(records.get(reviewKey), review);
  const { listEditorialInboxItems } = await import("../netlify/lib/editorial-inbox.mjs");
  const unmodified = (await listEditorialInboxItems({ store, gitItems })).items[0];
  assert.equal(unmodified.videoUrl, videoUrl);
  assert.equal(unmodified.captionsUrl, captionsUrl);
  const { handleLearnRequest } = await import("../netlify/functions/learn.mjs");
  const publicResponse = await handleLearnRequest(new Request("https://storybox.test/api/learn"), { store, gitItems });
  assert.deepEqual((await publicResponse.json()).items, []);

  await store.set(`media/${id}/captions.srt`, Uint8Array.of(88), { metadata: { sha256: digest(Uint8Array.of(88)) } });
  const mismatched = (await (await request("status=inbox")).json()).items[0];
  assert.equal(mismatched.captionsUrl, captionsUrl);
});

test("Alexis feedback fixes: focused single-concept prompt, authentic 6-7 early chapter-book tone, multiline feedback, and PDF artwork inclusion", () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");

  assert.match(html, /One main idea or interest for tonight’s story/);
  assert.match(html, /<textarea id="story-feedback-note"[^>]*maxlength="500"/);

  const prompt67 = buildStoryPrompt({
    nickname: "Leo",
    age: "6-7",
    interests: "soccer, skiing, jiujitsu",
    characters: "",
    lesson: "perseverance",
    mood: "adventurous",
    minutes: 6,
    targetWords: 800,
  });
  assert.match(prompt67, /ONE cohesive setting and adventure/);
  assert.match(prompt67, /never cram unrelated activities into one chaotic plot/);
  assert.match(prompt67, /authentic early chapter-book level/);
  assert.match(prompt67, /Explicitly avoid preschool or toddler tone/);

  const chapterPrompt67 = buildStoryChapterPrompt({
    outline: {
      title: "The Snowy Ridge Run",
      summary: "Leo tackles the blue trail at Pinecrest Mountain.",
      visual_bible: "Crisp pine trees, bright red ski jacket, sunlit snow.",
      chapters: [
        { title: "At the Chairlift", beat: "Leo checks his bindings and spots the tricky turn." },
        { title: "The Turn", beat: "He tests a wide snowplow and carves cleanly around the pines." },
      ],
    },
    chapterIndex: 0,
    targetWords: 350,
    profile: {
      nickname: "Leo",
      age: "6-7",
      interests: "soccer, skiing, jiujitsu",
      characters: "",
      lesson: "perseverance",
      mood: "adventurous",
      learningFocus: "whole-child",
    },
  });
  assert.match(chapterPrompt67, /Stay strictly within the outline's ONE chosen setting and adventure/);
  assert.match(chapterPrompt67, /do not reintroduce them/);
  assert.match(chapterPrompt67, /authentic early chapter-book level/);

  assert.match(app, /const hasCurrentArt = story\.hasIllustrations === true;/);
  assert.match(app, /let includeArt = hasCurrentArt;/);
  assert.doesNotMatch(app, /Approve the artwork now so all illustrations are included/);
  assert.match(app, /if \(state\.illustratingStory\?\.id === story\.id\)/);
});

test("Story Quality Eval rubric catches multi-hobby mashups and preschool tone in 6-7 stories while passing focused chapter-book prose", async () => {
  const { STORY_QUALITY_FIXTURES, evaluateStoryQuality } = await import("../scripts/eval_story_quality.mjs");
  const fixture67 = STORY_QUALITY_FIXTURES.find((f) => f.profile.age === "6-7");
  assert.ok(fixture67);

  const mashupStory = {
    title: "Leo Does Everything",
    chapters: [
      {
        heading: "Chapter 1",
        text: "Night-night! Leo kicked his soccer ball past the goalie, strapped on his skis at the chairlift, and ran into the jiujitsu dojo in his gi. His little tummy felt wiggly as he played soccer and went skiing and did jiujitsu grappling.",
      },
      {
        heading: "Chapter 2",
        text: "Peek-a-boo! Leo dribbled the soccer ball down the ski slope into the dojo mat.",
      },
    ],
  };
  const mashupEval = evaluateStoryQuality(mashupStory, fixture67);
  assert.equal(mashupEval.pass, false);
  assert.equal(mashupEval.checks.find((c) => c.name === "single_concept_focus")?.pass, false);
  assert.equal(mashupEval.checks.find((c) => c.name === "no_preschool_tone")?.pass, false);

  const focusedStory = {
    title: "Leo and the Pinecone Slalom",
    chapters: [
      {
        heading: "At the Crest",
        text: Array.from(
          { length: 8 },
          () =>
            'Leo clicked his boots into his ski bindings and studied the shaded bend ahead. "Try the outer powder edge," Aunt Clara called, adjusting her goggles as wind swept across the spruce ridge.'
        ).join(" "),
      },
      {
        heading: "The Powder Arc",
        text: Array.from(
          { length: 8 },
          () =>
            'Leo tossed a heavy spruce cone onto the snowy edge to test how fast it slid compared to the hidden ice. "That edge holds," he said, carving a wide, steady arc on his skis into the sunlit meadow.'
        ).join(" "),
      },
    ],
  };
  const focusedEval = evaluateStoryQuality(focusedStory, fixture67);
  assert.equal(focusedEval.pass, true);
});

test("simplified parent navigation and calm Create form hide prototype clutter", () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const navMatch = html.match(/<nav aria-label="Main navigation">([\s\S]*?)<\/nav>/);
  assert.ok(navMatch, "Main navigation should exist");
  const navHtml = navMatch[1];

  // 3 visible parent tabs (Create, My stories, Learn) + hidden admin Studio
  assert.match(navHtml, /data-view-link="create"/);
  assert.match(navHtml, /data-view-link="library"/);
  assert.match(navHtml, /data-view-link="learn"/);
  assert.doesNotMatch(navHtml, /data-view-link="shop"/);
  assert.doesNotMatch(navHtml, /data-view-link="safety"/);
  assert.doesNotMatch(navHtml, /data-view-link="characters"/);

  // Secondary destinations live in footer
  const footerMatch = html.match(/<footer>([\s\S]*?)<\/footer>/);
  assert.ok(footerMatch, "Footer should exist");
  assert.match(footerMatch[1], /data-view-link="safety"/);
  assert.match(footerMatch[1], /data-view-link="characters"/);

  // Outdated "in development" showcase and academic Create labels are removed
  assert.doesNotMatch(html, /class="watercolor-showcase"/);
  assert.doesNotMatch(html, /live per-story illustrations and printable books are in development/i);
  assert.doesNotMatch(html, /Swiss Waldkindergarten/);

  // Optional Create helpers live in calm disclosures
  assert.match(html, /<details class="create-disclosure" id="create-ideas-disclosure">/);
  assert.match(html, /<details class="create-disclosure create-more-options" id="create-more-options">/);
});

test("unified Storybook card and calm Reader toolbar hide secondary clutter by default", () => {
  const html = fs.readFileSync(new URL("../static/index.html", import.meta.url), "utf8");
  const app = fs.readFileSync(new URL("../static/app.js", import.meta.url), "utf8");

  assert.match(html, /<section class="unified-storybook-card" id="unified-storybook-card"/);
  assert.match(html, /<details class="create-disclosure family-voice-disclosure" id="family-voice-disclosure">/);
  assert.match(html, /<div class="movie-box hidden" id="movie-pilot-box">/);
  assert.doesNotMatch(html, /Mischief 2 scene-to-scene animated bridges/);
  assert.match(app, /const hasMovieAccess = Boolean\(\s*pilot\?\.invited \|\|\s*pilot\?\.unlimited/);

  // Reader modal keeps primary controls clean and tucks secondary toggles into Options
  assert.match(html, /<details class="storybook-options-disclosure" id="storybook-options-disclosure">/);
  assert.doesNotMatch(html, /id="video-interest-box"/);

  // Short film automatically selects every chapter with no manual scene checkboxes or length pills,
  // while preserving previously approved films' saved cuts and giving accurate retry/quota copy;
  // artwork is ready immediately after painting with no separate Approve artwork step
  assert.doesNotMatch(html, /id="approve-illustrations-button"/);
  assert.doesNotMatch(html, /id="movie-shot-list"/);
  assert.doesNotMatch(html, /id="movie-length-controls"/);
  assert.match(app, /if \(\(story\?\.movieApproved === true \|\| story\?\.hasMovie === true\) && Array\.isArray\(story\.movieHeroShots\)\)/);
  assert.match(app, /return defaultMovieHeroShots\(spreads\);/);
  assert.doesNotMatch(app, /Uncheck \$\{/);
  assert.doesNotMatch(app, /use “Retry clip”/);
});

test("Movie credit packs (Option A: $9/$24/$49), Stripe webhook verification, and atomic credit ledger work end-to-end", async () => {
  const crypto = await import("node:crypto");
  const {
    MOVIE_CREDIT_PACKS,
    extractPaidCreditGrant,
    getMovieCreditPack,
    verifyStripeWebhookSignature,
  } = await import("../netlify/lib/movie-credits.mjs");
  const { grantMovieCredits } = await import("../netlify/lib/movie-pilot.mjs");
  const { default: stripeWebhookHandler } = await import("../netlify/functions/stripe-webhook.mjs");
  const { default: checkoutHandler } = await import("../netlify/functions/movie-credits-checkout.mjs");
  const { default: confirmHandler } = await import("../netlify/functions/movie-credits-confirm.mjs");

  // Option A pricing structure
  assert.equal(MOVIE_CREDIT_PACKS.length, 3);
  assert.deepEqual(
    MOVIE_CREDIT_PACKS.map((p) => [p.id, p.priceCents, p.credits]),
    [
      ["starter", 900, 4],
      ["family", 2400, 12],
      ["season", 4900, 28],
    ]
  );
  assert.equal(getMovieCreditPack("family")?.credits, 12);
  assert.equal(getMovieCreditPack("nonexistent"), null);

  // Payment grant validation rejects tampered or unpaid sessions
  const validSession = {
    id: "cs_test_paid_session_12345",
    mode: "payment",
    payment_status: "paid",
    currency: "usd",
    amount_total: 2400,
    client_reference_id: "user-buyer-1",
    metadata: {
      product: "storybox_movie_credits",
      user_id: "user-buyer-1",
      pack_id: "family",
      credits: "12",
    },
  };
  const grant = extractPaidCreditGrant(validSession);
  assert.equal(grant?.credits, 12);
  assert.equal(grant?.userId, "user-buyer-1");
  assert.equal(extractPaidCreditGrant({ ...validSession, payment_status: "unpaid" }), null);
  assert.equal(extractPaidCreditGrant({ ...validSession, amount_total: 100 }), null);
  assert.equal(extractPaidCreditGrant({ ...validSession, currency: "eur" }), null);
  assert.equal(
    extractPaidCreditGrant({ ...validSession, metadata: { ...validSession.metadata, product: "other" } }),
    null
  );

  // HMAC-SHA256 Stripe webhook signature verification
  const secret = "whsec_test_storybox_secret";
  const now = 1798679000;
  const payload = JSON.stringify({ type: "checkout.session.completed", data: { object: validSession } });
  const sig = crypto.createHmac("sha256", secret).update(`${now}.${payload}`).digest("hex");
  assert.equal(verifyStripeWebhookSignature(payload, `t=${now},v1=${sig}`, secret, now + 10), true);
  assert.equal(verifyStripeWebhookSignature(payload + " ", `t=${now},v1=${sig}`, secret, now + 10), false);
  assert.equal(verifyStripeWebhookSignature(payload, `t=${now},v1=${sig}`, secret, now + 400), false);

  // Atomic credit grant + idempotency + non-invited user eligibility + refund preservation
  const prevKey = process.env.OPENROUTER_API_KEY;
  const prevStripe = process.env.STRIPE_SECRET_KEY;
  const prevWebhook = process.env.STRIPE_WEBHOOK_SECRET;
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.OPENROUTER_API_KEY = "test-openrouter-key";
  process.env.STRIPE_SECRET_KEY = "sk_test_storybox_unit";
  process.env.STRIPE_WEBHOOK_SECRET = secret;
  process.env.NODE_ENV = "test";
  try {
    const buyer = { id: `user-credit-buyer-${Date.now()}`, email: "parent-buyer@example.com", emailVerified: true };
    const before = await getMoviePilotAccess(buyer);
    assert.equal(before.invited, false);
    assert.equal(before.eligible, false);
    assert.equal(before.canPurchaseCredits, false);
    assert.equal(before.packs.length, 0);
    assert.equal(before.remainingClips, 0);

    // Grant via signed webhook
    const buyerSession = {
      ...validSession,
      id: `cs_test_buyer_${Date.now()}`,
      client_reference_id: buyer.id,
      metadata: { ...validSession.metadata, user_id: buyer.id },
    };
    const eventBody = JSON.stringify({ type: "checkout.session.completed", data: { object: buyerSession } });
    const ts = Math.floor(Date.now() / 1000);
    const validSig = crypto.createHmac("sha256", secret).update(`${ts}.${eventBody}`).digest("hex");

    const badWebhook = await stripeWebhookHandler(
      new Request("https://storybox-studio.netlify.app/api/stripe-webhook", {
        method: "POST",
        headers: { "stripe-signature": `t=${ts},v1=${"0".repeat(64)}` },
        body: eventBody,
      })
    );
    assert.equal(badWebhook.status, 400);

    const okWebhook = await stripeWebhookHandler(
      new Request("https://storybox-studio.netlify.app/api/stripe-webhook", {
        method: "POST",
        headers: { "stripe-signature": `t=${ts},v1=${validSig}` },
        body: eventBody,
      })
    );
    assert.equal(okWebhook.status, 200);

    // Duplicate grant for same checkout session must NOT double-credit
    const dup = await grantMovieCredits(buyer.id, 12, buyerSession.id);
    assert.equal(dup.granted, false);
    assert.equal(dup.duplicate, true);
    assert.equal(dup.purchasedCredits, 12);

    const after = await getMoviePilotAccess(buyer);
    assert.equal(after.eligible, true);
    assert.equal(after.remainingClips, 12);
    assert.equal(after.purchasedCredits, 12);

    // Reserving and refunding preserves purchasedCredits
    const res1 = await reserveMoviePilotClip(buyer);
    assert.equal(res1.allowed, true);
    assert.equal(res1.remainingClips, 11);
    const ref1 = await refundMoviePilotClip(buyer, "job-credit-refund-1", res1.bucket);
    assert.equal(ref1.refunded, true);
    assert.equal(ref1.remainingClips, 12);

    // Past free pilot usage must NOT consume newly purchased credits if invite is removed
    const prevInvited = process.env.MOVIE_PILOT_INVITED_EMAILS;
    const formerPilot = {
      id: `user-former-pilot-${Date.now()}`,
      email: "former-pilot@example.com",
      emailVerified: true,
    };
    process.env.MOVIE_PILOT_INVITED_EMAILS = formerPilot.email;
    try {
      const freeUse1 = await reserveMoviePilotClip(formerPilot);
      const freeUse2 = await reserveMoviePilotClip(formerPilot);
      assert.equal(freeUse1.allowed, true);
      assert.equal(freeUse2.allowed, true);
      delete process.env.MOVIE_PILOT_INVITED_EMAILS;
      await grantMovieCredits(formerPilot.id, 4, `cs_test_former_${Date.now()}`);
      const formerAccess = await getMoviePilotAccess(formerPilot);
      assert.equal(formerAccess.invited, false);
      assert.equal(formerAccess.remainingClips, 4);
    } finally {
      if (prevInvited === undefined) delete process.env.MOVIE_PILOT_INVITED_EMAILS;
      else process.env.MOVIE_PILOT_INVITED_EMAILS = prevInvited;
    }

    // Old paid sessions must never be forgotten after >100 purchases
    const heavyBuyerId = `user-heavy-buyer-${Date.now()}`;
    const firstSessionId = `cs_test_heavy_0_${Date.now()}`;
    await grantMovieCredits(heavyBuyerId, 4, firstSessionId);
    for (let i = 1; i <= 105; i += 1) {
      await grantMovieCredits(heavyBuyerId, 4, `cs_test_heavy_${i}_${Date.now()}`);
    }
    const replayFirst = await grantMovieCredits(heavyBuyerId, 4, firstSessionId);
    assert.equal(replayFirst.granted, false);
    assert.equal(replayFirst.duplicate, true);

    // Checkout must be disabled when STRIPE_WEBHOOK_SECRET is missing
    delete process.env.STRIPE_WEBHOOK_SECRET;
    const withoutWebhook = await getMoviePilotAccess(buyer);
    assert.equal(withoutWebhook.creditsEnabled, false);
    assert.equal(withoutWebhook.canPurchaseCredits, false);
    process.env.STRIPE_WEBHOOK_SECRET = secret;

    // Checkout stays unavailable; in-flight confirmations still require authentication.
    const unauthCheckout = await checkoutHandler(
      new Request("https://storybox-studio.netlify.app/api/movie-credits-checkout", {
        method: "POST",
        headers: { origin: "https://storybox-studio.netlify.app", "content-type": "application/json" },
        body: JSON.stringify({ pack_id: "starter", parent_guardian_18_plus: true }),
      })
    );
    assert.equal(unauthCheckout.status, 503);

    const unauthConfirm = await confirmHandler(
      new Request("https://storybox-studio.netlify.app/api/movie-credits-confirm", {
        method: "POST",
        headers: { origin: "https://storybox-studio.netlify.app", "content-type": "application/json" },
        body: JSON.stringify({ session_id: buyerSession.id }),
      })
    );
    assert.equal(unauthConfirm.status, 401);
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
    if (prevStripe === undefined) delete process.env.STRIPE_SECRET_KEY;
    else process.env.STRIPE_SECRET_KEY = prevStripe;
    if (prevWebhook === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = prevWebhook;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

test("Editorial Inbox approves and publishes Blobs-hosted films when media hashes and scene provenance match", async () => {
  const {
    EDITORIAL_MEDIA_CHUNK_SIZE,
    putEditorialVideoChunk,
    putEditorialVideoManifest,
    putEditorialCaptions,
    upsertEditorialInboxItem,
    updateEditorialInboxItem,
  } = await import("../netlify/lib/editorial-inbox.mjs");

  const records = new Map();
  const blobs = new Map();
  const meta = new Map();
  const store = {
    async get(key, opts) {
      if (records.has(key)) return structuredClone(records.get(key));
      if (!blobs.has(key)) return null;
      const bytes = blobs.get(key);
      if (opts?.type === "arrayBuffer") return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      if (opts?.type === "text") return Buffer.from(bytes).toString("utf8");
      if (opts?.type === "json") return JSON.parse(Buffer.from(bytes).toString("utf8"));
      return bytes;
    },
    async getMetadata(key) {
      if (!blobs.has(key)) return null;
      return { metadata: meta.get(key) || {} };
    },
    async set(key, value, opts) {
      blobs.set(key, Buffer.isBuffer(value) ? value : Buffer.from(value));
      if (opts?.metadata) meta.set(key, opts.metadata);
    },
    async setJSON(key, value) {
      records.set(key, structuredClone(value));
    },
    async delete(key) {
      records.delete(key);
      blobs.delete(key);
      meta.delete(key);
    },
    async list({ prefix = "" } = {}) {
      return {
        blobs: [...records.keys(), ...blobs.keys()]
          .filter((key) => key.startsWith(prefix))
          .map((key) => ({ key })),
      };
    },
  };

  const sampleVideo = Buffer.from("STORYBOX_HOSTED_LEARN_MATH_MP4");
  const sampleSrt = "1\n00:00:00,000 --> 00:00:03,000\nOne, two, three, four wooden cubes! And one, two wooden cubes!\n";
  const videoSha = createHash("sha256").update(sampleVideo).digest("hex");
  const captionsSha = createHash("sha256").update(Buffer.from(sampleSrt, "utf8")).digest("hex");
  const sceneHash = "c".repeat(64);

  const submitted = await upsertEditorialInboxItem(
    {
      id: "hosted-math-film",
      submissionId: "hosted-cut-1",
      title: "Round, Tall & Beside",
      ageBand: "2-3",
      contentType: "story-film",
      topic: "math",
      learningGoal: "Compare 4-block vs 2-block wooden cube towers accurately.",
      qualityRubric: "Frame-audited 4 vs 2 cube blocks and 6 flat square faces.",
      qualityScore: 98,
      transcript: "One, two, three, four wooden cubes! And one, two wooden cubes!",
      parentGuide: {
        whyItMatters: "Hands-on block comparisons build early number sense and 3D geometry.",
        talkAbout: ["Count each wooden cube together slowly."],
        tryTogether: "Build a 4-block tower beside a 2-block tower.",
      },
      offlineCompanion: {
        title: "Household Shape & Spatial Hunt",
        activity: "Sort 3 round items and 6 wooden cubes or small boxes into a 4-block and 2-block tower.",
        materials: ["1 laundry basket", "3 round items", "6 cube or box items"],
        prompts: ["Which tower is taller?"],
        drawingPrompt: "Draw a 4-block tower beside a 2-block tower.",
      },
      standardsAlignments: [
        {
          frameworkId: "head-start-elof",
          frameworkName: "Head Start ELOF",
          code: "P-MATH 9-10",
          description: "Identifies shapes, sorts objects, and compares height.",
          sourceUrl: "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
        },
      ],
      sourceNotes: [
        {
          title: "Lehrplan 21 Mathematics",
          organization: "D-EDK",
          url: "https://www.lehrplan21.ch/fachbereiche",
          note: "Early shape sorting and spatial reasoning reference.",
        },
      ],
      mediaIntegrity: { videoSha256: videoSha, captionsSha256: captionsSha },
      sceneProvenance: {
        model: "google/gemini-nano-banana-3 + google/veo-3.1-fast",
        prompt: "Original Storybox watercolor cube blocks",
        sourceRecord: `https://github.com/kllyjsn/Storyboxstudio/blob/main/scripts/build_learn_math_videos.py#sha256=${sceneHash}`,
        contentHash: sceneHash,
        license: "original-storybox",
        generationSettings: "1920x1080, silent Veo 3.1 + English TTS",
        rightsRecord: "Original Storybox IP",
        containsChildPhoto: false,
        livingArtistImitation: false,
        thirdPartyFranchise: false,
      },
    },
    { store }
  );

  // Before hosted video/captions are uploaded, approval must fail
  await assert.rejects(
    () =>
      updateEditorialInboxItem(
        "hosted-math-film",
        {
          revisionId: submitted.item.revisionId,
          status: "approved",
          trustClearances: { moderation: true, rights: true, provider: true },
        },
        { store }
      ),
    /reviewable video is required/
  );

  // Upload matching hosted video & captions into Blobs
  await putEditorialVideoChunk("hosted-math-film", 0, sampleVideo, { store });
  await putEditorialVideoManifest(
    "hosted-math-film",
    {
      totalBytes: sampleVideo.length,
      chunkSize: EDITORIAL_MEDIA_CHUNK_SIZE,
      chunkCount: 1,
      contentType: "video/mp4",
      sha256: videoSha,
      filename: "hosted-math-film.mp4",
    },
    { store }
  );
  await putEditorialCaptions("hosted-math-film", Buffer.from(sampleSrt, "utf8"), {
    store,
    expectedSha256: captionsSha,
  });

  const approved = await updateEditorialInboxItem(
    "hosted-math-film",
    {
      revisionId: submitted.item.revisionId,
      status: "approved",
      trustClearances: { moderation: true, rights: true, provider: true },
    },
    { store }
  );
  assert.equal(approved.item.status, "approved");
  assert.equal(approved.item.videoUrl, "/api/editorial-inbox?video=hosted-math-film");
  assert.equal(approved.item.captionsUrl, "/api/editorial-inbox?captions=hosted-math-film");

  const passingScores = {
    accuracy: 5,
    developmentalFit: 5,
    learningDesign: 5,
    craft: 5,
    safety: 5,
    accessibility: 5,
    culturalCare: 5,
  };
  const published = await updateEditorialInboxItem(
    "hosted-math-film",
    {
      revisionId: submitted.item.revisionId,
      status: "published",
      trustClearances: { moderation: true, rights: true, provider: true },
      qualityReview: { scores: passingScores },
    },
    { store }
  );
  assert.equal(published.item.status, "published");

  // Verify families can discover and play the published hosted film via /api/learn
  const { handleLearnRequest } = await import("../netlify/functions/learn.mjs");
  const catalogRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn"),
    { store }
  );
  assert.equal(catalogRes.status, 200);
  const catalogJson = await catalogRes.json();
  assert.equal(catalogJson.items.length, 1);
  assert.equal(catalogJson.items[0].videoUrl, "/api/learn?video=hosted-math-film");
  assert.equal(catalogJson.items[0].captionsUrl, "/api/learn?captions=hosted-math-film");

  const videoRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?video=hosted-math-film"),
    { store }
  );
  assert.equal(videoRes.status, 200);
  assert.equal(Buffer.from(await videoRes.arrayBuffer()).toString("utf8"), sampleVideo.toString("utf8"));

  const captionsRes = await handleLearnRequest(
    new Request("https://storybox-studio.netlify.app/api/learn?captions=hosted-math-film"),
    { store }
  );
  assert.equal(captionsRes.status, 200);
  assert.match(await captionsRes.text(), /^WEBVTT\n/);
});
