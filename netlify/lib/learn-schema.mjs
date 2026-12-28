export const LEARN_TOPICS = Object.freeze({
  math: {
    label: "Mathematical thinking",
    description: "Patterns, quantity, shape, space, measurement, data, and reasoning.",
  },
  science: {
    label: "Science & discovery",
    description: "Observation, evidence, systems, living things, matter, and motion.",
  },
  language: {
    label: "Language & literacy",
    description: "Conversation, vocabulary, stories, sounds, reading, and writing.",
  },
  nature: {
    label: "Nature & place",
    description: "Seasonal noticing, ecology, stewardship, and outdoor inquiry.",
  },
  "social-emotional": {
    label: "Social & emotional",
    description: "Identity, empathy, self-regulation, agency, and relationships.",
  },
  music: {
    label: "Music & rhythm",
    description: "Listening, pulse, pattern, melody, movement, and making.",
  },
  "practical-life": {
    label: "Practical life",
    description: "Independence, care, planning, making, and everyday problem-solving.",
  },
});

export const LEARN_AGE_BANDS = Object.freeze({
  "0-12m": "Birth–12 months",
  "1-2": "1–2 years",
  "2-3": "2–3 years",
  "4-5": "4–5 years",
  "6-7": "6–7 years",
  "8-10": "8–10 years",
  "11-13": "11–13 years",
  "14-18": "14–18 years",
  adult: "Adults",
  "all-ages": "All ages",
});

export const LEARN_STANDARDS_FRAMEWORKS = Object.freeze({
  "ma-infant-toddler": {
    name: "Massachusetts Early Learning Guidelines for Infants and Toddlers",
    sourceUrl:
      "https://www.mass.gov/info-details/massachusetts-early-learning-guidelines-for-infants-and-toddlers",
  },
  "ma-math-2017": {
    name: "Massachusetts 2017 Mathematics Curriculum Framework",
    sourceUrl: "https://www.doe.mass.edu/frameworks/math/2017-06.pdf",
  },
  "head-start-elof": {
    name: "Head Start Early Learning Outcomes Framework: Ages Birth to Five",
    sourceUrl:
      "https://headstart.gov/interactive-head-start-early-learning-outcomes-framework-ages-birth-five",
  },
  nctm: {
    name: "NCTM Principles and Standards for School Mathematics",
    sourceUrl:
      "https://www.nctm.org/Standards-and-Positions/Principles-and-Standards/Principles,-Standards,-and-Expectations/",
  },
  "lehrplan-21": {
    name: "Lehrplan 21 Mathematics",
    sourceUrl: "https://www.lehrplan21.ch/fachbereiche",
  },
  "naeyc-dap": {
    name: "NAEYC Developmentally Appropriate Practice",
    sourceUrl:
      "https://www.naeyc.org/resources/position-statements/dap/principles",
  },
});

export const QUALITY_CRITERIA = Object.freeze({
  accuracy: "Accuracy & source integrity",
  developmentalFit: "Developmental fit",
  learningDesign: "Learning design",
  craft: "Story & media craft",
  safety: "Safety & wellbeing",
  accessibility: "Accessibility",
  culturalCare: "Cultural & linguistic care",
});

export const STANDARDS_DISCLAIMER =
  "Standards alignments reference public curriculum frameworks (Massachusetts Curriculum Frameworks & Early Learning Guidelines, Head Start ELOF, NCTM, NAEYC DAP, and Swiss Lehrplan 21) to help parents understand learning goals. Storybox Studio is independent and is not affiliated with or endorsed by these organizations.";

export const LEARN_MATH_PATHS = Object.freeze([
  {
    id: "math-0-12m-patterns",
    ageBand: "0-12m",
    ageLabel: "Birth–12 months",
    focus: "Rhythm, Contrast & First Patterns",
    summary:
      "Gentle repeating sounds, high-contrast watercolor shapes, and warm parent-baby turn-taking.",
    frameworks: ["MA Infant & Toddler Guidelines", "Head Start ELOF"],
  },
  {
    id: "math-1-2-quantity",
    ageBand: "1-2",
    ageLabel: "1–2 years",
    focus: "More, Less & One-to-One Matching",
    summary:
      "Everyday counting stories with concrete objects—two boots, three apples, and pairing games off-screen.",
    frameworks: ["MA Infant & Toddler Guidelines", "NAEYC DAP"],
  },
  {
    id: "math-2-3-shapes",
    ageBand: "2-3",
    ageLabel: "2–3 years",
    focus: "Shapes, Sorting & Spatial Words",
    summary:
      "Inside, beside, taller, and round explored through calm adventures and household object sorting.",
    frameworks: ["Head Start ELOF", "Lehrplan 21"],
  },
  {
    id: "math-4-5-measurement",
    ageBand: "4-5",
    ageLabel: "4–5 years",
    focus: "Counting, Comparing & Fair Sharing",
    summary:
      "Story-driven measurement, subitizing, and hands-on kitchen or nature comparisons.",
    frameworks: ["MA 2017 Math Framework", "NCTM"],
  },
  {
    id: "math-6-7-reasoning",
    ageBand: "6-7",
    ageLabel: "6–7 years",
    focus: "Number Sense, Place Value & Mental Strategies",
    summary:
      "Building flexible problem-solving, visual grouping, and explaining 'how do we know?' aloud.",
    frameworks: ["MA 2017 Math Framework", "NCTM", "Lehrplan 21"],
  },
  {
    id: "math-8-10-data",
    ageBand: "8-10",
    ageLabel: "8–10 years",
    focus: "Fractions, Geometry & Real-World Data",
    summary:
      "Story mysteries solved with fractions, scale drawings, and paper-and-pencil field observations.",
    frameworks: ["MA 2017 Math Framework", "NCTM", "Lehrplan 21"],
  },
]);

