import {
  isSameOrigin,
  requireUser,
  withRefreshedSession,
} from "../lib/auth.mjs";
import {
  deleteCloudLibrary,
  deleteCloudStory,
  listCloudStories,
  saveCloudStory,
} from "../lib/cloud-library.mjs";
import {
  approvalAvailable,
  jsonResponse,
  issueApprovalToken,
  normalizeStoryForNarration,
  parseJsonBody,
  storyDigest,
  verifyApprovalToken,
} from "../lib/storybox.mjs";
import { policy } from "../lib/moderation.mjs";

export default async (req) => {
  const auth = await requireUser(req);
  if (auth.error) return jsonResponse({ error: "Sign in as a parent to use the family library." }, 401);

  try {
    if (req.method === "GET") {
      const stories = await listCloudStories(auth.user.id);
      const issuedAt = Math.floor(Date.now() / 1000);
      const canIssueApproval = approvalAvailable();
      const authorizedStories = stories.map((story) => {
        if (!story.approved || !canIssueApproval) return story;
        const normalized = normalizeStoryForNarration(story.title, story.chapters);
        return {
          ...story,
          approvalToken: issueApprovalToken(
            storyDigest(normalized.title, normalized.chapters, story.visual_bible, story.learning_guide),
            issuedAt
          ),
        };
      });
      return withRefreshedSession(jsonResponse({ stories: authorizedStories }), auth);
    }
    if (!isSameOrigin(req)) return jsonResponse({ error: "Invalid request." }, 403);
    if (req.method === "PUT") {
      const parsed = await parseJsonBody(req);
      if (parsed.error) return parsed.error;
      const requestedStory = parsed.body?.story;
      let approved = false;
      if (requestedStory?.approved === true) {
        if (!approvalAvailable()) return jsonResponse({ error: policy.approvalUnavailable }, 503);
        const normalized = normalizeStoryForNarration(requestedStory.title, requestedStory.chapters);
        approved = verifyApprovalToken(
          requestedStory.approvalToken,
          storyDigest(
            normalized.title,
            normalized.chapters,
            requestedStory.visual_bible,
            requestedStory.learning_guide
          )
        );
        if (!approved) return jsonResponse({ error: "Approve this story again before saving it." }, 403);
      }
      const story = await saveCloudStory(auth.user.id, requestedStory, {
        approved,
        hasAudio: approved && requestedStory?.hasAudio === true,
      });
      return withRefreshedSession(jsonResponse({ story }), auth);
    }
    if (req.method === "DELETE") {
      const url = new URL(req.url);
      const storyId = url.searchParams.get("id");
      if (storyId) await deleteCloudStory(auth.user.id, storyId);
      else await deleteCloudLibrary(auth.user.id);
      return withRefreshedSession(jsonResponse({ ok: true }), auth);
    }
    return jsonResponse({ error: "Method not allowed." }, 405);
  } catch (error) {
    return jsonResponse({ error: error?.message || "The family library could not be updated." }, 400);
  }
};

export const config = { path: "/api/library" };
