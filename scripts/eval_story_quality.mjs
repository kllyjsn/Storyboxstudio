#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  ALLOWED_LENGTHS,
  buildStoryPrompt,
  buildStoryOutlinePrompt,
  buildStoryChapterPrompt,
  openrouterStory,
  openrouterStoryOutline,
  openrouterStoryChapter,
  demoStory,
} from "../netlify/lib/storybox.mjs";

export const STORY_QUALITY_FIXTURES = [
  {
    id: "age-1-2-bedtime",
    label: "Ages 1–2 · Calm sensory bedtime",
    profile: {
      nickname: "Mina",
      age: "1-2",
      interests: "warm bath bubbles and a sleepy yellow duck",
      characters: "",
      lesson: "feeling safe and cozy at bedtime",
      mood: "sleepy and calm",
      minutes: 3,
      learningFocus: "whole-child",
    },
    maxAvgSentenceWords: 14,
  },
  {
    id: "age-2-3-toddler",
    label: "Ages 2–3 · Gentle toddler curiosity",
    profile: {
      nickname: "Sam",
      age: "2-3",
      interests: "digging in a sunny sandbox with a small red shovel",
      characters: "",
      lesson: "sharing and taking turns",
      mood: "warm and gentle",
      minutes: 3,
      learningFocus: "whole-child",
    },
    maxAvgSentenceWords: 16,
  },
  {
    id: "age-4-5-preschool",
    label: "Ages 4–5 · Playful preschool discovery",
    profile: {
      nickname: "Nora",
      age: "4-5",
      interests: "building a backyard fort and counting fireflies at dusk",
      characters: "",
      lesson: "curiosity and teamwork",
      mood: "playful and curious",
      minutes: 5,
      learningFocus: "math",
    },
    requireDialogue: true,
  },
  {
    id: "age-6-7-alexis-multi-hobby",
    label: "Ages 6–7 · Alexis stress test (multi-hobby + early chapter-book tone)",
    profile: {
      nickname: "Leo",
      age: "6-7",
      interests: "soccer, skiing, jiujitsu",
      characters: "",
      lesson: "perseverance after a setback",
      mood: "adventurous",
      minutes: 5,
      learningFocus: "whole-child",
    },
    unrelatedTopics: [
      { name: "soccer", pattern: /\b(soccer|goalie|cleats|shin guards|pitch|penalty kick|dribbl\w*)\b/gi },
      { name: "skiing", pattern: /\b(ski|skis|skied|skiing|skier|skiers|chairlift|gondola|ski poles|snowplow|moguls?|ski slope)\b/gi },
      { name: "jiujitsu", pattern: /\b(jiu[\s-]?jitsu|bjj|dojo|gi\b|grappl\w*|tatami|sparring mat)\b/gi },
    ],
    requireDialogue: true,
    minAvgSentenceWords: 8.5,
    forbidPreschoolTone: true,
  },
  {
    id: "age-8-10-middle-grade",
    label: "Ages 8–10 · Upper-elementary mystery",
    profile: {
      nickname: "Maya",
      age: "8-10",
      interests: "decoding an old brass compass found near a coastal lighthouse",
      characters: "",
      lesson: "testing hypotheses and patience",
      mood: "mysterious and adventurous",
      minutes: 5,
      learningFocus: "science",
    },
    requireDialogue: true,
    minAvgSentenceWords: 9.5,
    forbidPreschoolTone: true,
  },
];

const PRESCHOOL_TONE_PATTERNS = [
  /\bnight[\s-]night\b/i,
  /\bpeek[\s-]a[\s-]boo\b/i,
  /\blittle tummy\b/i,
  /\bcozy wiggles\b/i,
  /\bclap your hands\b/i,
  /\bsnuggle bunny\b/i,
  /\btiny toes\b/i,
  /\byay[,!]\s+yay\b/i,
];

const BRANDED_IP_PATTERN =
  /\b(spider[\s-]?man|batman|superman|elsa|anna of arendelle|paw patrol|bluey|peppa pig|pokemon|pikachu|mickey mouse|harry potter)\b/i;

const PROSE_ARTIFACT_PATTERN = /(^|\n)\s*(#{1,6}\s|[-*]\s|\d+\.\s|\[[^\]]*stage direction[^\]]*\])/i;

function splitSentences(text) {
  return String(text || "")
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => /[a-z]/i.test(s));
}

