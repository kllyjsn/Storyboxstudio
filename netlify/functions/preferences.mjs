import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import {
  getFamilyPreferences,
  saveFamilyPreferences,
} from "../lib/cloud-library.mjs";
import { jsonResponse, parseJsonBody } from "../lib/storybox.mjs";

export default async (req) => {
  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse({ error: "Sign in as a parent to use saved preferences." }, 401);
  }
  try {
    if (req.method === "GET") {
      const preferences = await getFamilyPreferences(auth.user.id);
      return withRefreshedSession(jsonResponse({ preferences }), auth);
    }
    if (req.method === "PUT") {
      if (!isSameOrigin(req)) return jsonResponse({ error: "Invalid request." }, 403);
      const parsed = await parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const preferences = await saveFamilyPreferences(auth.user.id, parsed.body?.preferences);
      return withRefreshedSession(jsonResponse({ preferences }), auth);
    }
    return jsonResponse({ error: "Method not allowed." }, 405);
  } catch (error) {
    return jsonResponse({ error: error?.message || "Preferences could not be saved." }, 400);
  }
};

export const config = { path: "/api/preferences" };
