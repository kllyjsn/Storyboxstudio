import { authEnabled, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import { jsonResponse } from "../lib/storybox.mjs";
import { isYouTubeFactoryAdmin } from "../lib/youtube-factory.mjs";
import {
  deleteEditorialInboxItem,
  getEditorialFeedback,
  getEditorialInboxThumbnail,
  listEditorialInboxItems,
  sanitizeEditorialId,
  updateEditorialInboxItem,
  upsertEditorialInboxItem,
  verifyDirectorBearerToken,
} from "../lib/editorial-inbox.mjs";

async function authorizeRequest(req, { allowDirectorToken = false } = {}) {
  if (allowDirectorToken && verifyDirectorBearerToken(req)) {
    return { ok: true, mode: "director", auth: null };
  }
  if (!authEnabled()) {
    return {
      ok: false,
      response: jsonResponse({ error: "Parent authentication is required for the Editorial Inbox." }, 503),
    };
  }
  const auth = await requireUser(req);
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

export async function handleEditorialInboxRequest(req, deps = {}) {
  const method = req.method;
  if (!["GET", "POST", "PATCH", "DELETE"].includes(method)) {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const requestUrl = new URL(req.url);
  const feedbackId = sanitizeEditorialId(requestUrl.searchParams.get("feedback") || "");
  const allowDirectorToken = method === "POST" || (method === "GET" && Boolean(feedbackId));
  const access = deps.authorize
    ? await deps.authorize(req, { allowDirectorToken })
    : await authorizeRequest(req, { allowDirectorToken });
  if (!access.ok) return access.response;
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
      const data = await listEditorialInboxItems({ status, ...repoOptions });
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
