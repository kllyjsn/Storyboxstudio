import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import checkout, { validateMovieCreditsCheckoutAffirmation } from "../netlify/functions/movie-credits-checkout.mjs";
import webhook from "../netlify/functions/stripe-webhook.mjs";
import {
  buildMovieCreditsCheckoutForm,
  createMovieCreditsCheckoutSession,
  getPublicMovieCreditPacks,
  stripeCreditsEnabled,
} from "../netlify/lib/movie-credits.mjs";
import {
  getMoviePilotAccess,
  grantMovieCredits,
  issueMovieJobToken,
  MOVIE_PILOT_MAX_CLIPS_PER_USER,
  refundMoviePilotClip,
  reserveMoviePilotClip,
  verifyMovieJobToken,
} from "../netlify/lib/movie-pilot.mjs";

const origin = "https://storybox.example.com";
const webhookSecret = "whsec_storybox_test";
const parent = () => ({ id: randomUUID(), email: "parent@example.com", emailVerified: true });

function withTestEnvironment(t) {
  const env = {
    NODE_ENV: "test",
    OPENROUTER_API_KEY: "test-openrouter-key",
    STRIPE_SECRET_KEY: "sk_test_storybox",
    STRIPE_WEBHOOK_SECRET: webhookSecret,
    STRIPE_API_BASE_URL: "https://stripe.example.com/v1",
    MOVIE_PILOT_INVITED_EMAILS: "",
    MOVIE_PILOT_UNLIMITED_EMAILS: "",
  };
  const previous = Object.fromEntries(
    [...Object.keys(env), "MOVIE_CREDITS_CHECKOUT_ENABLED"].map((key) => [key, process.env[key]])
  );
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, env);
}

