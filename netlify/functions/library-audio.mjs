import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import {
  deleteCloudAudio,
  finishCloudAudioUpload,
  getCloudAudio,
  saveCloudAudioPart,
} from "../lib/cloud-library.mjs";
import { jsonResponse } from "../lib/storybox.mjs";

export default async (req) => {
  const auth = await requireUser(req);
  if (auth.error) return jsonResponse({ error: "Sign in as a parent to play cloud audio." }, 401);
  const storyId = new URL(req.url).searchParams.get("id");
  if (req.method === "POST") {
    if (!isSameOrigin(req)) return jsonResponse({ error: "Invalid request." }, 403);
    const url = new URL(req.url);
    const total = Number(url.searchParams.get("total"));
    const partValue = url.searchParams.get("part");
    try {
      if (partValue === "finish") {
        await finishCloudAudioUpload(auth.user.id, storyId, total);
      } else {
        await saveCloudAudioPart(
          auth.user.id,
          storyId,
          Number(partValue),
          total,
          await req.arrayBuffer()
        );
      }
      return withRefreshedSession(jsonResponse({ ok: true }), auth);
    } catch (error) {
      return jsonResponse({ error: error?.message || "Audio upload failed." }, 400);
    }
  }
  if (req.method === "DELETE") {
    if (!isSameOrigin(req)) return jsonResponse({ error: "Invalid request." }, 403);
    await deleteCloudAudio(auth.user.id, storyId);
    return withRefreshedSession(jsonResponse({ ok: true }), auth);
  }
  if (req.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
  const stream = await getCloudAudio(auth.user.id, storyId);
  if (!stream) return jsonResponse({ error: "Audio not found." }, 404);
  return withRefreshedSession(new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "audio/wav",
      "Cache-Control": "private, no-store",
    },
  }), auth);
};

export const config = { path: "/api/library-audio" };
