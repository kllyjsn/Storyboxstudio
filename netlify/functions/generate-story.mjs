import {
  ALLOWED_AGES,
  ALLOWED_LENGTHS,
  buildStoryChapterPrompt,
  buildStoryOutlinePrompt,
  buildStoryPrompt,
  checkRateLimit,
  cleanText,
  demoStory,
  getOpenRouterKey,
  jsonResponse,
  openrouterStory,
  openrouterStoryChapter,
  openrouterStoryOutline,
  parseJsonBody,
} from "../lib/storybox.mjs";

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
  const characters = cleanText(body.characters, 180);
  const lesson = cleanText(body.lesson, 180);
  const mood = cleanText(body.mood, 40) || "gentle adventure";
  const parsedMinutes = Number.parseInt(String(body.minutes ?? 5), 10);
  const minutes = Number.isNaN(parsedMinutes) ? 5 : parsedMinutes;

  if (!ALLOWED_AGES.has(age)) {
    return jsonResponse({ error: "Choose an age range." }, 400);
  }
  if (!(minutes in ALLOWED_LENGTHS)) {
    return jsonResponse({ error: "Choose a supported story length." }, 400);
  }
  if (!interests) {
    return jsonResponse({ error: "Add at least one interest or story idea." }, 400);
  }

  if (!getOpenRouterKey()) {
    return jsonResponse(demoStory(nickname, interests, lesson, minutes));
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
      }));
      return jsonResponse(outline);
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
      const chapter = await openrouterStoryChapter(
        buildStoryChapterPrompt({
          outline: safeOutline,
          chapterIndex,
          targetWords: Math.round(ALLOWED_LENGTHS[minutes] / chapters.length),
          age,
        }),
        chapters[chapterIndex].title
      );
      return jsonResponse(chapter);
    }
    const story = await openrouterStory(prompt);
    return jsonResponse(story);
  } catch (err) {
    return jsonResponse({ error: err?.message || "The storyteller is taking a break. Please try again." }, 502);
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
