import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import {
  extractPaidCreditGrant,
  fetchStripeCheckoutSession,
  getStripeSecretKey,
} from "../lib/movie-credits.mjs";
import { getMoviePilotAccess, grantMovieCredits } from "../lib/movie-pilot.mjs";
import { jsonResponse } from "../lib/storybox.mjs";

export default async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isSameOrigin(req)) {
    return jsonResponse({ error: "Cross-origin checkout confirmation is not allowed." }, 403);
  }
  if (!getStripeSecretKey()) {
    return jsonResponse({ error: "Movie credit checkout is not enabled on this preview yet." }, 503);
  }
  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse({ error: "Sign in as a parent to confirm movie credits." }, 401);
  }

  let body = {};
  try {
    body = await req.json();
  } catch {
    return withRefreshedSession(jsonResponse({ error: "Invalid confirmation request." }, 400), auth);
  }

  const sessionId = typeof body?.session_id === "string" ? body.session_id.trim() : "";
  if (!sessionId) {
    return withRefreshedSession(jsonResponse({ error: "Missing checkout session id." }, 400), auth);
  }

  try {
    const session = await fetchStripeCheckoutSession(sessionId);
    const grant = extractPaidCreditGrant(session);
    if (!grant) {
      return withRefreshedSession(
        jsonResponse({ error: "Payment is still processing or could not be verified yet." }, 409),
        auth
      );
    }
    if (grant.userId !== auth.user.id) {
      return withRefreshedSession(
        jsonResponse({ error: "This checkout session belongs to a different parent account." }, 403),
        auth
      );
    }
    const creditResult = await grantMovieCredits(auth.user.id, grant.credits, grant.sessionId, grant.paymentIntentId);
    const moviePilot = await getMoviePilotAccess(auth.user);
    return withRefreshedSession(
      jsonResponse({
        ok: true,
        granted: creditResult.granted,
        duplicate: creditResult.duplicate,
        credits: creditResult.creditedCredits,
        creditsReversed: grant.credits - creditResult.creditedCredits,
        packName: grant.packName,
        moviePilot,
      }),
      auth
    );
  } catch (err) {
    const msg = err?.message || "Could not confirm movie credits.";
    const status = /invalid checkout session/i.test(msg) ? 400 : 502;
    return withRefreshedSession(jsonResponse({ error: msg }, status), auth);
  }
};

export const config = {
  path: "/api/movie-credits-confirm",
};
