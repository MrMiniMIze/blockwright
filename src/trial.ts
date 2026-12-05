// Paying for builds on the trial server: a player with a linked account spends its credits; anyone else gets
// a few free builds per Minecraft name. Payments are taken before designing and given back if nothing is built.
import { config } from "./config.js";
import { basePrice } from "./pricing.js";
import { userByMinecraft } from "./studio/auth.js";
import { balance, charge, refund, NotEnoughCredits } from "./studio/credits.js";
import type { DB } from "./studio/db.js";
import type { Tier } from "./pipeline.js";

export type Payment = ({ kind: "credits"; userId: number; ref: string } | { kind: "trial"; name: string }) & { refunded?: boolean };

export async function trialUsed(db: DB, name: string) {
  return Number((await db.one<{ used: number }>("SELECT used FROM trial_uses WHERE mc_key = lower($1)", [name]))?.used ?? 0);
}

/** Take payment for a build, or return the message explaining why not. */
export async function pay(db: DB, name: string, tier: Tier): Promise<Payment | { error: string }> {
  const price = basePrice(config.studio.defaultModel, tier); // in game: the default model, no size multiplier
  const user = await userByMinecraft(db, name);
  if (user) {
    try {
      return { kind: "credits", userId: user.id, ref: await charge(db, user.id, price, `in-game ${tier} build`) };
    } catch (e) {
      if (!(e instanceof NotEnoughCredits)) throw e;
      return { error: `That needs ${price} credit${price === 1 ? "" : "s"} and your account has ${await balance(db, user.id)}. Get more at ${config.studio.url}.` };
    }
  }
  if (tier !== "fast") return { error: `Free trial builds are fast quality. Link an account (${config.studio.url}, then !link CODE) for ${tier} builds.` };
  // Counted and checked in one statement, so two builds at once can't both take the last free one.
  const row = await db.one<{ used: number }>(
    `INSERT INTO trial_uses (mc_key, used) VALUES (lower($1), 1)
     ON CONFLICT (mc_key) DO UPDATE SET used = trial_uses.used + 1 WHERE trial_uses.used < $2
     RETURNING used`, [name, config.trial.freeBuilds]);
  if (!row) {
    return { error: `You've used your ${config.trial.freeBuilds} free builds. Make an account at ${config.studio.url} and type !link CODE here to keep building.` };
  }
  return { kind: "trial", name };
}

/** Give a payment back (the design failed, was cancelled, or wasn't approved). */
export async function refundPayment(db: DB, p: Payment) {
  if (p.refunded) return; // once per payment
  p.refunded = true;
  if (p.kind === "credits") await refund(db, p.userId, p.ref);
  else await db.run("UPDATE trial_uses SET used = GREATEST(0, used - 1) WHERE mc_key = lower($1)", [p.name]);
}

/** What a player has left, for chat: "4 credits" or "2 of 3 free builds left". */
export async function allowance(db: DB, name: string) {
  const user = await userByMinecraft(db, name);
  if (user) return `${await balance(db, user.id)} credits`;
  return `${Math.max(0, config.trial.freeBuilds - await trialUsed(db, name))} of ${config.trial.freeBuilds} free builds left`;
}
