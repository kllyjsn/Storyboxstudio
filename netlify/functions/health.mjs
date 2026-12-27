import { getOpenRouterKey, jsonResponse } from "../lib/storybox.mjs";

export default async (req) => {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  return jsonResponse({ ok: true, ai: Boolean(getOpenRouterKey()) });
};

export const config = {
  path: "/api/health",
};