const QUALITY_KEYS = Object.keys(QUALITY_CRITERIA);

function cleanSingleLine(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001F\u007F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function cleanMultiLine(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, "")
    .trim()
    .slice(0, maxLength);
}

function sanitizeHttpsUrl(value, maxLength = 800) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxLength) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return "";
    return parsed.toString().slice(0, maxLength);
  } catch {
    return "";
  }
}

export function sanitizeLearnParentGuide(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const whyItMatters = cleanMultiLine(value.whyItMatters, 1200);
  const tryTogether = cleanMultiLine(value.tryTogether, 1200);
  const talkAbout = Array.isArray(value.talkAbout)
    ? value.talkAbout
        .map((item) => cleanSingleLine(item, 240))
        .filter(Boolean)
        .slice(0, 4)
    : [];
  if (!whyItMatters || !tryTogether || talkAbout.length < 1) return null;
  return { whyItMatters, talkAbout, tryTogether };
}

export function sanitizeOfflineCompanion(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const title = cleanSingleLine(value.title, 160);
  const activity = cleanMultiLine(value.activity, 1200);
  const materials = Array.isArray(value.materials)
    ? value.materials
        .map((item) => cleanSingleLine(item, 120))
        .filter(Boolean)
        .slice(0, 8)
    : [];
  const prompts = Array.isArray(value.prompts)
    ? value.prompts
        .map((item) => cleanSingleLine(item, 240))
        .filter(Boolean)
        .slice(0, 5)
    : [];
  const drawingPrompt = cleanSingleLine(value.drawingPrompt, 400);
  if (!title || !activity || materials.length < 1 || prompts.length < 1) {
    return null;
  }
  return { title, activity, materials, prompts, drawingPrompt };
}

export function sanitizeStandardsAlignments(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const frameworkId = cleanSingleLine(entry.frameworkId, 40).toLowerCase();
      const framework = LEARN_STANDARDS_FRAMEWORKS[frameworkId];
      if (!framework) return null;
      const code = cleanSingleLine(entry.code, 80);
      const description = cleanSingleLine(entry.description, 360);
      if (!description) return null;
      const key = `${frameworkId}:${code}:${description}`;
      if (seen.has(key)) return null;
      seen.add(key);
      return {
        frameworkId,
        frameworkName: framework.name,
        sourceUrl: framework.sourceUrl,
        code,
        description,
      };
    })
    .filter(Boolean)
    .slice(0, 10);
}

export function sanitizeSourceNotes(value) {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
      const title = cleanSingleLine(entry.title, 200);
      const organization = cleanSingleLine(entry.organization, 120);
      const url = sanitizeHttpsUrl(entry.url);
      const note = cleanSingleLine(entry.note, 400);
      if (!title || !organization || !url) return null;
      return { title, organization, url, note };
    })
    .filter(Boolean)
    .slice(0, 12);
}

export function sanitizeQualityReview(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      scores: Object.fromEntries(QUALITY_KEYS.map((key) => [key, 0])),
      total: 0,
      passed: false,
      notes: "",
    };
  }
  const scores = Object.fromEntries(
    QUALITY_KEYS.map((key) => {
      const score = Number(value.scores?.[key]);
      return [key, Number.isInteger(score) && score >= 1 && score <= 5 ? score : 0];
    })
  );
  const total = QUALITY_KEYS.reduce((sum, key) => sum + scores[key], 0);
  const passed = total >= 32 && QUALITY_KEYS.every((key) => scores[key] >= 4);
  return {
    scores,
    total,
    passed,
    notes: cleanMultiLine(value.notes, 1600),
  };
}

export function sanitizeLearnFields(value, existing = null) {
  const rawTopic = cleanSingleLine(
    value?.topic !== undefined ? value.topic : existing?.topic ?? "",
    40
  ).toLowerCase();
  const topic = LEARN_TOPICS[rawTopic] ? rawTopic : "";
  return {
    topic,
    transcript: cleanMultiLine(
      value?.transcript !== undefined ? value.transcript : existing?.transcript ?? "",
      50000
    ),
    parentGuide: sanitizeLearnParentGuide(
      value?.parentGuide !== undefined ? value.parentGuide : existing?.parentGuide
    ),
    offlineCompanion: sanitizeOfflineCompanion(
      value?.offlineCompanion !== undefined
        ? value.offlineCompanion
        : existing?.offlineCompanion
    ),
    standardsAlignments: sanitizeStandardsAlignments(
      value?.standardsAlignments !== undefined
        ? value.standardsAlignments
        : existing?.standardsAlignments
    ),
    sourceNotes: sanitizeSourceNotes(
      value?.sourceNotes !== undefined ? value.sourceNotes : existing?.sourceNotes
    ),
  };
}

export function validateLearnPublication(item, qualityReview) {
  const errors = [];
  if (!LEARN_TOPICS[item?.topic]) errors.push("a supported learning topic");
  if (!LEARN_AGE_BANDS[item?.ageBand]) errors.push("a supported age band");
  if (!item?.learningGoal) errors.push("a clear learning goal");
  if (!item?.transcript) errors.push("a complete transcript");
  if (!item?.parentGuide) errors.push("a parent guide");
  if (!item?.offlineCompanion) errors.push("a printable Take it offline companion");
  if (!Array.isArray(item?.standardsAlignments) || item.standardsAlignments.length < 1) {
    errors.push("at least one standards alignment");
  }
  if (!Array.isArray(item?.sourceNotes) || item.sourceNotes.length < 1) {
    errors.push("at least one source note");
  }
  if (!qualityReview?.passed) errors.push("a passing Storybox quality review");
  if (errors.length) {
    throw new Error(`Learn publication requires ${errors.join(", ")}.`);
  }
}