function checkoutRequest(body) {
  return new Request(`${origin}/api/movie-credits-checkout`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function signedEvent(type, object) {
  const body = JSON.stringify({ id: `evt_${randomUUID()}`, type, data: { object } });
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", webhookSecret).update(`${ts}.${body}`).digest("hex");
  return new Request(`${origin}/api/stripe-webhook`, {
    method: "POST",
    headers: { "stripe-signature": `t=${ts},v1=${sig}` },
    body,
  });
}

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("new movie Checkout is hard-disabled in every environment even with live-path configuration", async (t) => {
  withTestEnvironment(t);
  const buyer = parent();
  const stripe = t.mock.method(globalThis, "fetch", async () => {
    assert.fail("A disabled Checkout must not call Stripe");
  });
  for (const context of ["production", "deploy-preview", "branch-deploy", "dev"]) {
    const previousContext = process.env.CONTEXT;
    try {
      process.env.CONTEXT = context;
      for (const flag of [undefined, "false", "true"]) {
        if (flag === undefined) delete process.env.MOVIE_CREDITS_CHECKOUT_ENABLED;
        else process.env.MOVIE_CREDITS_CHECKOUT_ENABLED = flag;
        assert.equal(stripeCreditsEnabled(), false);
        const access = await getMoviePilotAccess(buyer);
        assert.equal(access.enabled, true);
        assert.equal(access.creditsEnabled, false);
        assert.equal(access.canPurchaseCredits, false);
        assert.deepEqual(access.packs, []);
        assert.equal((await checkout(checkoutRequest({ pack_id: "starter", parent_guardian_18_plus: true }))).status, 503);
      }
    } finally {
      if (previousContext === undefined) delete process.env.CONTEXT;
      else process.env.CONTEXT = previousContext;
    }
  }
  await assert.rejects(createMovieCreditsCheckoutSession({ packId: "starter", user: buyer, origin }), /not enabled/);
  assert.equal(stripe.mock.callCount(), 0);
});

test("Checkout affirmation requires literal true in an object", async () => {
  for (const body of [undefined, null, [], false, "true", 1, {}, ...[false, "true", 1, null, []].map(
    (value) => ({ parent_guardian_18_plus: value })
  )]) {
    const invalid = validateMovieCreditsCheckoutAffirmation(body);
    assert.equal(invalid?.status, 400);
    assert.match((await invalid.json()).error, /18 or older.*parent or legal guardian/);
  }
  assert.equal(validateMovieCreditsCheckoutAffirmation({ parent_guardian_18_plus: true }), null);
});

test("privacy, drawer, pack badges and Stripe form disclose the actual default and purchase terms", async () => {
  const [privacy, pilot, html, app] = await Promise.all([
    read("static/privacy.html"), read("netlify/lib/movie-pilot.mjs"), read("static/index.html"), read("static/app.js"),
  ]);
  const defaultModel = pilot.match(/MOVIE_MODEL = process\.env\.MOVIE_MODEL \|\| "([^"]+)"/)?.[1];
  assert.ok(defaultModel);
  assert.ok(privacy.includes(defaultModel));
  assert.match(privacy, /Veo 3\.1 Fast.*OpenRouter/);
  assert.doesNotMatch(privacy, /Mischief 2/);
  assert.match(privacy, /Draft for product testing.*\n.*not launch-ready legal advice/);

  assert.match(html, /id="buy-movie-credits-button"[^>]*aria-expanded="false"/);
  const drawer = html.match(/<section class="movie-credits-drawer hidden"[^>]*>[\s\S]*?<\/section>/)?.[0];
  assert.ok(drawer);
  const affirmation = drawer.match(/<input[^>]*id="movie-credits-adult-affirmation"[^>]*>/)?.[0];
  assert.ok(affirmation);
  assert.doesNotMatch(affirmation, /\schecked(?:[\s=>]|$)/);
  assert.match(drawer, /I am 18 or older and the parent or legal guardian/);
  assert.match(drawer, /href="\/terms".*href="\/privacy"/);
  assert.match(app, /if \(!affirmation\.checked\)[\s\S]*?affirmation\.focus\(\);\s*return;[\s\S]*?parent_guardian_18_plus: true/);
  assert.doesNotMatch(app, /pack\.id === "family"/);

  const packs = getPublicMovieCreditPacks();
  assert.ok(packs.every(({ badge }) => !badge.includes("Most popular")));
  const bestValue = packs.find(({ badge }) => badge.includes("Best value"));
  assert.ok(bestValue);
  assert.equal(bestValue?.badge, `Best value · $${(bestValue.priceCents / bestValue.credits / 100).toFixed(2)}/credit`);
  assert.ok(packs.every((p) => bestValue.priceCents / bestValue.credits <= p.priceCents / p.credits));

  const user = parent();
  const form = buildMovieCreditsCheckoutForm({ pack: bestValue, user, origin });
  const description = form.get("line_items[0][price_data][product_data][description]");
  for (const copy of [drawer, description]) {
    assert.match(copy, /AI-generated/);
    assert.match(copy, /OpenRouter and Google \(Veo 3\.1 Fast\)/);
    assert.match(copy, /Failed scenes restore in-app scene credits, not a card refund/);
    assert.match(copy, /taxes at checkout/);
    assert.match(copy, /Contact Storybox for billing/);
    assert.doesNotMatch(copy, /auto-refund/);
  }
  for (const [key, value] of Object.entries({
    product: "storybox_movie_credits", user_id: user.id, pack_id: bestValue.id, credits: String(bestValue.credits),
  })) {
    assert.equal(form.get(`metadata[${key}]`), value);
    assert.equal(form.get(`payment_intent_data[metadata][${key}]`), value);
  }
});

test("signed refund and dispute webhooks reconcile a payment once, including cumulative and out-of-order events", async (t) => {
  withTestEnvironment(t);
  const buyer = parent();
  const metadata = { product: "storybox_movie_credits", user_id: buyer.id, pack_id: "family", credits: "12" };
  const charge = { id: "ch_family", payment_intent: "pi_family", amount: 2400, metadata };
  const session = {
    id: "cs_test_family_123", mode: "payment", payment_status: "paid", currency: "usd",
    payment_intent: charge.payment_intent, amount_total: 2400, metadata,
  };
  const separateGrant = "cs_test_unrelated_123";
  await grantMovieCredits(buyer.id, 4, separateGrant, "pi_unrelated");
  const purchased = async () => (await getMoviePilotAccess(buyer)).purchasedCredits;
  let chargeLookupFails = false;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (url === "https://stripe.example.com/v1/charges/ch_family") {
      return chargeLookupFails ? new Response(null, { status: 500 }) : Response.json(charge);
    }
    assert.fail(`Unexpected Stripe lookup: ${url}`);
  });
  const send = async (type, object, status = 200) => {
    assert.equal((await webhook(signedEvent(type, object))).status, status);
  };
  const refund = (amount_refunded) => send("charge.refunded", { ...charge, amount_refunded });
  const dispute = (amount, status) => send("charge.dispute.created", { id: "dp_family", amount, charge: charge.id }, status);

  await refund(600);
  assert.equal(await purchased(), 4, "an early refund must not debit an unrelated pack");
  await send("checkout.session.completed", session);
  assert.equal(await purchased(), 13, "the delayed grant is already net of the refund");
  await refund(600);
  await refund(0);
  assert.equal(await purchased(), 13);
  await refund(1200);
  await refund(600);
  assert.equal(await purchased(), 10, "expanded or stale cumulative refund only debits the delta");

  chargeLookupFails = true;
  await dispute(1800, 502);
  assert.equal(await purchased(), 10);
  chargeLookupFails = false;
  await dispute(1800);
  await dispute(1800);
  assert.equal(await purchased(), 4, "combined reversals are capped at the credits in the affected pack");
  await refund(2400);
  await refund(2400);
  await send("checkout.session.async_payment_succeeded", session);
  assert.equal(await purchased(), 4, "a full reversal and replay preserve the unrelated purchase");
});

