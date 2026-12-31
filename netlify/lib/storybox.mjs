import crypto from "node:crypto";

export const ALLOWED_AGES = new Set(["1-2", "2-3", "4-5", "6-7", "8-10"]);
export const ALLOWED_LENGTHS = { 3: 390, 5: 650, 8: 1040, 10: 1300 };
export const ALLOWED_LEARNING_FOCUSES = new Set([
  "whole-child",
  "nature-wonder",
  "language-inquiry",
  "patterns-math",
  "empathy-agency",
  "world-languages",
]);
export const ALLOWED_VOICES = {
  Charon: "Gentle British Storyteller",
  Kore: "Warm and reassuring",
  Sulafat: "Gentle and expressive",
  Puck: "Playful and bright",
};

const MAX_BODY_BYTES = 64 * 1024;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX = Number.parseInt(process.env.RATE_LIMIT_MAX || "12", 10) || 12;
const APPROVAL_TOKEN_TTL = Number.parseInt(process.env.APPROVAL_TOKEN_TTL || String(60 * 60 * 24), 10) || 86400;
const STORY_MODEL = process.env.STORY_MODEL || "google/gemini-3.8-flash";
const TTS_MODEL = process.env.TTS_MODEL || "google/gemini-3.8-flash-lite-tts";
const ILLUSTRATION_REVIEW_MODEL = process.env.ILLUSTRATION_REVIEW_MODEL || "openai/gpt-5.4-nano";
export const IMAGE_MODEL = process.env.IMAGE_MODEL || "google/gemini-nano-banana-3";
const ILLUSTRATION_RATE_LIMIT_MAX =
  Number.parseInt(process.env.ILLUSTRATION_RATE_LIMIT_MAX || "48", 10) || 48;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function getOpenRouterBaseUrl() {
  if (process.env.NODE_ENV === "test" && process.env.OPENROUTER_BASE_URL) {
    return process.env.OPENROUTER_BASE_URL.trim().replace(/\/+$/, "");
  }
  return "https://openrouter.ai/api/v1";
}

const LEARNING_GUIDE_SCHEMA = {
  type: "object",
  properties: {
    wonder_questions: {
      type: "array",
      items: { type: "string" },
    },
    story_words: {
      type: "array",
      items: {
        type: "object",
        properties: {
          word: { type: "string" },
          meaning: { type: "string" },
        },
        required: ["word", "meaning"],
        additionalProperties: false,
      },
    },
    hands_on_activity: { type: "string" },
  },
  required: ["wonder_questions", "story_words", "hands_on_activity"],
  additionalProperties: false,
};

const OPENAI_STORY_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    estimated_minutes: { type: "integer" },
    parent_note: { type: "string" },
    visual_bible: { type: "string" },
    learning_guide: LEARNING_GUIDE_SCHEMA,
    chapters: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          text: { type: "string" },
        },
        required: ["title", "text"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "summary", "estimated_minutes", "parent_note", "visual_bible", "learning_guide", "chapters"],
  additionalProperties: false,
};

const OPENAI_STORY_OUTLINE_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    summary: { type: "string" },
    estimated_minutes: { type: "integer" },
    parent_note: { type: "string" },
    visual_bible: { type: "string" },
    learning_guide: LEARNING_GUIDE_SCHEMA,
    chapters: {
      type: "array",
      minItems: 4,
      maxItems: 4,
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          beat: { type: "string" },
        },
        required: ["title", "beat"],
        additionalProperties: false,
      },
    },
  },
  required: ["title", "summary", "estimated_minutes", "parent_note", "visual_bible", "learning_guide", "chapters"],
  additionalProperties: false,
};

const OPENAI_STORY_CHAPTER_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    text: { type: "string" },
    review_note: { type: "string" },
  },
  required: ["title", "text", "review_note"],
  additionalProperties: false,
};

const requestTimes = new Map();

// G3 Trust hold: applies to every deploy context; a provider key alone must never enable image generation.
export const ILLUSTRATIONS_ENABLED = false;

export function getOpenRouterKey() {
  return (process.env.OPENROUTER_API_KEY || "").trim();
}

function getApprovalSecret() {
  const explicit = (process.env.APPROVAL_SECRET || "").trim();
  if (explicit) {
    return Buffer.from(explicit, "utf8");
  }
  const seed = (process.env.SITE_ID || "").trim() || "storybox-netlify-demo-approval-secret";
  return crypto.createHash("sha256").update(`storybox-approval:${seed}`).digest();
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function checkRateLimit(
  req,
  context,
  { bucketName = "default", max = RATE_LIMIT_MAX } = {}
) {
  const ip =
    context?.ip ||
    (req.headers.get("x-nf-client-connection-ip") || "").trim() ||
    (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "unknown";
  const key = `${bucketName}:${ip}`;
  const now = Date.now();
  const bucket = (requestTimes.get(key) || []).filter((ts) => ts >= now - RATE_LIMIT_WINDOW_MS);
  if (bucket.length >= max) {
    requestTimes.set(key, bucket);
    return false;
  }
  bucket.push(now);
  requestTimes.set(key, bucket);
  return true;
}

export async function checkIllustrationRateLimit(req, context) {
  return checkRateLimit(req, context, {
    bucketName: "illustrate",
    max: ILLUSTRATION_RATE_LIMIT_MAX,
  });
}

export async function parseJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const limit = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : MAX_BODY_BYTES;
  const contentLength = Number.parseInt(req.headers.get("content-length") || "0", 10);
  if (contentLength > limit) {
    return { error: jsonResponse({ error: "That request is too large." }, 413) };
  }
  const raw = await req.text();
  if (Buffer.byteLength(raw, "utf8") > limit) {
    return { error: jsonResponse({ error: "That request is too large." }, 413) };
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { body: null };
    }
    return { body: parsed };
  } catch {
    return { body: null };
  }
}

