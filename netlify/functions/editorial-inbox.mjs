import { authEnabled, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import { jsonResponse } from "../lib/storybox.mjs";
import { isYouTubeFactoryAdmin } from "../lib/youtube-factory.mjs";
import {
  EDITORIAL_MEDIA_CHUNK_SIZE,
  MAX_RANGE_BYTES,
  checkEditorialMediaUpload,
  deleteEditorialInboxItem,
  getEditorialCaptions,
  getEditorialFeedback,
  getEditorialInboxThumbnail,
  getEditorialVideoBytes,
  getEditorialVideoManifest,
  listEditorialInboxItems,
  putEditorialCaptions,
  putEditorialVideoChunk,
  putEditorialVideoManifest,
  sanitizeEditorialId,
  updateEditorialInboxItem,
  upsertEditorialInboxItem,
  validateEditorialVideoManifest,
  verifyDirectorBearerToken,
} from "../lib/editorial-inbox.mjs";

async function authorizeRequest(req, { allowDirectorToken = false } = {}, deps = {}) {
  if (allowDirectorToken && verifyDirectorBearerToken(req)) {
    return { ok: true, mode: "director", auth: null };
  }
  if (!(deps.authEnabled || authEnabled)()) {
    return {
      ok: false,
      response: jsonResponse({ error: "Parent authentication is required for the Editorial Inbox." }, 503),
    };
  }
  const auth = await (deps.requireUser || requireUser)(req);
  if (auth.error) {
    return {
      ok: false,
      response: jsonResponse({ error: "Sign in as the Storybox admin to access the Editorial Inbox." }, 401),
    };
  }
  if (!isYouTubeFactoryAdmin(auth.user)) {
    return {
      ok: false,
      response: withRefreshedSession(
        jsonResponse({ error: "Editorial Inbox access is restricted to the Storybox admin account." }, 403),
        auth
      ),
    };
  }
  return { ok: true, mode: "admin", auth };
}

function finalize(res, auth) {
  return auth ? withRefreshedSession(res, auth) : res;
}

async function handleMediaUpload(req, params, deps) {
  const media = params.get("media");
  const method = { video: "PUT", captions: "PUT", "video-complete": "POST" };
  if (!Object.hasOwn(method, media)) {
    return jsonResponse({ error: "Invalid editorial media type." }, 400);
  }
  if (req.method !== method[media]) {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!verifyDirectorBearerToken(req, deps.directorToken)) {
    return jsonResponse({ error: "A valid Storybox Director token is required." }, 401);
  }
  const id = sanitizeEditorialId(params.get("id"));
  if (!id) return jsonResponse({ error: "A valid editorial item id is required." }, 400);
  const options = { store: deps.store };
  try {
    const { status, error, expectedSha256 } = await checkEditorialMediaUpload(id, media, deps);
    if (error) return jsonResponse({ error }, status);
    if (media === "video-complete") {
      const manifest = await req.json().catch(() => null);
      if (!validateEditorialVideoManifest(manifest)) {
        return jsonResponse({ error: "Invalid editorial video manifest." }, 400);
      }
      if (expectedSha256 && manifest.sha256.toLowerCase() !== expectedSha256) {
        return jsonResponse({ error: "Video SHA-256 does not match the editorial revision." }, 409);
      }
      await putEditorialVideoManifest(id, manifest, options);
    } else {
      const indexParam = params.get("chunk");
      const index = /^\d+$/.test(indexParam || "") ? Number(indexParam) : NaN;
      if (media === "video" && !Number.isSafeInteger(index)) {
        return jsonResponse({ error: "A valid video chunk index is required." }, 400);
      }
      if (Number(req.headers.get("content-length")) > EDITORIAL_MEDIA_CHUNK_SIZE) {
        return jsonResponse({ error: "Editorial media upload exceeds 4 MB." }, 413);
      }
      const bytes = await req.arrayBuffer();
      if (bytes.byteLength > EDITORIAL_MEDIA_CHUNK_SIZE) {
        return jsonResponse({ error: "Editorial media upload exceeds 4 MB." }, 413);
      }
      if (!bytes.byteLength) {
        return jsonResponse({ error: "An editorial media upload cannot be empty." }, 400);
      }
      if (media === "video") await putEditorialVideoChunk(id, index, bytes, options);
      else if (!await putEditorialCaptions(id, bytes, { ...options, expectedSha256 })) {
        return jsonResponse({ error: "Captions SHA-256 does not match the editorial revision." }, 409);
      }
    }
    return jsonResponse({ ok: true });
  } catch {
    return jsonResponse({ error: "Unable to store editorial media." }, 500);
  }
}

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

async function handleMediaPlayback(req, params, { store }) {
  const video = params.has("video");
  const id = sanitizeEditorialId(params.get(video ? "video" : "captions"));
  if (!id || (video && params.has("captions"))) {
    return jsonResponse({ error: "A single valid editorial media id is required." }, 400);
  }
  const head = req.method === "HEAD";
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
  };
  try {
    if (!video) {
      const captions = await getEditorialCaptions(id, { store });
      if (!captions) return jsonResponse({ error: "Editorial captions not found." }, 404);
      return new Response(head ? null : captions, {
        headers: {
          ...headers,
          "Content-Type": "text/plain; charset=utf-8",
          "Content-Length": String(captions.byteLength),
        },
      });
    }
    const manifest = await getEditorialVideoManifest(id, { store });
    if (!manifest) return jsonResponse({ error: "Editorial video not found." }, 404);
    const { totalBytes } = manifest;
    headers["Content-Type"] = manifest.contentType;
    headers["Accept-Ranges"] = "bytes";
    if (head) {
      return new Response(null, { headers: { ...headers, "Content-Length": String(totalBytes) } });
    }
    const range = req.headers.get("range");
    const bounds = resolveVideoRange(range, totalBytes);
    if (!bounds) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, "Content-Range": `bytes */${totalBytes}` },
      });
    }
    const { start, end } = bounds;
    const bytes = await getEditorialVideoBytes(id, manifest, start, end, { store });
    if (!bytes) return jsonResponse({ error: "Editorial video is incomplete." }, 404);
    const partial = range !== null || totalBytes > MAX_RANGE_BYTES;
    headers["Content-Length"] = String(bytes.byteLength);
    if (partial) headers["Content-Range"] = `bytes ${start}-${end}/${totalBytes}`;
    return new Response(bytes, { status: partial ? 206 : 200, headers });
  } catch {
    return jsonResponse({ error: "Unable to load editorial media." }, 500);
  }
}

