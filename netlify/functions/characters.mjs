import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import {
  deleteCloudCharacter,
  listCloudCharacters,
  saveCloudCharacter,
} from "../lib/characters.mjs";
import { jsonResponse, parseJsonBody } from "../lib/storybox.mjs";

export default async (req) => {
  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse({ error: "Sign in as a parent to sync your family characters." }, 401);
  }

  try {
    if (req.method === "GET") {
      const characters = await listCloudCharacters(auth.user.id);
      return withRefreshedSession(jsonResponse({ characters }), auth);
    }
    if (!isSameOrigin(req)) return jsonResponse({ error: "Invalid request." }, 403);
    if (req.method === "PUT") {
      const parsed = await parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const character = await saveCloudCharacter(auth.user.id, parsed.body?.character);
      return withRefreshedSession(jsonResponse({ character }), auth);
    }
    if (req.method === "DELETE") {
      const url = new URL(req.url);
      const characterId = url.searchParams.get("id");
      if (!characterId) return jsonResponse({ error: "Choose a character to delete." }, 400);
      await deleteCloudCharacter(auth.user.id, characterId);
      return withRefreshedSession(jsonResponse({ ok: true }), auth);
    }
    return jsonResponse({ error: "Method not allowed." }, 405);
  } catch (error) {
    return jsonResponse({ error: error?.message || "Could not update family characters." }, 400);
  }
};

export const config = { path: "/api/characters" };