export function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, maxLength);
}

export function normalizeStoryForNarration(title, chapters) {
  if (!Array.isArray(chapters) || chapters.length < 1 || chapters.length > 6) {
    throw new Error("Generate a story before creating audio.");
  }
  if (!chapters.every((chapter) => chapter && typeof chapter === "object" && !Array.isArray(chapter))) {
    throw new Error("Every chapter must contain a title and story text.");
  }
  if (typeof title === "string" && title.replace(/\s+/g, " ").trim().length > 100) {
    throw new Error("The story title is too long. Keep it under 100 characters.");
  }
  const cleanedChapters = chapters.map((chapter) => {
    const rawTitle = typeof chapter.title === "string" ? chapter.title.replace(/\s+/g, " ").trim() : "";
    const rawText = typeof chapter.text === "string" ? chapter.text.replace(/\s+/g, " ").trim() : "";
    if (rawTitle.length > 100) {
      throw new Error("A chapter title is too long. Keep it under 100 characters.");
    }
    if (rawText.length > 12000) {
      throw new Error("A chapter is too long to narrate. Please shorten it.");
    }
    return { title: rawTitle, text: rawText };
  });
  const totalChars = cleanedChapters.reduce((sum, chapter) => sum + chapter.text.length, 0);
  if (!totalChars) {
    throw new Error("Add story text before creating audio.");
  }
  if (totalChars > 30000) {
    throw new Error("This story is too long to narrate in one file.");
  }
  return { title: cleanText(title, 100), chapters: cleanedChapters };
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function storyDigest(title, chapters, visualBible = "", learningGuide = null) {
  const approvedArtifact = { title, chapters };
  const boundedVisualBible = cleanText(visualBible, 600);
  if (boundedVisualBible) approvedArtifact.visual_bible = boundedVisualBible;
  const boundedGuide = sanitizeLearningGuide(learningGuide);
  if (boundedGuide) approvedArtifact.learning_guide = boundedGuide;
  const canonical = canonicalJson(approvedArtifact);
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

function base64UrlEncode(buffer) {
  return Buffer.from(buffer)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const normalized = String(str).replace(/-/g, "+").replace(/_/g, "/");
  const padding = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + padding, "base64");
}

function approvalSignature(payloadStr) {
  const digest = crypto.createHmac("sha256", getApprovalSecret()).update(payloadStr, "ascii").digest();
  return base64UrlEncode(digest);
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a), "utf8");
  const bufB = Buffer.from(String(b), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function issueApprovalToken(digest, issuedAt) {
  const claims = { h: digest, iat: issuedAt, exp: issuedAt + APPROVAL_TOKEN_TTL };
  const payload = base64UrlEncode(Buffer.from(JSON.stringify(claims), "utf8"));
  const sig = approvalSignature(payload);
  return `${payload}.${sig}`;
}

export function verifyApprovalToken(token, digest) {
  if (typeof token !== "string" || token.length === 0 || token.length > 512) {
    return false;
  }
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, signature] = parts;
  if (!timingSafeEqualStr(approvalSignature(payload), signature)) {
    return false;
  }
  try {
    const claims = JSON.parse(base64UrlDecode(payload).toString("utf8"));
    if (typeof claims?.exp !== "number" || typeof claims?.h !== "string") return false;
    return claims.exp >= Date.now() / 1000 && timingSafeEqualStr(claims.h, digest);
  } catch {
    return false;
  }
}

export function normalizeLearningFocus(value) {
  const cleaned = cleanText(value, 40).toLowerCase();
  return ALLOWED_LEARNING_FOCUSES.has(cleaned) ? cleaned : "whole-child";
}

const UNSAFE_LEARNING_GUIDE_RE =
  /\b(knife|knives|blade|razor|strike\s+a\s+match|light\s+a\s+match|box\s+of\s+matches|playing\s+with\s+matches|matches\s+or\s+lighter|lighter|candle\s*flame|open\s*flame|fire|stove|oven|boiling|bleach|chemical|detergent|medicine|pills?|drugs?|weapon|gun|poison|electrical\s*outlet|power\s*socket|roof|ladder|without\s+a\s+grown-?up|without\s+an?\s+adult|go\s+outside\s+alone|leave\s+the\s+house\s+alone|sneak\s+out|keep\s+a?\s*secret\s+from\s+(?:your\s+)?(?:parents?|mom|dad|grown-?ups?))\b/i;

function isSafeGuideText(text) {
  return Boolean(text) && !UNSAFE_LEARNING_GUIDE_RE.test(text);
}

export function sanitizeLearningGuide(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const wonder_questions = Array.isArray(raw.wonder_questions)
    ? raw.wonder_questions
        .map((q) => cleanText(q, 220))
        .filter((q) => isSafeGuideText(q))
        .slice(0, 3)
    : [];
  const story_words = Array.isArray(raw.story_words)
    ? raw.story_words
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          const word = cleanText(item.word, 48);
          const meaning = cleanText(item.meaning, 180);
          return word && meaning && isSafeGuideText(word) && isSafeGuideText(meaning)
            ? { word, meaning }
            : null;
        })
        .filter(Boolean)
        .slice(0, 3)
    : [];
  const rawActivity = cleanText(raw.hands_on_activity, 260);
  const hands_on_activity = isSafeGuideText(rawActivity) ? rawActivity : "";
  if (!wonder_questions.length && !story_words.length && !hands_on_activity) {
    return null;
  }
  return { wonder_questions, story_words, hands_on_activity };
}

