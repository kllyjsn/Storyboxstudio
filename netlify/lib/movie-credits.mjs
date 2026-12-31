import crypto from "node:crypto";

export const MOVIE_CREDIT_PACKS = Object.freeze([
  Object.freeze({
    id: "starter",
    name: "First Film",
    priceCents: 900,
    priceLabel: "$9",
    credits: 4,
    approxFilms: "~1 short film",
    perFilmLabel: "$9 / film",
    description: "One complete 4-chapter 1080p bedtime film.",
    badge: "",
  }),
  Object.freeze({
    id: "family",
    name: "Family Movie Night",
    priceCents: 2400,
    priceLabel: "$24",
    credits: 12,
    approxFilms: "~3 short films",
    perFilmLabel: "$8 / film",
    description: "Three family movie nights — save 11%.",
    badge: "",
  }),
  Object.freeze({
    id: "season",
    name: "Season Pack",
    priceCents: 4900,
    priceLabel: "$49",
    credits: 28,
    approxFilms: "~7 short films",
    perFilmLabel: "$7 / film",
    description: "Seven short films for the season — save 22%.",
    badge: "Best value · $1.75/credit",
  }),
]);

const PACK_BY_ID = new Map(MOVIE_CREDIT_PACKS.map((pack) => [pack.id, pack]));
const STRIPE_SESSION_ID_RE = /^cs_(?:test|live)_[A-Za-z0-9_]{8,160}$/;
const STRIPE_WEBHOOK_TOLERANCE_SECONDS = 300;
const MOVIE_CREDITS_CHECKOUT_ENABLED = false;

export function getMovieCreditPack(packId) {
  if (typeof packId !== "string") return null;
  return PACK_BY_ID.get(packId.trim().toLowerCase()) || null;
}

export function getPublicMovieCreditPacks() {
  return MOVIE_CREDIT_PACKS.map((pack) => ({ ...pack }));
}

export function getStripeSecretKey() {
  return (process.env.STRIPE_SECRET_KEY || "").trim();
}

export function getStripeWebhookSecret() {
  return (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
}

export function stripeCreditsEnabled() {
  return MOVIE_CREDITS_CHECKOUT_ENABLED && Boolean(getStripeSecretKey() && getStripeWebhookSecret());
}

function getStripeApiBaseUrl() {
  if (process.env.NODE_ENV === "test" && process.env.STRIPE_API_BASE_URL) {
    return process.env.STRIPE_API_BASE_URL.trim().replace(/\/+$/, "");
  }
  return "https://api.stripe.com/v1";
}

function isValidCheckoutSessionId(sessionId) {
  if (typeof sessionId !== "string") return false;
  const trimmed = sessionId.trim();
  if (STRIPE_SESSION_ID_RE.test(trimmed)) return true;
  if (process.env.NODE_ENV === "test" && /^cs_test_[A-Za-z0-9_-]{3,120}$/.test(trimmed)) {
    return true;
  }
  return false;
}

export function buildMovieCreditsCheckoutForm({ pack, user, origin }) {
  let safeOrigin;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Invalid origin.");
    }
    safeOrigin = parsed.origin;
  } catch {
    throw new Error("Could not determine return URL for checkout.");
  }

  const form = new URLSearchParams();
  form.set("mode", "payment");
  form.set("client_reference_id", user.id);
  if (typeof user.email === "string" && user.email.trim()) {
    form.set("customer_email", user.email.trim());
  }
  form.set("success_url", `${safeOrigin}/?credits_checkout=success&session_id={CHECKOUT_SESSION_ID}`);
  form.set("cancel_url", `${safeOrigin}/?credits_checkout=cancelled`);
  form.set("line_items[0][quantity]", "1");
  form.set("line_items[0][price_data][currency]", "usd");
  form.set("line_items[0][price_data][unit_amount]", String(pack.priceCents));
  form.set(
    "line_items[0][price_data][product_data][name]",
    `Storybox ${pack.name} — ${pack.credits} Movie Credits`
  );
  form.set(
    "line_items[0][price_data][product_data][description]",
    `${pack.credits} credits for AI-generated 1080p scenes processed by OpenRouter and Google (Veo 3.1 Fast). Credits never expire. Failed scenes restore in-app scene credits, not a card refund. One-time digital purchase; review any applicable taxes at checkout. Contact Storybox for billing support.`
  );
  for (const [key, value] of Object.entries({
    product: "storybox_movie_credits",
    user_id: user.id,
    pack_id: pack.id,
    credits: String(pack.credits),
  })) {
    form.set(`metadata[${key}]`, value);
    form.set(`payment_intent_data[metadata][${key}]`, value);
  }
  return form;
}

export async function createMovieCreditsCheckoutSession({ packId, user, origin }) {
  if (!stripeCreditsEnabled()) {
    throw new Error("Movie credit checkout is not enabled on this preview yet.");
  }
  const secretKey = getStripeSecretKey();
  const pack = getMovieCreditPack(packId);
  if (!pack) {
    throw new Error("Choose a valid movie credit pack.");
  }
  if (!user?.id) {
    throw new Error("Sign in as a parent to buy movie credits.");
  }
  const form = buildMovieCreditsCheckoutForm({ pack, user, origin });
  const response = await fetch(`${getStripeApiBaseUrl()}/checkout/sessions`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: form.toString(),
  });
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!response.ok || !data?.url || !data?.id) {
    const errMsg = data?.error?.message || `Checkout could not start (${response.status}).`;
    throw new Error(String(errMsg).slice(0, 240));
  }
  return {
    sessionId: data.id,
    checkoutUrl: data.url,
    pack,
  };
}

