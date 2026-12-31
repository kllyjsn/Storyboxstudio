import { isSameOrigin, requireUser, withRefreshedSession } from "../lib/auth.mjs";
import { createMovieCreditsCheckoutSession, stripeCreditsEnabled } from "../lib/movie-credits.mjs";
import { getOpenRouterKey, jsonResponse } from "../lib/storybox.mjs";

export default async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  if (!isSameOrigin(req)) {
    return jsonResponse({ error: "Cross-origin checkout requests are not allowed." }, 403);
  }
  if (!getOpenRouterKey() || !stripeCreditsEnabled()) {
    return jsonResponse({ error: "Movie credit checkout is not enabled on this preview yet." }, 503);
  }
  const auth = await requireUser(req);
  if (auth.error) {
    return jsonResponse({ error: "Sign in as a parent to buy movie credits." }, 401);
  }

  let body = {};
  try {
    body = await req.json();
  } catch {
    return withRefreshedSession(jsonResponse({ error: "Invalid checkout request." }, 400), auth);
  }

  try {
    const origin = new URL(req.url).origin;
    const session = await createMovieCreditsCheckoutSession({
      packId: body?.pack_id,
      user: auth.user,
      origin,
    });
    return withRefreshedSession(
      jsonResponse({
        checkoutUrl: session.checkoutUrl,
        sessionId: session.sessionId,
        pack: session.pack,
      }),
      auth
    );
  } catch (err) {
    const msg = err?.message || "Could not start credit checkout. Please try again.";
    const status = /valid movie credit pack/i.test(msg) ? 400 : 502;
    return withRefreshedSession(jsonResponse({ error: msg }, status), auth);
  }
};

export const config = {
  path: "/api/movie-credits-checkout",
};