export function demoStory(nickname, interests, lesson, minutes, learningFocus = "whole-child") {
  const hero = nickname || "Milo";
  const interest = interests || "moonlit forests";
  const moral = lesson || "asking for help is brave";
  const focus = normalizeLearningFocus(learningFocus);
  return {
    title: `${hero} and the Lantern in the Leaves`,
    summary: `A gentle adventure about ${interest} and discovering that ${moral}.`,
    estimated_minutes: 3,
    learning_focus: focus,
    parent_note: "3-minute preview story (live AI story generation is not enabled on this preview yet). Review before sharing with your child.",
    visual_bible: `Cold-press watercolor picture book world. ${hero} wears a cozy mustard knit cardigan, rolled denim cuffs, and brown boots, carrying a small brass lantern beside a glowing little beetle companion in soft sage-and-amber twilight.`,
    learning_guide: {
      wonder_questions: [
        `What clues in the garden helped ${hero} notice the lantern beetle?`,
        "Why do you think asking the owl for help worked better than rushing ahead alone?",
      ],
      story_words: [
        { word: "twilight", meaning: "The soft, glowing time between sunset and night." },
        { word: "curious", meaning: "Wanting to look closely and learn how something works." },
      ],
      hands_on_activity: "Step near a window or outdoors for two minutes and name three quiet evening sounds or shadows you notice together.",
    },
    chapters: [
      {
        title: "A curious glow",
        text: `Just after supper, ${hero} spotted a tiny golden light bobbing beyond the garden gate. It smelled faintly of rain and sounded like a quiet bell. Since ${hero} loved ${interest}, a small adventure felt exactly right.`,
      },
      {
        title: "The path home",
        text: `The light belonged to a shy lantern beetle who had lost the way home. ${hero} could not solve the puzzle alone, so they asked an old owl for help. Together they followed silver leaves back to the beetle's family.`,
      },
      {
        title: "Brave enough to ask",
        text: `Back in bed, ${hero} understood something important: ${moral}. Outside, one tiny lantern blinked goodnight, and the garden grew still.`,
      },
    ],
  };
}

export function sanitizeSeriesContext(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const priorTitle = cleanText(raw.prior_title, 100);
  const priorSummary = cleanText(raw.prior_summary, 400);
  const priorVisualBible = cleanText(raw.prior_visual_bible, 600);
  const seriesTitle = cleanText(raw.series_title, 100) || priorTitle;
  const parsedPart = Number.parseInt(String(raw.part_number ?? 2), 10);
  const partNumber = Number.isInteger(parsedPart) ? Math.min(50, Math.max(2, parsedPart)) : 2;
  if (!priorTitle && !priorSummary) return null;
  return { seriesTitle, partNumber, priorTitle, priorSummary, priorVisualBible };
}

const AGE_PEDAGOGY_RULES = {
  "1-2": [
    "- For ages 1-2: keep each chapter calm, unhurried, and soothing, with simple concrete words and sentences under 10 words.",
    "- Repeat one warm refrain, name familiar objects and gentle sounds, and center one easy action per chapter.",
    "- Avoid suspense, separation, villains, abstract lessons, or complex plot turns. Use comfort, rhythm, and happy recognition.",
  ],
  "2-3": [
    "- For ages 2-3: use warm rhythmic sentences, clear everyday sequences (first, next, then), concrete naming of feelings and gentle counting (1 to 3) woven naturally into play.",
    "- Model calm curiosity, turn-taking, and noticing sensory details in the world around the character.",
  ],
  "4-5": [
    "- For ages 4-5: weave in Massachusetts dialogic inquiry (noticing clues, asking 'I wonder why…') and Swiss Head-Heart-Hand curiosity (observing nature, feeling empathy, trying a hands-on solution).",
    "- Introduce 2-3 vivid, expressive words naturally in context so a child understands them from the scene without lecturing.",
  ],
  "6-7": [
    "- For ages 6-7: write at an authentic early chapter-book level (think Magic Tree House, Mercy Watson, or Zoey and Sassafras) with real plot momentum, genuine small stakes, cleverness, humor, and natural dialogue between characters.",
    "- Explicitly avoid preschool or toddler tone: no babyish sing-song refrains, no talking-down narration, and no patronizing morals. Respect the reader's growing independence and curiosity.",
    "- Encourage visible thinking (See-Think-Wonder), testing a hypothesis when solving a real challenge, spotting patterns or cause-and-effect, and showing grit and perseverance after a setback.",
    "- Use rich tier-2 vocabulary woven naturally into action and dialogue.",
  ],
  "8-10": [
    "- For ages 8-10: include layered perspective-taking, real-world curiosity (nature, craft, patterns, or community), rich literary vocabulary in context, and independent problem-solving paired with wise collaboration.",
    "- Let the character reflect on choices and consequences without preachy morals.",
  ],
};

const LEARNING_FOCUS_GUIDANCE = {
  "whole-child":
    "Balanced Head, Heart & Hand (Swiss Pestalozzi + Massachusetts inquiry): blend close observation, warm emotional understanding, and a practical hands-on moment inside the plot.",
  "nature-wonder":
    "Nature & Observation (Swiss Waldkindergarten / Lehrplan 21): highlight seasons, weather, plants, animals, habitats, and gentle cause-and-effect noticed through the senses.",
  "language-inquiry":
    "Rich Language & Wonder (Massachusetts literacy & Project Zero See-Think-Wonder): craft lyrical, expressive read-aloud sentences with 2-3 memorable words defined naturally through story context.",
  "patterns-math":
    "Patterns, Shapes & Problem-Solving (Massachusetts early numeracy): weave counting, sorting, symmetry, rhythm, distance, or step-by-step reasoning organically into how the character solves a cozy challenge.",
  "empathy-agency":
    "Empathy & Self-Reliance (Swiss Kopf-Herz-Hand + Massachusetts SEL): model naming feelings clearly, listening to another point of view, trying again after a mistake, and helping others.",
  "world-languages":
    "Gentle World Words (Swiss multilingual spirit): naturally include 2-3 warm everyday words from French, German, or Italian (such as bonjour, merci, danke, or stella) whose meaning is unmistakable from the story—never drills.",
};

