import {
  ALLOWED_AGES,
  ALLOWED_LENGTHS,
  approvalAvailable,
  buildStoryChapterPrompt,
  buildStoryOutlinePrompt,
  buildStoryPrompt,
  checkRateLimit,
  cleanText,
  demoStory,
  getOpenRouterKey,
  jsonResponse,
  normalizeLearningFocus,
  openrouterStory,
  openrouterStoryChapter,
  openrouterStoryOutline,
  parseJsonBody,
  sanitizeLearningGuide,
  sanitizeSeriesContext,
  issueApprovalToken,
  storyDigest,
  verifyApprovalToken,
} from "../lib/storybox.mjs";
import { moderate, policy } from "../lib/moderation.mjs";

function outlineDigest(outline) {
  return storyDigest(
    `${outline.title}\n${outline.summary}`,
    outline.chapters.map((chapter) => ({ title: chapter.title, text: chapter.beat })),
    outline.visual_bible
  );
}

export default async (req, context) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!(await checkRateLimit(req, context, { bucketName: "generate", max: 36 }))) {
    return jsonResponse({ error: "You have reached the hourly story limit. Try again later." }, 429);
  }

  const parsed = await parseJsonBody(req);
  if (parsed.error) return parsed.error;
  const body = parsed.body;
  if (!body) {
    return jsonResponse({ error: "Send a JSON object to create a story." }, 400);
  }
  if (body.parent_confirmed !== true) {
    return jsonResponse({ error: "Confirm that you are the parent or guardian before creating a story." }, 400);
  }

  const nickname = cleanText(body.nickname, 32);
  const age = cleanText(body.age, 8);
  const interests = cleanText(body.interests, 240);
  const characters = cleanText(body.characters, 480);
  const lesson = cleanText(body.lesson, 180);
  const learningFocus = normalizeLearningFocus(body.learning_focus);
  const mood = cleanText(body.mood, 40) || "gentle adventure";
  const parsedMinutes = Number.parseInt(String(body.minutes ?? 5), 10);
  const requestedMinutes = Number.isNaN(parsedMinutes) ? 5 : parsedMinutes;
  const seriesContext = sanitizeSeriesContext(body.series_context);

  if (!ALLOWED_AGES.has(age)) {
    return jsonResponse({ error: "Choose an age range." }, 400);
  }
  if (!(requestedMinutes in ALLOWED_LENGTHS)) {
    return jsonResponse({ error: "Choose a supported story length." }, 400);
  }
  const minutes = age === "1-2" ? Math.min(requestedMinutes, 3) : requestedMinutes;
  if (!interests) {
    return jsonResponse({ error: "Add at least one interest or story idea." }, 400);
  }

  const profile = { nickname, age, interests, characters, lesson, mood };
  const rawProfile = Object.keys(profile).map((field) => body[field]).filter((value) => typeof value === "string");
  const rawLearningFocus = typeof body.learning_focus === "string" ? body.learning_focus : "";
  const rawSeries = ["series_title", "prior_title", "prior_summary", "prior_visual_bible"]
    .map((field) => body.series_context?.[field]).filter((value) => typeof value === "string");
  const inputReview = (...storyFields) => moderate(
    "story_input", rawProfile, profile, rawLearningFocus, learningFocus, rawSeries, seriesContext, ...storyFields
  );

  const reviewedStory = async (story) => {
    const result = await moderate("story_output", story);
    return result ? jsonResponse(...result) : jsonResponse(story);
  };

  const openRouterEnabled = Boolean(getOpenRouterKey());
  if (!openRouterEnabled || body.stage !== "chapter") {
    const rejection = await inputReview();
    if (rejection) return jsonResponse(...rejection);
  }
  if (!openRouterEnabled) {
    return reviewedStory(demoStory(nickname, interests, lesson, minutes, learningFocus));
  }
  if (["outline", "chapter"].includes(body.stage) && !approvalAvailable()) {
    return jsonResponse({ error: policy.approvalUnavailable }, 503);
  }

  const prompt = buildStoryPrompt({
    nickname,
    age,
    interests,
    characters,
    lesson,
    mood,
    minutes,
    targetWords: ALLOWED_LENGTHS[minutes],
    learningFocus,
    seriesContext,
  });

  try {
    if (body.stage === "outline") {
      const outline = await openrouterStoryOutline(buildStoryOutlinePrompt({
        nickname,
        age,
        interests,
        characters,
        lesson,
        mood,
        minutes,
        targetWords: ALLOWED_LENGTHS[minutes],
        learningFocus,
        seriesContext,
      }));
      const learningGuide = sanitizeLearningGuide(outline.learning_guide);
      const safeOutline = {
        ...outline,
        title: cleanText(outline.title, 100),
        summary: cleanText(outline.summary, 1000),
        visual_bible: cleanText(outline.visual_bible, 600),
        learning_focus: learningFocus,
        ...(learningGuide ? { learning_guide: learningGuide } : {}),
        chapters: outline.chapters.map((chapter) => ({
          title: cleanText(chapter.title, 100),
          beat: cleanText(chapter.beat, 800),
        })),
      };
      const rejection = await moderate("story_output", safeOutline);
      if (rejection) return jsonResponse(...rejection);
      return jsonResponse({
        ...safeOutline,
        outline_token: issueApprovalToken(outlineDigest(safeOutline), Math.floor(Date.now() / 1000)),
      });
    }
    if (body.stage === "chapter") {
      const outline = body.outline;
      const chapterIndex = Number(body.chapter_index);
      const chapters = Array.isArray(outline?.chapters)
        ? outline.chapters.slice(0, 4).map((chapter) => ({
            title: cleanText(chapter?.title, 100),
            beat: cleanText(chapter?.beat, 800),
          }))
        : [];
      if (
        !outline ||
        typeof outline !== "object" ||
        chapters.length !== 4 ||
        chapters.some((chapter) => !chapter.title || !chapter.beat) ||
        !Number.isInteger(chapterIndex) ||
        chapterIndex < 0 ||
        chapterIndex >= chapters.length
      ) {
        return jsonResponse({ error: "The story plan is incomplete. Please create the story again." }, 400);
      }
      const safeOutline = {
        title: cleanText(outline.title, 100),
        summary: cleanText(outline.summary, 1000),
        visual_bible: cleanText(outline.visual_bible, 600),
        chapters,
      };
      if (!verifyApprovalToken(body.outline_token, outlineDigest(safeOutline))) {
        return jsonResponse({ error: "That story plan is no longer valid. Please create the story again." }, 400);
      }
      const priorChapterText = cleanText(body.prior_chapter_text, 1500);
      const chapterInput = await inputReview(
        outline.title, outline.summary, outline.visual_bible, outline.chapters, body.prior_chapter_text,
        safeOutline, priorChapterText
      );
      if (chapterInput) return jsonResponse(...chapterInput);
      const chapter = await openrouterStoryChapter(
        buildStoryChapterPrompt({
          outline: safeOutline,
          chapterIndex,
          targetWords: Math.round(ALLOWED_LENGTHS[minutes] / chapters.length),
          profile: { ...profile, learningFocus },
          priorChapterText,
        }),
        chapters[chapterIndex].title
      );
      return reviewedStory(chapter);
    }
    const story = await openrouterStory(prompt);
    return reviewedStory({ ...story, learning_focus: learningFocus });
  } catch {
    return jsonResponse({ error: "The storyteller is taking a break. Please try again." }, 502);
  }
};

export const config = {
  path: "/api/generate-story",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["domain", "ip"],
    windowLimit: 36,
    windowSize: 3600,
  },
};
