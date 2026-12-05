// Buying credits with Stripe Checkout (plain REST, no SDK). The webhook grants credits once per checkout session
// after verifying Stripe's signature and the amount paid, and takes them back on refunds and disputes.
// Without Stripe keys the store is closed, except in dev mode (localhost, or STUDIO_DEV_STORE=1), where packs are
// granted for free and the site says so. It never falls open in production.
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { grant, reverse } from "./credits.js";
import type { DB } from "./db.js";
import type { User } from "./auth.js";

export type Pack = (typeof config.studio.packs)[number];
export const packById = (id: string) => config.studio.packs.find((p) => p.id === id) ?? null;

const local = () => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(config.studio.url);
/** Free packs for testing: only without a Stripe key, and only on localhost or when asked for explicitly. */
export const devMode = () => !config.studio.stripeKey && (process.env.STUDIO_DEV_STORE === "1" || local());
export const storeOpen = () => devMode() || (!!config.studio.stripeKey && !!config.studio.stripeWebhookSecret);

/** Refuse to start with a store that would take money without granting credits, or hand out credits for free. */
export function checkStoreConfig() {
  const { stripeKey, stripeWebhookSecret, url } = config.studio;
  if (stripeKey && !stripeWebhookSecret) throw new Error("STRIPE_SECRET_KEY is set but STRIPE_WEBHOOK_SECRET isn't: payments would never grant credits.");
  if (!stripeKey && process.env.STUDIO_DEV_STORE === "1" && url.startsWith("https:")) throw new Error("STUDIO_DEV_STORE=1 on an https site would give credits away. Set the Stripe keys instead.");
}

export class StoreClosed extends Error {}

/** Start a purchase. Returns Stripe's hosted checkout URL, or { dev: true } after granting in dev mode. */
export async function checkout(db: DB, user: User, pack: Pack): Promise<{ url: string } | { dev: true }> {
  if (devMode()) {
    await grant(db, user.id, pack.credits, "purchase", `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`, `${pack.label} pack (dev mode, no charge)`);
    return { dev: true };
  }
  if (!storeOpen()) throw new StoreClosed("The store isn't open yet.");
  const f = new URLSearchParams({
    mode: "payment",
    success_url: `${config.studio.url}/app?paid=1`,
    cancel_url: `${config.studio.url}/app?store=1`,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(pack.cents),
    "line_items[0][price_data][product_data][name]": `${pack.credits} Blockwright credits (${pack.label})`,
    client_reference_id: String(user.id),
    customer_email: user.email,
    "metadata[user_id]": String(user.id),
    "metadata[pack]": pack.id,
  });
  const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.studio.stripeKey}`, "Content-Type": "application/x-www-form-urlencoded" },
    body: f,
    signal: AbortSignal.timeout(20_000),
  });
  const body: any = await res.json();
  if (!res.ok || !body.url) throw new Error(`Stripe: ${body?.error?.message ?? res.status}`);
  return { url: body.url };
}

/** Check a Stripe-Signature header ("t=...,v1=...") against the raw body. Rejects replays older than 5 minutes. */
export function verifySignature(raw: Buffer, header: string, secret: string, now = Date.now()): boolean {
  const parts = Object.fromEntries(String(header ?? "").split(",").map((kv) => kv.split("=") as [string, string]));
  const t = Number(parts.t);
  const sigs = String(header ?? "").split(",").filter((kv) => kv.startsWith("v1=")).map((kv) => kv.slice(3));
  if (!t || !sigs.length || Math.abs(now / 1000 - t) > 300) return false;
  const want = Buffer.from(createHmac("sha256", secret).update(`${t}.${raw.toString("utf8")}`).digest("hex"));
  return sigs.some((s) => { const got = Buffer.from(s); return got.length === want.length && timingSafeEqual(got, want); });
}

/** Grant a paid checkout session's pack (once). */
async function fulfil(db: DB, s: any): Promise<string> {
  if (s.payment_status !== "paid") return "not paid yet";
  const userId = Number(s.metadata?.user_id ?? s.client_reference_id);
  const pack = packById(String(s.metadata?.pack ?? ""));
  if (!userId || !pack) return "missing user or pack";
  if (!(await db.one("SELECT 1 FROM users WHERE id = $1", [userId]))) return `no user ${userId}`;
  if (Number(s.amount_total) !== pack.cents) return `amount ${s.amount_total} doesn't match ${pack.label} (${pack.cents})`;
  return db.tx(async (t) => {
    await t.run("INSERT INTO purchases (session_id, payment_intent, user_id, credits, cents, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (session_id) DO NOTHING",
      [String(s.id), String(s.payment_intent ?? ""), userId, pack.credits, pack.cents, Date.now()]);
    return (await grant(t, userId, pack.credits, "purchase", String(s.id), `${pack.label} pack`)) ? `granted ${pack.credits}` : "already granted";
  });
}

/** Take back credits for a refunded or disputed charge, found through its payment intent. */
async function claw(db: DB, charge: any, why: string): Promise<string> {
  const p = await db.one<{ user_id: number; credits: number; cents: number }>("SELECT user_id, credits, cents FROM purchases WHERE payment_intent = $1", [String(charge.payment_intent ?? "")]);
  if (!p) return "no matching purchase";
  // Partial refunds take back the same share of credits.
  const share = why === "refund" ? Math.min(1, Number(charge.amount_refunded ?? p.cents) / p.cents) : 1;
  const credits = Math.ceil(p.credits * share);
  return (await reverse(db, p.user_id, credits, `${why}-${charge.id}`, `${why} of a ${p.cents / 100} USD purchase`)) ? `took back ${credits}` : "already taken back";
}

/** Handle a webhook. Returns what happened, for the response and the log. Unknown data is acknowledged (200). */
export async function handleWebhook(db: DB, raw: Buffer, signature: string): Promise<{ status: number; message: string }> {
  if (!config.studio.stripeWebhookSecret) return { status: 400, message: "webhook secret not configured" };
  if (!verifySignature(raw, signature, config.studio.stripeWebhookSecret)) return { status: 400, message: "bad signature" };
  let event: any;
  try { event = JSON.parse(raw.toString("utf8")); } catch { return { status: 400, message: "bad json" }; }
  const o = event.data?.object ?? {};
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return { status: 200, message: await fulfil(db, o) };
    case "charge.refunded":
      return { status: 200, message: await claw(db, o, "refund") };
    case "charge.dispute.created":
      return { status: 200, message: await claw(db, { ...o, id: o.charge ?? o.id, payment_intent: o.payment_intent }, "dispute") };
    default:
      return { status: 200, message: `ignored ${event.type}` };
  }
}