export function buildStoryPrompt({
  nickname,
  age,
  interests,
  characters,
  lesson,
  mood,
  minutes,
  targetWords,
  learningFocus = "whole-child",
  seriesContext = null,
}) {
  const focus = normalizeLearningFocus(learningFocus);
  const ageRules = AGE_PEDAGOGY_RULES[age] || AGE_PEDAGOGY_RULES["4-5"];
  const seriesLines = seriesContext
    ? [
        "",
        `Series sequel continuity (Part ${seriesContext.partNumber} of "${seriesContext.seriesTitle}"):`,
        seriesContext.priorTitle ? `- Previous story: ${seriesContext.priorTitle}` : "",
        seriesContext.priorSummary ? `- What happened previously: ${seriesContext.priorSummary}` : "",
        seriesContext.priorVisualBible ? `- Established character & world visual guide to preserve: ${seriesContext.priorVisualBible}` : "",
        `- Write this as Part ${seriesContext.partNumber}: warmly build on the characters and world from the previous story with a brand-new adventure (do not repeat the exact same plot).`,
      ].filter(Boolean)
    : [];
  return [
    "Write a completely original children's audio story for a parent to review.",
    "",
    "Child profile:",
    `- Nickname: ${nickname || "do not use a name"}`,
    `- Age range: ${age}`,
    `- Interests or setting: ${interests}`,
    `- Original characters requested: ${characters || "invent fitting original characters"}`,
    `- Gentle lesson: ${lesson || "kindness, curiosity, or confidence"}`,
    `- Learning lens: ${LEARNING_FOCUS_GUIDANCE[focus]}`,
    `- Mood: ${mood}`,
    `- Target spoken length: about ${minutes} minutes, approximately ${targetWords} words`,
    ...seriesLines,
    "",
    "Safety and quality rules:",
    "- Use age-appropriate language, emotional warmth, and a satisfying ending.",
    "- Keep conflict mild. Do not include graphic danger, cruelty, weapons, romance, shame, medical advice, secrets from trusted adults, or instructions for risky behavior.",
    "- Never ask the child to keep a secret. Model seeking help from a trusted grown-up.",
    "- Create original characters and settings. Do not imitate franchises, celebrities, living authors, or recognizable copyrighted characters, even if the request hints at one.",
    "- Use the nickname only. Invent no surname, school, address, contact detail, or other identifying fact.",
    "- Write for listening: natural sentences, light dialogue, no stage directions, and no lists.",
    "- Focus the entire story on ONE cohesive setting and adventure. If the parent lists several unrelated interests (for example, multiple sports or hobbies), choose the strongest ONE as the main plot and setting, and weave at most one other detail lightly as a character trait or brief mention—never cram unrelated activities into one chaotic plot.",
    "- Embed learning organically through story wonder and character curiosity—never lecture, quiz, or sound like a worksheet.",
    ...ageRules,
    "- Split the story into 3 to 5 useful audio chapters. Do not use markdown.",
    "- The parent_note must briefly identify any moment a parent may want to review.",
    "- The visual_bible must be 2-3 sentences describing consistent visual details for the main character(s), clothing or colors, companions, and setting palette so chapter illustrations match across the whole book. Include no personal identifying details.",
    "- The learning_guide must give the parent: 2-3 open-ended See-Think-Wonder conversation questions (never quiz questions), 2-3 rich story_words from the story with warm child-friendly meanings, and 1 calm 2-minute screen-free hands_on_activity inspired by the story.",
  ].join("\n");
}

export function buildStoryOutlinePrompt(profile) {
  return [
    buildStoryPrompt(profile),
    "",
    "Return a concise outline only, not chapter prose.",
    "- Plan exactly 4 chapters.",
    "- Each chapter beat must describe its key action, emotional turn, and continuity details in 1-2 sentences.",
  ].join("\n");
}

export function buildStoryChapterPrompt({ outline, chapterIndex, targetWords, profile, priorChapterText = "" }) {
  const chapter = outline.chapters[chapterIndex];
  const focus = normalizeLearningFocus(profile.learningFocus);
  const ageRules = AGE_PEDAGOGY_RULES[profile.age] || AGE_PEDAGOGY_RULES["4-5"];
  return [
    "Write one chapter of an original children's audio story using this parent-reviewed plan.",
    `Child nickname: ${profile.nickname || "do not use a name"}`,
    `Child age range: ${profile.age}. Match vocabulary, sentence length, and emotional complexity to this age.`,
    `Family interests or setting: ${profile.interests}`,
    `Original characters requested: ${profile.characters || "invent fitting original characters"}`,
    `Gentle lesson: ${profile.lesson || "kindness, curiosity, or confidence"}`,
    `Learning lens: ${LEARNING_FOCUS_GUIDANCE[focus]}`,
    `Mood: ${profile.mood}`,
    `Story title: ${outline.title}`,
    `Story summary: ${outline.summary}`,
    `Visual guide: ${outline.visual_bible}`,
    `All chapter plans: ${outline.chapters.map((item, index) => `${index + 1}. ${item.title}: ${item.beat}`).join(" | ")}`,
    `Write chapter ${chapterIndex + 1}: ${chapter.title}`,
    `Chapter beat: ${chapter.beat}`,
    priorChapterText ? `Previous chapter ending for continuity: ${priorChapterText}` : "",
    `Target length: approximately ${targetWords} words.`,
    "Stay strictly within the outline's ONE chosen setting and adventure. If the family interests list includes other unrelated topics that the outline did not pick, do not reintroduce them.",
    "Use age-appropriate, warm language and natural narration. Keep conflict mild and weave curiosity organically without lecturing.",
    ...ageRules,
    "Do not add markdown, stage directions, lists, franchises, celebrities, living-author imitation, personal details, dangerous behavior, or secrets from trusted adults.",
    "Return the planned chapter title, complete prose, and a brief review_note for any moment a parent may want to review. Use \"None\" when there is no such moment.",
  ].filter(Boolean).join("\n");
}