export async function fetchStripeCheckoutSession(sessionId) {
  const secretKey = getStripeSecretKey();
  if (!secretKey) {
    throw new Error("Movie credit checkout is not enabled on this preview yet.");
  }
  if (!isValidCheckoutSessionId(sessionId)) {
    throw new Error("Invalid checkout session identifier.");
  }
  const response = await fetch(
    `${getStripeApiBaseUrl()}/checkout/sessions/${encodeURIComponent(sessionId.trim())}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
    }
  );
  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!response.ok || !data?.id) {
    const errMsg = data?.error?.message || `Could not verify checkout session (${response.status}).`;
    throw new Error(String(errMsg).slice(0, 240));
  }
  return data;
}

export function extractPaidCreditGrant(session) {
  if (!session || typeof session !== "object") return null;
  if (session.mode !== "payment") return null;
  if (session.payment_status !== "paid") return null;
  const meta = session.metadata && typeof session.metadata === "object" ? session.metadata : {};
  if (meta.product !== "storybox_movie_credits") return null;
  const pack = getMovieCreditPack(meta.pack_id);
  if (!pack) return null;
  if (Number(session.amount_total) !== pack.priceCents) return null;
  if (String(session.currency || "").toLowerCase() !== "usd") return null;
  const userId = String(meta.user_id || session.client_reference_id || "").trim();
  const sessionId = String(session.id || "").trim();
  if (!userId || !sessionId) return null;
  return {
    sessionId,
    paymentIntentId: stripeObjectId(session.payment_intent),
    userId,
    packId: pack.id,
    packName: pack.name,
    credits: pack.credits,
    amountCents: pack.priceCents,
  };
}

function stripeObjectId(value) {
  return typeof value === "string" ? value : typeof value?.id === "string" ? value.id : "";
}

async function fetchStripeReversalResource(path) {
  const secretKey = getStripeSecretKey();
  if (!secretKey) throw new Error("Stripe is not configured for credit reconciliation.");
  const response = await fetch(`${getStripeApiBaseUrl()}${path}`, {
    headers: { Authorization: `Bearer ${secretKey}` },
  });
  if (!response.ok) throw new Error(`Could not reconcile Stripe credits (${response.status}).`);
  return response.json();
}

export async function extractCreditReversal(eventType, object) {
  const isRefund = eventType === "charge.refunded";
  if (!isRefund && eventType !== "charge.dispute.created") return null;
  const amount = isRefund ? object?.amount_refunded : object?.amount;
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;

  // Disputes reference the charge rather than inheriting its PaymentIntent metadata.
  const chargeId = isRefund ? object.id : stripeObjectId(object.charge);
  if (!chargeId) return null;
  const charge = isRefund
    ? object
    : await fetchStripeReversalResource(`/charges/${encodeURIComponent(chargeId)}`);
  const paymentIntentId = stripeObjectId(charge.payment_intent);
  if (!paymentIntentId) return null;

  let pack = getMovieCreditPack(charge.metadata?.pack_id);
  let userId = typeof charge.metadata?.user_id === "string" ? charge.metadata.user_id.trim() : "";
  let sessionId = "";
  if (charge.metadata?.product !== "storybox_movie_credits" || !pack || !userId) {
    const query = new URLSearchParams({ payment_intent: paymentIntentId });
    const sessions = await fetchStripeReversalResource(`/checkout/sessions?${query}`);
    const grant = sessions.data?.map(extractPaidCreditGrant).find(
      (item) => item?.paymentIntentId === paymentIntentId
    );
    if (!grant) return null;
    pack = getMovieCreditPack(grant.packId);
    userId = grant.userId;
    sessionId = grant.sessionId;
  }

  const chargeAmount = Number.isSafeInteger(charge.amount) && charge.amount > 0
    ? charge.amount
    : pack.priceCents;
  return {
    userId,
    paymentIntentId,
    sessionId,
    kind: isRefund ? "refund" : "dispute",
    packCredits: pack.credits,
    credits: Math.min(pack.credits, Math.ceil((amount / chargeAmount) * pack.credits)),
  };
}

export function verifyStripeWebhookSignature(
  rawBody,
  signatureHeader,
  webhookSecret = getStripeWebhookSecret(),
  nowSeconds = Math.floor(Date.now() / 1000)
) {
  if (typeof rawBody !== "string" || typeof signatureHeader !== "string" || !webhookSecret) {
    return false;
  }
  const parts = signatureHeader.split(",").map((part) => part.trim()).filter(Boolean);
  let timestamp = null;
  const signatures = [];
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    const val = part.slice(eq + 1).trim();
    if (key === "t" && /^\d+$/.test(val)) {
      timestamp = Number.parseInt(val, 10);
    } else if (key === "v1" && /^[0-9a-f]{64}$/i.test(val)) {
      signatures.push(val.toLowerCase());
    }
  }
  if (!timestamp || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - timestamp) > STRIPE_WEBHOOK_TOLERANCE_SECONDS) return false;

  const expected = crypto
    .createHmac("sha256", webhookSecret)
    .update(`${timestamp}.${rawBody}`)
    .digest("hex");
  const expectedBuf = Buffer.from(expected, "hex");
  return signatures.some((sig) => {
    const actualBuf = Buffer.from(sig, "hex");
    return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
  });
}