test("a partial refund and dispute of the remainder revoke the entire pack exactly once", async (t) => {
  withTestEnvironment(t);
  const buyer = parent();
  const charge = {
    id: "ch_split", payment_intent: "pi_split", amount: 900,
    metadata: { product: "storybox_movie_credits", user_id: buyer.id, pack_id: "starter" },
  };
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://stripe.example.com/v1/charges/ch_split");
    return Response.json(charge);
  });
  await grantMovieCredits(buyer.id, 4, "cs_test_split_123", charge.payment_intent);
  const refund = { ...charge, amount_refunded: 450 };
  const dispute = { id: "dp_split", amount: 450, charge: charge.id };
  const send = async (type, object) => assert.equal((await webhook(signedEvent(type, object))).status, 200);
  await send("charge.refunded", refund);
  assert.equal((await getMoviePilotAccess(buyer)).remainingClips, 2);

  await send("charge.dispute.created", dispute);
  assert.equal((await getMoviePilotAccess(buyer)).remainingClips, 0);
  await grantMovieCredits(buyer.id, 4, "cs_test_other_123", "pi_other");
  await send("charge.dispute.created", dispute);
  await send("charge.refunded", refund);
  assert.equal((await getMoviePilotAccess(buyer)).remainingClips, 4);
});

test("a pre-containment charge without payment metadata reconciles against its original checkout session", async (t) => {
  withTestEnvironment(t);
  const buyer = parent();
  await grantMovieCredits(buyer.id, 4, "cs_test_legacy_123");
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://stripe.example.com/v1/checkout/sessions?payment_intent=pi_legacy");
    return Response.json({ data: [{
      id: "cs_test_legacy_123", payment_intent: "pi_legacy", amount_total: 900,
      mode: "payment", payment_status: "paid", currency: "usd",
      metadata: { product: "storybox_movie_credits", user_id: buyer.id, pack_id: "starter" },
    }] });
  });
  const charge = { id: "ch_legacy", payment_intent: "pi_legacy", amount: 900, amount_refunded: 900, metadata: {} };
  assert.equal((await webhook(signedEvent("charge.refunded", charge))).status, 200);
  assert.equal((await webhook(signedEvent("charge.refunded", charge))).status, 200);
  assert.equal((await getMoviePilotAccess(buyer)).purchasedCredits, 0);
});

test("a signed job restores only its reservation bucket, even after other jobs run", async (t) => {
  withTestEnvironment(t);
  const buyer = parent();
  process.env.MOVIE_PILOT_INVITED_EMAILS = buyer.email;
  await grantMovieCredits(buyer.id, 4, "cs_test_bucket_123");
  const free = await reserveMoviePilotClip(buyer);
  assert.equal(free.bucket, "free");
  for (let index = 1; index < MOVIE_PILOT_MAX_CLIPS_PER_USER; index++) {
    assert.equal((await reserveMoviePilotClip(buyer)).bucket, "free");
  }
  const paid = await reserveMoviePilotClip(buyer);
  assert.equal(paid.bucket, "paid");
  assert.equal(paid.remainingClips, 3);

  const claims = { userId: buyer.id, jobId: "vid_free", pollingUrl: "https://openrouter.ai/api/v1/videos/vid_free" };
  const legacy = verifyMovieJobToken(issueMovieJobToken(claims), buyer.id);
  assert.equal(legacy.bucket, null);
  assert.equal((await refundMoviePilotClip(buyer, legacy.jobId, legacy.bucket)).refunded, false);
  assert.equal(verifyMovieJobToken(issueMovieJobToken({ ...claims, bucket: "unknown" }), buyer.id), null);
  const job = verifyMovieJobToken(issueMovieJobToken({ ...claims, bucket: free.bucket }), buyer.id);
  assert.equal(job.bucket, "free");
  assert.equal((await refundMoviePilotClip(buyer, job.jobId, job.bucket)).refunded, true);
  assert.equal((await refundMoviePilotClip(buyer, job.jobId, job.bucket)).refunded, false);
  const restored = await getMoviePilotAccess(buyer);
  assert.equal(restored.usedClips, MOVIE_PILOT_MAX_CLIPS_PER_USER - 1);
  assert.equal(restored.remainingClips, 4);
  assert.equal((await reserveMoviePilotClip(buyer)).bucket, "free");
  assert.equal((await refundMoviePilotClip(buyer, "vid_paid", paid.bucket)).remainingClips, 4);
  assert.equal((await refundMoviePilotClip(buyer, "vid_unlimited", "unlimited")).refunded, false);
});