export async function handleEditorialInboxRequest(req, deps = {}) {
  const method = req.method;
  const requestUrl = new URL(req.url);
  const params = requestUrl.searchParams;
  if (params.has("media")) return handleMediaUpload(req, params, deps);
  const mediaPlayback = params.has("video") || params.has("captions");
  if (!(mediaPlayback ? ["GET", "HEAD"] : ["GET", "POST", "PATCH", "DELETE"]).includes(method)) {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const feedbackId = sanitizeEditorialId(params.get("feedback") || "");
  const allowDirectorToken = method === "POST" || (!mediaPlayback && method === "GET" && Boolean(feedbackId));
  const access = deps.authorize
    ? await deps.authorize(req, { allowDirectorToken })
    : await authorizeRequest(req, { allowDirectorToken }, deps);
  if (!access.ok) return access.response;
  if (mediaPlayback) return finalize(await handleMediaPlayback(req, params, deps), access.auth);
  if (method === "POST" && access.mode !== "director") {
    return finalize(
      jsonResponse({ error: "Only Storybox Director may submit Editorial Inbox deliveries." }, 403),
      access.auth
    );
  }

  const store = deps.store;
  const repoOptions = {
    store,
    ...(deps.gitInboxDir !== undefined ? { gitInboxDir: deps.gitInboxDir } : {}),
    ...(deps.gitItems !== undefined ? { gitItems: deps.gitItems } : {}),
  };

  if (method === "GET") {
    if (access.mode === "director") {
      const feedback = await getEditorialFeedback(feedbackId, repoOptions).catch(() => null);
      return feedback
        ? jsonResponse({ feedback })
        : jsonResponse({ error: "Editorial feedback not found." }, 404);
    }
    const url = requestUrl;
    const thumbnailId = sanitizeEditorialId(url.searchParams.get("thumbnail") || "");
    if (thumbnailId) {
      try {
        const thumbnail = await getEditorialInboxThumbnail(thumbnailId, repoOptions);
        if (!thumbnail) {
          return finalize(jsonResponse({ error: "Editorial thumbnail not found." }, 404), access.auth);
        }
        return finalize(
          new Response(thumbnail.body, {
            status: 200,
            headers: {
              "Content-Type": thumbnail.contentType,
              "Cache-Control": "private, max-age=300",
              "X-Content-Type-Options": "nosniff",
            },
          }),
          access.auth
        );
      } catch (err) {
        return finalize(
          jsonResponse({ error: err.message || "Unable to load editorial thumbnail." }, 500),
          access.auth
        );
      }
    }
    const status = url.searchParams.get("status") || "all";
    try {
      const data = await listEditorialInboxItems({ status, ...repoOptions, resolveHostedMedia: true });
      return finalize(jsonResponse(data), access.auth);
    } catch (err) {
      return finalize(jsonResponse({ error: err.message || "Unable to load Editorial Inbox." }, 500), access.auth);
    }
  }

  if (method === "DELETE") {
    const url = new URL(req.url);
    const id = sanitizeEditorialId(url.searchParams.get("id") || "");
    const revisionId = String(url.searchParams.get("revision") || "").trim();
    if (!id) {
      return finalize(jsonResponse({ error: "A valid editorial item id is required." }, 400), access.auth);
    }
    try {
      const result = await deleteEditorialInboxItem(id, { revisionId, ...repoOptions });
      if (!result) {
        return finalize(jsonResponse({ error: "Editorial inbox item not found." }, 404), access.auth);
      }
      return finalize(jsonResponse(result), access.auth);
    } catch (err) {
      return finalize(
        jsonResponse(
          { error: err.message || "Unable to delete editorial item." },
          Number(err.statusCode) || 400
        ),
        access.auth
      );
    }
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return finalize(jsonResponse({ error: "Invalid JSON request body." }, 400), access.auth);
  }

  if (method === "POST") {
    try {
      const result = await upsertEditorialInboxItem(body, repoOptions);
      return finalize(
        jsonResponse({ item: result.item, counts: result.counts }, result.created ? 201 : 200),
        access.auth
      );
    } catch (err) {
      return finalize(jsonResponse({ error: err.message || "Invalid editorial submission." }, 400), access.auth);
    }
  }

  if (method === "PATCH") {
    const id = sanitizeEditorialId(body?.id || "");
    if (!id) {
      return finalize(jsonResponse({ error: "A valid editorial item id is required." }, 400), access.auth);
    }
    try {
      const result = await updateEditorialInboxItem(id, body, repoOptions);
      if (!result) {
        return finalize(jsonResponse({ error: "Editorial inbox item not found." }, 404), access.auth);
      }
      return finalize(jsonResponse(result), access.auth);
    } catch (err) {
      return finalize(
        jsonResponse(
          { error: err.message || "Invalid editorial update." },
          Number(err.statusCode) || 400
        ),
        access.auth
      );
    }
  }

  return finalize(jsonResponse({ error: "Method not allowed." }, 405), access.auth);
}

export default async (req) => handleEditorialInboxRequest(req);

export const config = { path: "/api/editorial-inbox" };
