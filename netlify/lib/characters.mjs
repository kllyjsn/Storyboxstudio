import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";

const CHARACTER_STORE = "storybox-family-characters";
const MAX_CHARACTERS_PER_FAMILY = 24;
export const ALLOWED_CHARACTER_ROLES = new Set([
  "Child hero",
  "Animal companion",
  "Magical friend",
  "Wise guide",
  "Playful sidekick",
]);

function userPrefix(userId) {
  return createHash("sha256").update(userId).digest("hex");
}

function cleanString(value, maxLength) {
  return typeof value === "string"
    ? value.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim().slice(0, maxLength)
    : "";
}

export function validCharacterId(value) {
  return typeof value === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(value);
}

const CHARACTER_PII_PATTERN =
  /([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|https?:\/\/\S+|\b\d{3}[-.\s]?\d{3}[-.\s]?\d{4}\b)/i;
const CHARACTER_ADDRESS_PATTERN =
  /\b\d{2,5}\s+(?!(?:the|a|an|crossing|along|across|down|up|on|in|by|near|of|to|from)\b)[a-z]+(?:\s+(?!(?:the|a|an|crossing|along|across|down|up|on|in|by|near|of|to|from)\b)[a-z]+){0,2}\s+(?:street|st\.?|avenue|ave\.?|road|rd\.?|lane|ln\.?|drive|dr\.?|boulevard|blvd\.?|court|ct\.?|way)\b/i;
const CHARACTER_SCHOOL_PATTERN =
  /\b[A-Z][a-z'.-]{1,24}(?:\s+[A-Z][a-z'.-]{1,24}){0,2}\s+(?:Elementary School|Middle School|High School|Preschool(?!-age)|Pre-School(?!-age)|Daycare|Montessori|Academy|elementary school|middle school|high school|preschool(?!-age)|pre-school(?!-age)|daycare|montessori|academy)\b/;

function assertNoChildIdentifiers(fields) {
  for (const field of fields) {
    if (!field) continue;
    if (
      CHARACTER_PII_PATTERN.test(field) ||
      CHARACTER_ADDRESS_PATTERN.test(field) ||
      CHARACTER_SCHOOL_PATTERN.test(field)
    ) {
      throw new Error(
        "Use only a first name or nickname and visual details — remove emails, phone numbers, links, home addresses, or school names."
      );
    }
  }
}

export function sanitizePortraitUrl(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return /^\/art\/characters\/[a-z0-9-]{1,40}\.webp$/.test(trimmed) ? trimmed : "";
}

