import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import {
  MOVIE_MODEL,
  buildMovieClipPrompt,
  isInvitedMovieUser,
  issueMovieJobToken,
  parseFrameDataUrl,
  parseMovieJsonBody,
  pollOpenRouterMovieClip,
  refundMoviePilotClip,
  reserveMoviePilotClip,
  submitOpenRouterMovieClip,
  verifyIllustrationToken,
  verifyMovieJobToken,
} from "../lib/movie-pilot.mjs";
import {
  buildStorySpreads,
  getOpenRouterKey,
  jsonResponse,
  moderateIllustrationPromptInput,
  normalizeStoryForNarration,
  storyDigest,
  approvalAvailable,
  verifyApprovalToken,
} from "../lib/storybox.mjs";
import { policy } from "../lib/moderation.mjs";

export default async (req) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!getOpenRouterKey()) {
    return jsonResponse({ error: "Movie pilot generation is not enabled on this preview yet." }, 503);
  }

  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse(
      { error: "Sign in as a parent to create hybrid movies in the invite-only pilot." },
      401
    );
  }

  if (req.method === "GET") {
    const url = new URL(req.url);
    const jobToken = url.searchParams.get("job_token") || "";
    const verified = verifyMovieJobToken(jobToken, auth.user.id);
    if (!verified) {
      return withRefreshedSession(
        jsonResponse({ error: "This movie clip job has expired or is invalid. Please retry the clip." }, 400),
        auth
      );
    }
    try {
      const result = await pollOpenRouterMovieClip(verified.pollingUrl);
      if (result.status === "completed") {
        return withRefreshedSession(
          new Response(result.bytes, {
            status: 200,
            headers: {
              "Content-Type": result.contentType || "video/mp4",
              "Cache-Control": "no-store",
              "X-Storybox-Movie-Model": MOVIE_MODEL,
              ...(result.costUsd !== null ? { "X-Storybox-Movie-Cost-Usd": String(result.costUsd) } : {}),
            },
          }),
          auth
        );
      }
      if (result.status === "failed") {
        const refund = await refundMoviePilotClip(auth.user, verified.jobId);
        return withRefreshedSession(
          jsonResponse(
            {
              status: "failed",
              error: result.error || "Video clip generation failed.",
              remaining_clips: refund.remainingClips,
            },
            200
          ),
          auth
        );
      }
      return withRefreshedSession(jsonResponse({ status: "pending", model: MOVIE_MODEL }, 200), auth);
    } catch (err) {
      return withRefreshedSession(
        jsonResponse({ error: err?.message || "Could not check clip status. Please try again." }, 502),
        auth
      );
    }
  }

  if (!isSameOrigin(req)) {
    return withRefreshedSession(jsonResponse({ error: "Cross-origin movie requests are not allowed." }, 403), auth);
  }

  if (!isInvitedMovieUser(auth.user)) {
    return withRefreshedSession(
      jsonResponse({ error: "This account is not on the invite-only movie pilot list yet." }, 403),
      auth
    );
  }

  const parsed = await parseMovieJsonBody(req);
  if (parsed.error) return withRefreshedSession(parsed.error, auth);
  const body = parsed.body || {};

  let normalized;
  try {
    normalized = normalizeStoryForNarration(body.title, body.chapters);
  } catch (err) {
    return withRefreshedSession(jsonResponse({ error: err.message }, 400), auth);
  }

  const spreads = buildStorySpreads(normalized.chapters);
  const spreadIndex = Number(body.spread_index);
  if (!Number.isInteger(spreadIndex) || spreadIndex < 0 || spreadIndex >= spreads.length) {
    return withRefreshedSession(jsonResponse({ error: "Choose a valid scene to animate." }, 400), auth);
  }

  const visualBible = typeof body.visual_bible === "string" ? body.visual_bible : "";
  const digest = storyDigest(normalized.title, normalized.chapters, visualBible, body.learning_guide);
  if (!approvalAvailable()) {
    return withRefreshedSession(jsonResponse({ error: policy.approvalUnavailable }, 503), auth);
  }
  const approvalToken = body.approval_token;
  if (!approvalToken || !verifyApprovalToken(approvalToken, digest)) {
    return withRefreshedSession(
      jsonResponse({ error: "Approve the story before creating a movie." }, 403),
      auth
    );
  }

  let frame;
  try {
    frame = parseFrameDataUrl(body.frame_data_url);
  } catch (err) {
    return withRefreshedSession(jsonResponse({ error: err.message }, 400), auth);
  }

  const illustrationToken = body.illustration_token;
  if (
    !illustrationToken ||
    !verifyIllustrationToken({
      token: illustrationToken,
      storyDigest: digest,
      spreadIndex,
      imageBytes: frame.bytes,
    })
  ) {
    return withRefreshedSession(
      jsonResponse(
        { error: "Re-illustrate this scene so Storybox can verify the approved watercolor artwork before animating." },
        403
      ),
      auth
    );
  }

  let nextFrame = null;
  if (typeof body.next_frame_data_url === "string" && body.next_frame_data_url.trim()) {
    if (spreadIndex + 1 >= spreads.length) {
      return withRefreshedSession(
        jsonResponse({ error: "Cannot bridge past the final scene of the story." }, 400),
        auth
      );
    }
    try {
      nextFrame = parseFrameDataUrl(body.next_frame_data_url);
    } catch (err) {
      return withRefreshedSession(jsonResponse({ error: err.message }, 400), auth);
    }
    const nextIllustrationToken = body.next_illustration_token;
    if (
      !nextIllustrationToken ||
      !verifyIllustrationToken({
        token: nextIllustrationToken,
        storyDigest: digest,
        spreadIndex: spreadIndex + 1,
        imageBytes: nextFrame.bytes,
      })
    ) {
      return withRefreshedSession(
        jsonResponse(
          { error: "Re-illustrate the next scene so Storybox can verify its approved watercolor artwork before bridging." },
          403
        ),
        auth
      );
    }
  }

  const reservation = await reserveMoviePilotClip(auth.user);
  if (!reservation.allowed) {
    return withRefreshedSession(
      jsonResponse(
        {
          error: "You have used your free invite-only pilot movie clips for this account.",
          remaining_clips: 0,
        },
        429
      ),
      auth
    );
  }

  try {
    const prompt = buildMovieClipPrompt({
      title: normalized.title,
      chapters: normalized.chapters,
      spreadIndex,
      visualBible,
      directorNotes: typeof body.director_notes === "string" ? body.director_notes : "",
      bridgeToNextScene: Boolean(nextFrame),
    });
    await moderateIllustrationPromptInput(prompt);
    const job = await submitOpenRouterMovieClip({
      prompt,
      frameDataUrl: frame.dataUrl,
      nextFrameDataUrl: nextFrame ? nextFrame.dataUrl : "",
    });
    const jobToken = issueMovieJobToken({
      userId: auth.user.id,
      jobId: job.jobId,
      pollingUrl: job.pollingUrl,
    });
    return withRefreshedSession(
      jsonResponse(
        {
          status: "pending",
          job_id: job.jobId,
          job_token: jobToken,
          model: MOVIE_MODEL,
          bridged: Boolean(nextFrame),
          unlimited: reservation.unlimited,
          remaining_clips: reservation.remainingClips,
        },
        202
      ),
      auth
    );
  } catch (err) {
    await refundMoviePilotClip(auth.user);
    return withRefreshedSession(
      jsonResponse({ error: err?.message || "Could not start movie clip generation." }, 502),
      auth
    );
  }
};

export const config = {
  path: "/api/movie-clip",
};
