import { ALLOWED_VOICES, getOpenRouterKey, jsonResponse } from "../lib/storybox.mjs";
import { authEnabled } from "../lib/auth.mjs";
import { moderationConfigured } from "../lib/moderation.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const aiEnabled = Boolean(getOpenRouterKey()) && moderationConfigured();
  return jsonResponse({
    aiEnabled,
    audioEnabled: aiEnabled,
    illustrationsEnabled: aiEnabled,
    moviePilotEnabled: aiEnabled && authEnabled(),
    accountEnabled: authEnabled(),
    voices: aiEnabled ? Object.entries(ALLOWED_VOICES).map(([id, description]) => ({ id, description })) : [],
  });
};

export const config = {
  path: "/api/config",
};