function openrouterHeaders() {
  return {
    Authorization: `Bearer ${getOpenRouterKey()}`,
    "Content-Type": "application/json",
    "HTTP-Referer": "https://storyboxstudio.netlify.app",
    "X-Title": "Storybox Studio",
  };
}

export function parseModelJsonObject(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    const start = trimmed.indexOf("{");
    const end = trimmed.lastIndexOf("}");
    if (start === -1 || end <= start) return null;
    try {
      const parsed = JSON.parse(trimmed.slice(start, end + 1));
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
}

async function openrouterStructuredJson(prompt, schema, name, maxTokens) {
  const response = await fetch(`${getOpenRouterBaseUrl()}/chat/completions`, {
    method: "POST",
    headers: openrouterHeaders(),
    body: JSON.stringify({
      model: STORY_MODEL,
      messages: [
        {
          role: "system",
          content: "Return only the requested JSON. Follow every child-safety rule.",
        },
        { role: "user", content: prompt },
      ],
      temperature: 0.9,
      max_tokens: maxTokens,
      reasoning: { effort: "minimal" },
      response_format: {
        type: "json_schema",
        json_schema: {
          name,
          strict: true,
          schema,
        },
      },
    }),
  });
  if (!response.ok) {
    console.warn("OpenRouter story request failed:", response.status);
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      throw new Error("The story provider key is invalid or out of credits. Check OPENROUTER_API_KEY in Netlify.");
    }
    throw new Error("The storyteller is taking a break. Please try again.");
  }
  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  const result = parseModelJsonObject(content);
  if (!result) throw new Error("The story came back incomplete. Please try again.");
  return result;
}

export async function openrouterStory(prompt) {
  const story = await openrouterStructuredJson(prompt, OPENAI_STORY_SCHEMA, "childrens_story", 5000);
  if (!story || !Array.isArray(story?.chapters) || story.chapters.length === 0) {
    throw new Error("The story came back incomplete. Please try again.");
  }
  let remainingChars = 30000;
  const boundedChapters = story.chapters.slice(0, 6).map((chapter) => {
    const text = cleanText(chapter?.text, Math.min(12000, Math.max(0, remainingChars)));
    remainingChars -= text.length;
    return {
      title: cleanText(chapter?.title, 100),
      text,
    };
  }).filter((chapter) => chapter.text.length > 0);
  if (boundedChapters.length === 0) {
    throw new Error("The story came back incomplete. Please try again.");
  }
  const { learning_guide: rawGuide, ...rest } = story;
  const learningGuide = sanitizeLearningGuide(rawGuide);
  return {
    ...rest,
    title: cleanText(story.title, 100) || "Untitled Story",
    visual_bible: cleanText(story.visual_bible, 600),
    ...(learningGuide ? { learning_guide: learningGuide } : {}),
    chapters: boundedChapters,
  };
}

export async function openrouterStoryOutline(prompt) {
  const outline = await openrouterStructuredJson(
    prompt,
    OPENAI_STORY_OUTLINE_SCHEMA,
    "childrens_story_outline",
    2800
  );
  const chapters = Array.isArray(outline.chapters)
    ? outline.chapters.slice(0, 4).map((chapter) => ({
        title: cleanText(chapter?.title, 100),
        beat: cleanText(chapter?.beat, 800),
      })).filter((chapter) => chapter.title && chapter.beat)
    : [];
  if (chapters.length !== 4) throw new Error("The story outline came back incomplete. Please try again.");
  const learningGuide = sanitizeLearningGuide(outline.learning_guide);
  return {
    title: cleanText(outline.title, 100) || "Untitled Story",
    summary: cleanText(outline.summary, 1000),
    estimated_minutes: Math.min(10, Math.max(3, Number(outline.estimated_minutes) || 5)),
    parent_note: cleanText(outline.parent_note, 1000),
    visual_bible: cleanText(outline.visual_bible, 600),
    ...(learningGuide ? { learning_guide: learningGuide } : {}),
    chapters,
  };
}

export async function openrouterStoryChapter(prompt, expectedTitle) {
  const chapter = await openrouterStructuredJson(
    prompt,
    OPENAI_STORY_CHAPTER_SCHEMA,
    "childrens_story_chapter",
    1800
  );
  const text = cleanText(chapter.text, 12000);
  if (!text) throw new Error("That chapter came back incomplete. Please try again.");
  return {
    title: cleanText(chapter.title, 100) || expectedTitle,
    text,
    review_note: cleanText(chapter.review_note, 300),
  };
}