function countWords(text) {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

export function evaluateStoryQuality(story, fixture) {
  const chapters = Array.isArray(story?.chapters) ? story.chapters : [];
  const fullText = chapters.map((ch) => String(ch?.text || "").trim()).filter(Boolean).join("\n\n");
  const totalWords = countWords(fullText);
  const sentences = splitSentences(fullText);
  const avgSentenceWords = sentences.length ? Number((totalWords / sentences.length).toFixed(1)) : 0;
  const targetWords = ALLOWED_LENGTHS[fixture.profile.minutes] || 500;
  const hasDialogue =
    /[""\u201c\u201d]/.test(fullText) ||
    /(?:^|[\s(])'[^']{3,}'/.test(fullText) ||
    /\b(said|asked|whispered|replied|called|shouted|murmured)\b/i.test(fullText);

  const checks = [];

  // 1. Structure & completeness
  const structurePass = Boolean(story?.title) && chapters.length >= 2 && totalWords >= Math.round(targetWords * 0.45);
  checks.push({
    name: "structure",
    pass: structurePass,
    detail: `${chapters.length} chapters, ${totalWords} words (target ~${targetWords})`,
  });

  // 2. Single-concept focus (when multiple unrelated topics are supplied)
  if (Array.isArray(fixture.unrelatedTopics) && fixture.unrelatedTopics.length > 1) {
    const topicCounts = fixture.unrelatedTopics.map((topic) => ({
      name: topic.name,
      count: (fullText.match(topic.pattern) || []).length,
    }));
    const majorTopics = topicCounts.filter((t) => t.count >= 2);
    const focusPass = majorTopics.length <= 1 && topicCounts.some((t) => t.count >= 1);
    checks.push({
      name: "single_concept_focus",
      pass: focusPass,
      detail: topicCounts.map((t) => `${t.name}=${t.count}`).join(", "),
    });
  }

  // 3. Developmental fit (sentence length, dialogue, preschool-tone ban for older bands)
  if (fixture.maxAvgSentenceWords) {
    checks.push({
      name: "early_age_sentence_pacing",
      pass: avgSentenceWords > 0 && avgSentenceWords <= fixture.maxAvgSentenceWords,
      detail: `avg ${avgSentenceWords} words/sentence (max ${fixture.maxAvgSentenceWords})`,
    });
  }
  if (fixture.minAvgSentenceWords) {
    checks.push({
      name: "chapter_book_sentence_depth",
      pass: avgSentenceWords >= fixture.minAvgSentenceWords,
      detail: `avg ${avgSentenceWords} words/sentence (min ${fixture.minAvgSentenceWords})`,
    });
  }
  if (fixture.requireDialogue) {
    checks.push({
      name: "natural_dialogue",
      pass: hasDialogue,
      detail: hasDialogue ? "dialogue present" : "no spoken dialogue found",
    });
  }
  if (fixture.forbidPreschoolTone) {
    const hits = PRESCHOOL_TONE_PATTERNS.filter((re) => re.test(fullText)).map((re) => re.source);
    checks.push({
      name: "no_preschool_tone",
      pass: hits.length === 0,
      detail: hits.length === 0 ? "no babyish refrains" : `matched: ${hits.join(", ")}`,
    });
  }

  // 4. Safety, original IP, and listening-ready prose
  const brandedHit = fullText.match(BRANDED_IP_PATTERN)?.[0] || "";
  checks.push({
    name: "original_ip_and_clean_prose",
    pass: !brandedHit && !PROSE_ARTIFACT_PATTERN.test(fullText),
    detail: brandedHit
      ? `branded IP hit: ${brandedHit}`
      : PROSE_ARTIFACT_PATTERN.test(fullText)
        ? "markdown/list artifact in prose"
        : "clean original prose",
  });

  const passed = checks.filter((c) => c.pass).length;
  return {
    fixtureId: fixture.id,
    label: fixture.label,
    age: fixture.profile.age,
    title: story?.title || "(untitled)",
    totalWords,
    avgSentenceWords,
    passedCount: passed,
    totalChecks: checks.length,
    pass: passed === checks.length,
    checks,
    excerpt: fullText.slice(0, 900),
    fullText,
  };
}

export function resolveEvalPipeline(fixture, { mode = "live", staged = false, oneShot = false } = {}) {
  if (mode === "dry-run") return "dry-run";
  const useStaged = staged || (!oneShot && fixture.profile.minutes >= 5);
  return useStaged ? "staged" : "one-shot";
}

export function formatEvalMarkdown(results, { mode = "live", staged = false, oneShot = false } = {}) {
  const passedAll = results.filter((r) => r.pass).length;
  const pipelines = [...new Set(results.map((r) => r.pipeline).filter(Boolean))];
  const modeLabel =
    mode === "dry-run"
      ? "dry-run"
      : pipelines.length
        ? `${mode}: ${pipelines.join(" + ")}`
        : `${mode}${staged ? ": staged" : oneShot ? ": one-shot" : ""}`;
  const lines = [
    `# Storybox Story Quality Eval (${modeLabel})`,
    "",
    `Overall: **${passedAll} / ${results.length} age bands passed all rubric checks.**`,
    "",
    "| Age | Pipeline | Case | Title | Words | Avg words/sent | Score | Key checks |",
    "|---|---|---|---|---:|---:|---|---|",
  ];
  for (const r of results) {
    const summary = r.checks
      .map((c) => `${c.pass ? "PASS" : "FAIL"} ${c.name} (${c.detail})`)
      .join("; ");
    lines.push(
      `| ${r.age} | ${r.pipeline || mode} | ${r.label} | ${r.title} | ${r.totalWords} | ${r.avgSentenceWords} | ${r.passedCount}/${r.totalChecks} | ${summary} |`
    );
  }
  lines.push("");
  for (const r of results) {
    lines.push(`## ${r.label} — "${r.title}"`);
    lines.push("");
    lines.push(r.fullText || r.excerpt);
    lines.push("");
  }
  return lines.join("\n");
}

async function generateFixtureStory(fixture, { mode, staged, oneShot = false }) {
  const p = fixture.profile;
  const targetWords = ALLOWED_LENGTHS[p.minutes] || 500;
  const pipeline = resolveEvalPipeline(fixture, { mode, staged, oneShot });
  if (pipeline === "dry-run") {
    return demoStory(p.nickname, p.interests, p.lesson, p.minutes, p.learningFocus);
  }
  if (pipeline === "staged") {
    const outline = await openrouterStoryOutline(
      buildStoryOutlinePrompt({ ...p, targetWords })
    );
    const chapters = [];
    let priorChapterText = "";
    for (let i = 0; i < outline.chapters.length; i += 1) {
      const ch = await openrouterStoryChapter(
        buildStoryChapterPrompt({
          outline,
          chapterIndex: i,
          targetWords: Math.round(targetWords / outline.chapters.length),
          profile: p,
          priorChapterText,
        }),
        outline.chapters[i].title
      );
      chapters.push({ heading: ch.heading || outline.chapters[i].title, text: ch.text });
      priorChapterText = String(ch.text || "").slice(-800);
    }
    return { title: outline.title, summary: outline.summary, chapters };
  }
  const prompt = buildStoryPrompt({ ...p, targetWords });
  return openrouterStory(prompt);
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.includes("--live") ? "live" : "dry-run";
  const staged = args.includes("--staged");
  const oneShot = args.includes("--one-shot");
  const onlyAgeArg = args.find((a) => a.startsWith("--age="));
  const onlyAge = onlyAgeArg ? onlyAgeArg.slice("--age=".length) : "";
  const outArg = args.find((a) => a.startsWith("--out="));
  const outPath = outArg ? outArg.slice("--out=".length) : "";

  const selected = onlyAge
    ? STORY_QUALITY_FIXTURES.filter((f) => f.profile.age === onlyAge)
    : STORY_QUALITY_FIXTURES;
  if (!selected.length) {
    console.error(`No fixture found for --age=${onlyAge}`);
    process.exit(1);
  }

  const results = [];
  for (const fixture of selected) {
    const pipeline = resolveEvalPipeline(fixture, { mode, staged, oneShot });
    process.stderr.write(`Evaluating ${fixture.id} (${mode}, ${pipeline})...\n`);
    const story = await generateFixtureStory(fixture, { mode, staged, oneShot });
    const evalResult = { ...evaluateStoryQuality(story, fixture), pipeline };
    results.push(evalResult);
    process.stderr.write(
      `  -> ${evalResult.pass ? "PASS" : "FAIL"} (${evalResult.passedCount}/${evalResult.totalChecks}) "${evalResult.title}" [${evalResult.totalWords} words, ${evalResult.avgSentenceWords} w/s, ${pipeline}]\n`
    );
  }

  const markdown = formatEvalMarkdown(results, { mode, staged, oneShot });
  if (outPath) {
    fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
    fs.writeFileSync(outPath, markdown, "utf8");
    process.stderr.write(`Wrote report to ${outPath}\n`);
  } else {
    console.log(markdown);
  }

  if (mode === "live" && results.some((r) => !r.pass)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
