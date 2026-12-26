import { ALLOWED_VOICES, getOpenRouterKey, jsonResponse } from "../lib/storybox.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const aiEnabled = Boolean(getOpenRouterKey());
  return jsonResponse({
    aiEnabled,
    audioEnabled: aiEnabled,
    voices: Object.entries(ALLOWED_VOICES).map(([id, description]) => ({ id, description })),
  });
};

export const config = {
  path: "/api/config",
};
