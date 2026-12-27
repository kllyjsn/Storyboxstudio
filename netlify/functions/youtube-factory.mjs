import { authEnabled, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import { jsonResponse } from "../lib/storybox.mjs";
import {
  buildStudioPresetForEpisode,
  getFactorySeriesCatalog,
  isYouTubeFactoryAdmin,
} from "../lib/youtube-factory.mjs";

export default async (req) => {
  if (req.method !== "GET" && req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!authEnabled()) {
    return jsonResponse({ error: "Parent authentication is required for the YouTube Factory." }, 503);
  }
  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse({ error: "Sign in as the Storybox admin to access the YouTube Factory." }, 401);
  }
  if (!isYouTubeFactoryAdmin(auth.user)) {
    return withRefreshedSession(
      jsonResponse({ error: "YouTube Factory access is restricted to the Storybox admin account." }, 403),
      auth
    );
  }

  if (req.method === "GET") {
    return withRefreshedSession(jsonResponse(getFactorySeriesCatalog()), auth);
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return withRefreshedSession(jsonResponse({ error: "Invalid JSON request body." }, 400), auth);
  }
  const episodeId = String(body?.episodeId || "").trim();
  const preset = buildStudioPresetForEpisode(episodeId);
  if (!preset) {
    return withRefreshedSession(jsonResponse({ error: "Unknown YouTube Factory episode." }, 404), auth);
  }
  return withRefreshedSession(jsonResponse({ preset }), auth);
};

export const config = { path: "/api/youtube-factory" };