export function buildStorySpreads(chapters) {
  if (!Array.isArray(chapters) || chapters.length === 0) return [];
  const maxSpreads = 12;
  const desiredPerChapter = chapters.map((chapter) => {
    const text = cleanText(chapter?.text, 12000);
    return text.length >= 750 ? 3 : 2;
  });
  let totalPlanned = desiredPerChapter.reduce((sum, count) => sum + count, 0);
  while (totalPlanned > maxSpreads) {
    const longestIdx = desiredPerChapter.findIndex((count) => count === 3);
    if (longestIdx === -1) break;
    desiredPerChapter[longestIdx] = 2;
    totalPlanned -= 1;
  }

  const spreads = [];
  chapters.forEach((chapter, chapterIndex) => {
    const chapterTitle = cleanText(chapter?.title, 100) || `Chapter ${chapterIndex + 1}`;
    const text = cleanText(chapter?.text, 12000);
    const splitSentences = (raw) => {
      const parts = [];
      let current = "";
      for (const token of raw.split(/\s+/).filter(Boolean)) {
        current = current ? `${current} ${token}` : token;
        if (/[.!?]["”’'\])]*$/.test(token) && !/^(Mr|Mrs|Ms|Dr|Prof|St|Sr|Jr)\.$/i.test(token)) {
          parts.push(current);
          current = "";
        }
      }
      if (current) parts.push(current);
      return parts;
    };
    const sentences = splitSentences(text);
    const parts = Math.max(1, Math.min(desiredPerChapter[chapterIndex], sentences.length || 1));
    const segments = [];
    if (parts === 1 || sentences.length <= 1) {
      segments.push(text);
    } else {
      const totalChars = sentences.reduce((sum, sentence) => sum + sentence.length, 0);
      let cursor = 0;
      for (let part = 0; part < parts; part += 1) {
        const remainingParts = parts - part;
        const remainingSentences = sentences.length - cursor;
        if (remainingParts === 1 || remainingSentences <= remainingParts) {
          segments.push(sentences.slice(cursor, part === parts - 1 ? sentences.length : cursor + 1).join(" "));
          cursor = part === parts - 1 ? sentences.length : cursor + 1;
          continue;
        }
        const targetChars = totalChars / parts;
        const group = [];
        let groupChars = 0;
        while (cursor < sentences.length - (remainingParts - 1)) {
          const next = sentences[cursor];
          if (group.length > 0 && groupChars + next.length * 0.5 > targetChars) break;
          group.push(next);
          groupChars += next.length;
          cursor += 1;
        }
        segments.push(group.join(" "));
      }
    }
    segments.filter(Boolean).forEach((segmentText, sceneInChapter, all) => {
      spreads.push({
        index: spreads.length,
        chapterIndex,
        chapterTitle,
        sceneInChapter,
        scenesInChapter: all.length,
        text: segmentText,
      });
    });
  });

  return spreads.map((spread) => ({ ...spread, total: spreads.length }));
}

export function buildIllustrationPrompt({
  title,
  chapters,
  chapterIndex = 0,
  spreadIndex = null,
  visualBible = "",
  styleAnchorPalette = "",
  hasStyleAnchor = false,
}) {
  const safeTitle = cleanText(title, 100) || "Children's Story";
  const spreads = buildStorySpreads(chapters);
  const spread =
    Number.isInteger(spreadIndex) && spreads[spreadIndex]
      ? spreads[spreadIndex]
      : null;
  const chapter = spread
    ? chapters[spread.chapterIndex] || { title: "", text: "" }
    : chapters[chapterIndex] || { title: "", text: "" };
  const opening = chapters[0] || chapter;
  const safeOpening = cleanText(opening.text, 280);
  const safeChapterTitle = cleanText(spread ? spread.chapterTitle : chapter.title, 100);
  const safeExcerpt = cleanText(spread ? spread.text : chapter.text, 1200);
  const safeVisualBible = cleanText(visualBible, 600);
  const safePalette = cleanText(styleAnchorPalette, 180);
  const continuity = safeVisualBible
    ? `Parent-approved visual continuity guide: ${safeVisualBible}`
    : `Consistent story world and recurring character design anchored to the parent-approved story "${safeTitle}" (opening context: ${safeOpening}). Keep the exact same character appearance, clothing, colors, and palette across all scenes.`;

  const sceneLabel = spread
    ? `Scene ${spread.index + 1} of ${spread.total} (Chapter ${spread.chapterIndex + 1} — ${safeChapterTitle}, moment ${spread.sceneInChapter + 1} of ${spread.scenesInChapter})`
    : `Scene (chapter ${chapterIndex + 1} of ${chapters.length} — ${safeChapterTitle || `Chapter ${chapterIndex + 1}`})`;

  return [
    "Create a warm, hand-painted cold-press watercolor children's picture-book illustration in 16:9 widescreen composition.",
    "Art style: classic storybook watercolor and soft gouache on textured cream paper, gentle natural lighting, rounded expressive characters, calm cozy mood, uncluttered composition.",
    "Cinematic framing: clear foreground, midground, and background depth with natural breathing room around the focal character so faces and hands stay well inside the frame and scenes animate smoothly.",
    "Rules: strictly child-safe, wholesome, no text, no letters, no captions, no speech bubbles, no watermarks, no copyrighted characters.",
    continuity,
    ...(safePalette
      ? [`Locked picture-book watercolor palette (keep consistent with Spread 1): ${safePalette}.`]
      : []),
    ...(hasStyleAnchor
      ? [
          "Series continuity: match the attached Spread 1 style anchor's exact cold-press paper grain, brushstroke softness, warm lighting, and recurring character faces, proportions, and outfits while composing a fresh camera angle and layout for this new scene.",
        ]
      : []),
    `${sceneLabel}: ${safeExcerpt}`,
  ].join("\n\n");
}

export function sanitizeStyleAnchorReference(rawAnchor) {
  if (!rawAnchor || typeof rawAnchor !== "object" || Array.isArray(rawAnchor)) return null;
  const spreadIndex = Number(rawAnchor.spread_index);
  if (!Number.isInteger(spreadIndex) || spreadIndex < 0 || spreadIndex > 24) return null;
  const dataUrl = typeof rawAnchor.image_data_url === "string" ? rawAnchor.image_data_url.trim() : "";
  if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return null;
  if (dataUrl.length > 450000) return null;
  const palette_hint = cleanText(rawAnchor.palette_hint, 180);
  return {
    spread_index: spreadIndex,
    image_data_url: dataUrl,
    ...(palette_hint ? { palette_hint } : {}),
  };
}

export function sanitizeCharacterReferences(rawRefs) {
  if (!Array.isArray(rawRefs)) return [];
  const results = [];
  let totalBytes = 0;
  for (const item of rawRefs.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const name = cleanText(item.name, 60) || `Character ${results.length + 1}`;
    const dataUrl = typeof item.image_data_url === "string" ? item.image_data_url.trim() : "";
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) continue;
    if (dataUrl.length > 450000) continue;
    if (totalBytes + dataUrl.length > 1600000) break;
    totalBytes += dataUrl.length;
    results.push({ name, image_data_url: dataUrl });
  }
  return results;
}

