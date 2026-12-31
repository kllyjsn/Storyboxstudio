import { ALLOWED_VOICES, ILLUSTRATIONS_ENABLED, getOpenRouterKey, jsonResponse } from "../lib/storybox.mjs";
import { authEnabled } from "../lib/auth.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const aiEnabled = Boolean(getOpenRouterKey());
  return jsonResponse({
    aiEnabled,
    audioEnabled: aiEnabled,
    illustrationsEnabled: ILLUSTRATIONS_ENABLED,
    moviePilotEnabled: aiEnabled && authEnabled(),
    accountEnabled: authEnabled(),
    voices: Object.entries(ALLOWED_VOICES).map(([id, description]) => ({ id, description })),
  });
};

export const config = {
  path: "/api/config",
};