export function sanitizeCharacter(value) {
  if (!value || typeof value !== "object" || !validCharacterId(value.id)) {
    throw new Error("A valid character ID is required.");
  }
  const name = cleanString(value.name, 40);
  if (!name) throw new Error("Give your character a name or nickname.");
  const rawRole = cleanString(value.role, 32);
  const role = ALLOWED_CHARACTER_ROLES.has(rawRole) ? rawRole : "Child hero";
  const appearance = cleanString(value.appearance, 240);
  if (!appearance) throw new Error("Describe what your character looks like.");
  const outfit = cleanString(value.outfit, 160);
  const palette = cleanString(value.palette, 120);
  const personality = cleanString(value.personality, 160);
  assertNoChildIdentifiers([name, appearance, outfit, palette, personality]);
  const portraitUrl = sanitizePortraitUrl(value.portraitUrl);
  return {
    id: value.id,
    name,
    role,
    appearance,
    outfit,
    palette,
    personality,
    hasPortrait: value.hasPortrait === true || Boolean(portraitUrl),
    portraitUrl,
    portraitStale: value.portraitStale === true,
    portraitModel: cleanString(value.portraitModel, 80),
    portraitGeneratedAt: cleanString(value.portraitGeneratedAt, 40),
    createdAt: cleanString(value.createdAt, 40) || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function buildCharacterPortraitPrompt(character) {
  const clean = sanitizeCharacter({
    id: character?.id || "preview-character",
    name: character?.name || "",
    role: character?.role || "Child hero",
    appearance: character?.appearance || "",
    outfit: character?.outfit || "",
    palette: character?.palette || "",
    personality: character?.personality || "",
  });
  const outfitLine = clean.outfit ? `Signature outfit and props: ${clean.outfit}.` : "";
  const paletteLine = clean.palette
    ? `Color palette: ${clean.palette}.`
    : "Color palette: warm cream paper, honey gold, soft sage green, and gentle sky blue.";
  const personalityLine = clean.personality ? `Expression and personality: ${clean.personality}.` : "";
  return [
    "Create a warm, hand-painted cold-press watercolor children's picture-book character portrait on soft textured cream paper.",
    `Subject: ${clean.name} (${clean.role.toLowerCase()}).`,
    `Appearance: ${clean.appearance}.`,
    outfitLine,
    paletteLine,
    personalityLine,
    "Composition: full-body or three-quarter storybook character study centered cleanly against a gentle sunlit watercolor vignette background, friendly expressive eyes, consistent proportions, cozy timeless picture-book charm.",
    "Strictly original character design. No text, letters, labels, frames, signatures, watermarks, or copyrighted characters. Completely child-safe and warm.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function composeCharactersVisualBible(characters = [], maxLength = 600) {
  const valid = (Array.isArray(characters) ? characters : []).filter((c) => c && c.name && c.appearance);
  if (!valid.length) return "";
  const prefix = "Recurring cast — ";
  const suffix = ". Keep faces, outfits, proportions, and warm watercolor palette consistent in every scene.";
  const fullItems = valid.map((c) => {
    const parts = [`${c.name} (${c.role || "character"}): ${c.appearance}`];
    if (c.outfit) parts.push(`wearing ${c.outfit}`);
    if (c.palette) parts.push(`palette: ${c.palette}`);
    return parts.join("; ");
  });
  const unclipped = `${prefix}${fullItems.join(" | ")}${suffix}`;
  if (unclipped.length <= maxLength) return unclipped;
  const compactPrefix = "Cast: ";
  const compactSuffix = ". Keep faces, outfits & palettes consistent.";
  const compactItems = valid.map((c) => [c.name, c.appearance, c.outfit, c.palette].filter(Boolean).join(", "));
  const compactUnclipped = `${compactPrefix}${compactItems.join(" | ")}${compactSuffix}`;
  if (compactUnclipped.length <= maxLength) return compactUnclipped;
  const budget = Math.max(80, maxLength - compactPrefix.length - compactSuffix.length);
  const perCharBudget = Math.max(40, Math.floor((budget - (valid.length - 1) * 3) / valid.length));
  const items = compactItems.map((full) =>
    full.length <= perCharBudget ? full : `${full.slice(0, Math.max(12, perCharBudget - 1)).trimEnd()}…`
  );
  return `${compactPrefix}${items.join(" | ")}${compactSuffix}`.slice(0, maxLength);
}

export function composeCharactersPromptSummary(characters = [], customCharacters = "", maxLength = 180) {
  const valid = (Array.isArray(characters) ? characters : []).filter((c) => c && c.name);
  const extra = cleanString(customCharacters, maxLength);
  const rawParts = valid.map((c) =>
    c.personality ? `${c.name} (${c.personality})` : `${c.name} (${c.role || "friend"})`
  );
  if (extra) rawParts.push(extra);
  if (!rawParts.length) return "";
  const unclipped = rawParts.join("; ");
  if (unclipped.length <= maxLength) return unclipped;
  const perSlot = Math.max(18, Math.floor((maxLength - (rawParts.length - 1) * 2) / rawParts.length));
  return rawParts
    .map((full) => (full.length <= perSlot ? full : `${full.slice(0, Math.max(8, perSlot - 1)).trimEnd()}…`))
    .join("; ")
    .slice(0, maxLength);
}

function characterKey(userId, characterId) {
  return `${userPrefix(userId)}/${characterId}`;
}

function charactersStore() {
  return getStore(CHARACTER_STORE, { consistency: "strong" });
}

export async function listCloudCharacters(userId) {
  const store = charactersStore();
  const { blobs } = await store.list({ prefix: `${userPrefix(userId)}/` });
  const characters = await Promise.all(
    blobs.slice(0, MAX_CHARACTERS_PER_FAMILY).map(async (blob) => {
      try {
        return await store.get(blob.key, { type: "json" });
      } catch {
        return null;
      }
    })
  );
  return characters
    .filter(Boolean)
    .sort((a, b) => String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")));
}

export async function saveCloudCharacter(userId, rawCharacter) {
  const character = sanitizeCharacter(rawCharacter);
  const store = charactersStore();
  const existing = await store.get(characterKey(userId, character.id), { type: "json" });
  if (!existing) {
    const { blobs } = await store.list({ prefix: `${userPrefix(userId)}/` });
    if (blobs.length >= MAX_CHARACTERS_PER_FAMILY) {
      throw new Error(`You can save up to ${MAX_CHARACTERS_PER_FAMILY} characters in your family library.`);
    }
  }
  await store.setJSON(characterKey(userId, character.id), character);
  return character;
}

export async function deleteCloudCharacter(userId, characterId) {
  if (!validCharacterId(characterId)) throw new Error("A valid character ID is required.");
  await charactersStore().delete(characterKey(userId, characterId));
}

export async function deleteAllCloudCharacters(userId) {
  const store = charactersStore();
  const { blobs } = await store.list({ prefix: `${userPrefix(userId)}/` });
  await Promise.all(blobs.map(({ key }) => store.delete(key)));
}
