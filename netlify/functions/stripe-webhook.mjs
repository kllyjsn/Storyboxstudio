import {
  extractPaidCreditGrant,
  getStripeWebhookSecret,
  verifyStripeWebhookSignature,
} from "../lib/movie-credits.mjs";
import { grantMovieCredits } from "../lib/movie-pilot.mjs";
import { jsonResponse } from "../lib/storybox.mjs";

export default async (req) => {
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }
  const webhookSecret = getStripeWebhookSecret();
  if (!webhookSecret) {
    return jsonResponse({ error: "Stripe webhook secret is not configured." }, 503);
  }

  const rawBody = await req.text();
  const signature = req.headers.get("stripe-signature") || "";
  if (!verifyStripeWebhookSignature(rawBody, signature, webhookSecret)) {
    return jsonResponse({ error: "Invalid Stripe webhook signature." }, 400);
  }

  let event;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: "Invalid webhook payload." }, 400);
  }

  if (
    event?.type === "checkout.session.completed" ||
    event?.type === "checkout.session.async_payment_succeeded"
  ) {
    const grant = extractPaidCreditGrant(event?.data?.object);
    if (grant) {
      await grantMovieCredits(grant.userId, grant.credits, grant.sessionId);
    }
  }

  return jsonResponse({ received: true }, 200);
};

export const config = {
  path: "/api/stripe-webhook",
};
