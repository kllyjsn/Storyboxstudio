import { jsonResponse } from "../lib/storybox.mjs";
import {
  MAX_RANGE_BYTES,
  getEditorialCaptions,
  getEditorialVideoBytes,
  getEditorialVideoManifest,
  sanitizeEditorialId,
} from "../lib/editorial-inbox.mjs";
import {
  getPublicLearnCatalog,
  getPublicLearnThumbnail,
  getPublishedLearnItem,
} from "../lib/learn.mjs";

function resolveVideoRange(header, totalBytes) {
  let start = 0;
  let requestedEnd = totalBytes - 1;
  if (header !== null) {
    const range = /^bytes=(\d*)-(\d*)$/i.exec(header);
    if (!range || (!range[1] && !range[2])) return null;
    if (!range[1]) {
      const suffix = Number(range[2]);
      if (suffix === 0) return null;
      start = Math.max(totalBytes - suffix, 0);
    } else {
      start = Number(range[1]);
      if (range[2]) requestedEnd = Number(range[2]);
    }
  }
  if (start >= totalBytes || requestedEnd < start) return null;
  const end = start + Math.min(requestedEnd - start, MAX_RANGE_BYTES - 1, totalBytes - start - 1);
  return { start, end };
}

function toWebVtt(rawBytes) {
  const text = new TextDecoder("utf-8").decode(rawBytes).replace(/^\uFEFF/, "").trim();
  if (/^WEBVTT\b/i.test(text)) {
    return new TextEncoder().encode(text + "\n");
  }
  const converted =
    "WEBVTT\n\n" +
    text
      .replace(/\r\n/g, "\n")
      .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2 --> $3.$4");
  return new TextEncoder().encode(converted + "\n");
}

export async function handleLearnRequest(req, deps = {}) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const head = req.method === "HEAD";
  const url = new URL(req.url);
  const thumbnailId = String(url.searchParams.get("thumbnail") || "").trim();
  const videoParam = url.searchParams.get("video");
  const captionsParam = url.searchParams.get("captions");
  const repoOptions = {
    store: deps.store,
    ...(deps.gitInboxDir !== undefined ? { gitInboxDir: deps.gitInboxDir } : {}),
    ...(deps.gitItems !== undefined ? { gitItems: deps.gitItems } : {}),
  };
  try {
    if (videoParam !== null || captionsParam !== null) {
      const isVideo = videoParam !== null;
      const id = sanitizeEditorialId(isVideo ? videoParam : captionsParam);
      if (!id || (isVideo && captionsParam !== null)) {
        return jsonResponse({ error: "A single valid Learn media id is required." }, 400);
      }
      const published = await getPublishedLearnItem(id, repoOptions);
      if (!published) {
        return jsonResponse({ error: "Published Learn media not found." }, 404);
      }
      const expectedHostedPath = isVideo
        ? `/api/editorial-inbox?video=${encodeURIComponent(id)}`
        : `/api/editorial-inbox?captions=${encodeURIComponent(id)}`;
      const publishedMediaUrl = isVideo ? published.videoUrl : published.captionsUrl;
      if (publishedMediaUrl !== expectedHostedPath) {
        return jsonResponse({ error: "Published Learn media not found." }, 404);
      }
      const baseHeaders = {
        "Cache-Control": "public, max-age=0, must-revalidate",
        "X-Content-Type-Options": "nosniff",
      };
      if (!isVideo) {
        const rawCaptions = await getEditorialCaptions(id, { store: deps.store });
        if (!rawCaptions) {
          return jsonResponse({ error: "Learn captions not found." }, 404);
        }
        const vtt = toWebVtt(rawCaptions);
        return new Response(head ? null : vtt, {
          status: 200,
          headers: {
            ...baseHeaders,
            "Content-Type": "text/vtt; charset=utf-8",
            "Content-Length": String(vtt.byteLength),
          },
        });
      }
      const manifest = await getEditorialVideoManifest(id, { store: deps.store });
      if (!manifest) {
        return jsonResponse({ error: "Learn video not found." }, 404);
      }
      const { totalBytes } = manifest;
      const headers = {
        ...baseHeaders,
        "Content-Type": manifest.contentType || "video/mp4",
        "Accept-Ranges": "bytes",
      };
      if (head) {
        return new Response(null, {
          status: 200,
          headers: { ...headers, "Content-Length": String(totalBytes) },
        });
      }
      const range = req.headers.get("range");
      if (range === null) {
        if (totalBytes <= MAX_RANGE_BYTES) {
          const bytes = await getEditorialVideoBytes(id, manifest, 0, totalBytes - 1, { store: deps.store });
          if (!bytes) {
            return jsonResponse({ error: "Learn video is incomplete." }, 404);
          }
          headers["Content-Length"] = String(bytes.byteLength);
          return new Response(bytes, { status: 200, headers });
        }
        let offset = 0;
        const stream = new ReadableStream({
          async pull(controller) {
            try {
              if (offset >= totalBytes) {
                controller.close();
                return;
              }
              const end = Math.min(offset + MAX_RANGE_BYTES - 1, totalBytes - 1);
              const chunk = await getEditorialVideoBytes(id, manifest, offset, end, { store: deps.store });
              if (!chunk) {
                controller.error(new Error("Learn video is incomplete."));
                return;
              }
              controller.enqueue(chunk);
              offset = end + 1;
              if (offset >= totalBytes) {
                controller.close();
              }
            } catch (err) {
              controller.error(err);
            }
          },
        });
        headers["Content-Length"] = String(totalBytes);
        return new Response(stream, { status: 200, headers });
      }
      const bounds = resolveVideoRange(range, totalBytes);
      if (!bounds) {
        return new Response(null, {
          status: 416,
          headers: { ...headers, "Content-Range": `bytes */${totalBytes}` },
        });
      }
      const { start, end } = bounds;
      const bytes = await getEditorialVideoBytes(id, manifest, start, end, { store: deps.store });
      if (!bytes) {
        return jsonResponse({ error: "Learn video is incomplete." }, 404);
      }
      headers["Content-Length"] = String(bytes.byteLength);
      headers["Content-Range"] = `bytes ${start}-${end}/${totalBytes}`;
      return new Response(bytes, { status: 206, headers });
    }

    if (thumbnailId) {
      const thumbnail = await getPublicLearnThumbnail(thumbnailId, repoOptions);
      if (!thumbnail) {
        return jsonResponse({ error: "Learn thumbnail not found." }, 404);
      }
      return new Response(head ? null : thumbnail.body, {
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