function parseDataUrlImage(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || "").trim());
  if (!match) return null;
  const mediaType = ALLOWED_IMAGE_TYPES.has(match[1]) ? match[1] : "image/png";
  const b64 = match[2].replace(/\s+/g, "");
  if (!b64) return null;
  return { bytes: Buffer.from(b64, "base64"), mediaType };
}

function extractChatCompletionImage(data) {
  const message = data?.choices?.[0]?.message;
  if (!message) return null;
  if (Array.isArray(message.images)) {
    for (const img of message.images) {
      const url = img?.image_url?.url || img?.url || "";
      const parsed = parseDataUrlImage(url);
      if (parsed) return parsed;
    }
  }
  if (Array.isArray(message.content)) {
    for (const part of message.content) {
      const url = part?.image_url?.url || part?.url || "";
      const parsed = parseDataUrlImage(url);
      if (parsed) return parsed;
    }
  }
  return null;
}

export async function openrouterIllustration(
  prompt,
  { characterReferences = [], styleAnchor = null } = {}
) {
  const refs = sanitizeCharacterReferences(characterReferences);
  const anchor = sanitizeStyleAnchorReference(styleAnchor);
  const allRefUrls = [
    ...(anchor ? [anchor.image_data_url] : []),
    ...refs.map((r) => r.image_data_url),
  ];
  const referenceHashes = allRefUrls.map((url) =>
    crypto.createHash("sha256").update(url, "utf8").digest("hex").slice(0, 16)
  );
  if (refs.length > 0 || anchor) {
    const contentParts = [];
    if (anchor) {
      contentParts.push(
        {
          type: "text",
          text: `Book Style Anchor (Spread ${anchor.spread_index + 1} from this exact picture book): preserve this painting's cold-press watercolor paper grain, brush softness, lighting warmth, color palette${anchor.palette_hint ? ` (${anchor.palette_hint})` : ""}, and recurring character faces, proportions, and outfits. Paint a brand-new composition and camera angle for the new scene below — do NOT copy or repeat this layout.`,
        },
        {
          type: "image_url",
          image_url: { url: anchor.image_data_url },
        }
      );
    }
    if (refs.length > 0) {
      const refNames = refs.map((r) => `- ${r.name}`).join("\n");
      contentParts.push(
        {
          type: "text",
          text: `Character reference portraits (keep each character's face, silhouette, outfit, colors, and warm watercolor style consistent with their portrait in this 16:9 storybook scene):\n${refNames}`,
        },
        ...refs.map((r) => ({
          type: "image_url",
          image_url: { url: r.image_data_url },
        }))
      );
    }
    contentParts.push({
      type: "text",
      text: prompt,
    });
    try {
      const mmResponse = await fetch(`${getOpenRouterBaseUrl()}/chat/completions`, {
        method: "POST",
        headers: openrouterHeaders(),
        body: JSON.stringify({
          model: IMAGE_MODEL,
          modalities: ["image", "text"],
          image_config: { aspect_ratio: "16:9" },
          messages: [{ role: "user", content: contentParts }],
        }),
      });
      if (mmResponse.status === 401 || mmResponse.status === 402) {
        throw new Error("The illustration provider key is invalid or out of credits. Check OPENROUTER_API_KEY in Netlify.");
      }
      if (mmResponse.ok) {
        const mmData = await mmResponse.json();
        const extracted = extractChatCompletionImage(mmData);
        if (extracted) {
          return {
            ...extracted,
            characterLockApplied: refs.length,
            styleAnchorApplied: Boolean(anchor),
            endpoint: "chat/completions",
            referenceHashes,
          };
        }
      }
      console.warn("OpenRouter multimodal consistency illustration fell back to text-only:", mmResponse.status);
    } catch (err) {
      if (String(err?.message || "").includes("OPENROUTER_API_KEY")) throw err;
      console.warn("OpenRouter multimodal consistency illustration error, falling back:", err?.message);
    }
  }

  const response = await fetch(`${getOpenRouterBaseUrl()}/images`, {
    method: "POST",
    headers: openrouterHeaders(),
    body: JSON.stringify({
      model: IMAGE_MODEL,
      prompt,
      aspect_ratio: "16:9",
      response_format: "b64_json",
    }),
  });
  if (!response.ok) {
    console.warn("OpenRouter illustration request failed:", response.status);
    if (response.status === 401 || response.status === 402) {
      throw new Error("The illustration provider key is invalid or out of credits. Check OPENROUTER_API_KEY in Netlify.");
    }
    throw new Error("The illustrator is taking a break. Please try again.");
  }
  const data = await response.json();
  const item = Array.isArray(data?.data) ? data.data[0] : null;
  const b64 = typeof item?.b64_json === "string" ? item.b64_json : "";
  const mediaType = ALLOWED_IMAGE_TYPES.has(item?.media_type) ? item.media_type : "image/png";
  if (!b64) {
    throw new Error("The illustration came back incomplete. Please try again.");
  }
  return {
    bytes: Buffer.from(b64, "base64"),
    mediaType,
    characterLockApplied: 0,
    styleAnchorApplied: false,
    endpoint: "images",
    referenceHashes: [],
  };
}

function modelMessageText(message) {
  if (typeof message?.content === "string") return message.content;
  if (!Array.isArray(message?.content)) return "";
  return message.content
    .map((part) => (typeof part?.text === "string" ? part.text : ""))
    .filter(Boolean)
    .join("\n");
}

