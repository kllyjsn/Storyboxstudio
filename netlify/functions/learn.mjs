import { jsonResponse } from "../lib/storybox.mjs";
import {
  getPublicLearnCatalog,
  getPublicLearnThumbnail,
} from "../lib/learn.mjs";

export async function handleLearnRequest(req, deps = {}) {
  if (req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const url = new URL(req.url);
  const thumbnailId = String(url.searchParams.get("thumbnail") || "").trim();
  const repoOptions = {
    store: deps.store,
    ...(deps.gitInboxDir !== undefined ? { gitInboxDir: deps.gitInboxDir } : {}),
    ...(deps.gitItems !== undefined ? { gitItems: deps.gitItems } : {}),
  };
  try {
    if (thumbnailId) {
      const thumbnail = await getPublicLearnThumbnail(thumbnailId, repoOptions);
      if (!thumbnail) {
        return jsonResponse({ error: "Learn thumbnail not found." }, 404);
      }
      return new Response(thumbnail.body, {
        status: 200,
        headers: {
          "Content-Type": thumbnail.contentType,
          "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const catalog = await getPublicLearnCatalog(repoOptions);
    return jsonResponse(catalog, 200, {
      "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
    });
  } catch {
    return jsonResponse({ error: "Learn is temporarily unavailable." }, 503);
  }
}

export default async (req) => handleLearnRequest(req);

export const config = { path: "/api/learn" };