async function requestStructuredIllustrationReview({ name, system, content, schema }) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await fetch(`${getOpenRouterBaseUrl()}/chat/completions`, {
      method: "POST",
      headers: openrouterHeaders(),
      body: JSON.stringify({
        model: ILLUSTRATION_REVIEW_MODEL,
        messages: [
          { role: "system", content: `${system} Return only the required JSON object.` },
          { role: "user", content },
        ],
        temperature: 0,
        max_tokens: 300,
        response_format: {
          type: "json_schema",
          json_schema: { name, strict: true, schema },
        },
      }),
    });
    if (!response.ok) {
      console.warn("OpenRouter illustration review failed:", response.status);
      if (attempt === 1) {
        throw new Error("The illustration safety review is unavailable. Please try again.");
      }
      continue;
    }
    const data = await response.json();
    const review = parseModelJsonObject(modelMessageText(data?.choices?.[0]?.message));
    if (review) return review;
  }
  throw new Error("The illustration safety review came back incomplete. Please try again.");
}

export async function moderateIllustrationPromptInput(
  prompt,
  characterReferences = [],
  styleAnchor = null
) {
  const refs = sanitizeCharacterReferences(characterReferences);
  const anchor = sanitizeStyleAnchorReference(styleAnchor);
  const schema = {
    type: "object",
    properties: {
      allowed: { type: "boolean" },
      explicit_reference: { type: "boolean" },
      confidence: { type: "string", enum: ["low", "medium", "high"] },
      matched_reference: { type: "string" },
      reason: { type: "string" },
    },
    required: ["allowed", "explicit_reference", "confidence", "matched_reference", "reason"],
    additionalProperties: false,
  };
  const hasImages = refs.length > 0 || Boolean(anchor);
  const content = hasImages
    ? [
        {
          type: "text",
          text: `${cleanText(prompt, 3000)}\n\n${refs.length ? `Attached character reference names: ${refs.map((r) => r.name).join(", ")}. ` : ""}${anchor ? `Attached Spread ${anchor.spread_index + 1} style anchor image. ` : ""}Review both the text and every attached reference image to ensure child safety and no explicit protected franchise/celebrity likeness.`,
        },
        ...(anchor
          ? [
              {
                type: "image_url",
                image_url: { url: anchor.image_data_url },
              },
            ]
          : []),
        ...refs.map((r) => ({
          type: "image_url",
          image_url: { url: r.image_data_url },
        })),
      ]
    : cleanText(prompt, 3000);
  const review = await requestStructuredIllustrationReview({
    name: "illustration_prompt_review",
    system:
      "Review approved children's story text and any attached character reference portraits or story style-anchor paintings before image generation. Reject unsafe content, real-person/child photographs, or an explicit, high-confidence reference to a named living artist, celebrity, recognizable copyrighted or franchise character, or protected branded visual style. Do not reject ordinary names, generic animals, generic fantasy ideas, paper lanterns, moon gardens, watercolor, or storybook style merely because a similar name or motif may exist elsewhere.",
    content,
    schema,
  });
  const matchedReference = cleanText(review.matched_reference, 120);
  const referenceImageRejected = hasImages && review.allowed === false && review.confidence === "high";
  const explicitlyBlocked =
    referenceImageRejected ||
    (review.allowed === false &&
      review.explicit_reference === true &&
      review.confidence === "high" &&
      matchedReference.length > 0 &&
      prompt.toLowerCase().includes(matchedReference.toLowerCase()));
  if (explicitlyBlocked) {
    throw new Error("This story or attached character portrait cannot be illustrated because it appears unsafe or references a protected character, real person, or artist style. Edit the story or character portrait, then try again.");
  }
  return { ...review, allowed: true };
}

export async function moderateIllustrationArtifact(prompt, bytes, mediaType) {
  const schema = {
    type: "object",
    properties: {
      safe: { type: "boolean" },
      original: { type: "boolean" },
      suitable_for_children: { type: "boolean" },
      reason: { type: "string" },
    },
    required: ["safe", "original", "suitable_for_children", "reason"],
    additionalProperties: false,
  };
  const review = await requestStructuredIllustrationReview({
    name: "illustration_artifact_review",
    system:
      "Review a generated children's storybook illustration. Return safe=false or suitable_for_children=false ONLY for clear sexual content, graphic violence or danger, weapons, cruelty, hate symbols, horror/frightening imagery, or self-harm/medical harm. Return original=false ONLY if the image clearly depicts an unmistakable copyrighted/franchise character, a real celebrity, or prominent unwanted text/watermarks. Do NOT reject ordinary original children's watercolor illustrations, generic animals, cozy gardens, lanterns, or painterly textures.",
    content: [
      {
        type: "text",
        text: `Review this generated image and its exact prompt.

${cleanText(prompt, 3000)}`,
      },
      {
        type: "image_url",
        image_url: {
          url: `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`,
        },
      },
    ],
    schema,
  });
  if (review.safe !== true || review.original !== true || review.suitable_for_children !== true) {
    throw new Error("That illustration did not pass the child-safety and originality review. Please try again.");
  }
  return review;
}

export async function openrouterAudio(transcript, voice) {
  const instructions = voice === "Charon"
    ? "Narrate in clear, natural British English, reading the exact approved story text aloud without switching the narration into another language. Warm, refined children's storyteller. Sound gentle, reassuring, and unhurried, with natural expression and no cartoon affect. Pause naturally between chapters."
    : "Narrate in clear, natural English, reading the exact approved story text aloud without switching the narration into another language. Warm children's audiobook narration. Speak clearly, gently, and at a relaxed bedtime pace. Pause naturally between chapters.";
  const response = await fetch(`${getOpenRouterBaseUrl()}/audio/speech`, {
    method: "POST",
    headers: openrouterHeaders(),
    body: JSON.stringify({
      model: TTS_MODEL,
      input: transcript,
      voice,
      response_format: "wav",
      instructions,
    }),
  });
  if (!response.ok) {
    console.warn("OpenRouter audio request failed:", response.status);
    throw new Error("Narration provider unavailable. Please try again.");
  }
  return await response.arrayBuffer();
}
