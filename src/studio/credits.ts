// Credits: an append-only ledger. Charges happen before a design and are refunded if it fails.
import type { DB } from "./db.js";

export class NotEnoughCredits extends Error {
  constructor(readonly balance: number, readonly needed: number) { super(`Needs ${needed} credits, has ${balance}`); }
}

export async function balance(db: DB, userId: number): Promise<number> {
  const row = await db.one<{ b: number }>("SELECT COALESCE(SUM(delta), 0) AS b FROM ledger WHERE user_id = $1", [userId]);
  return Number(row?.b ?? 0);
}

/** Add credits. With a `ref` that was already used for this kind (a replayed payment), nothing happens. */
export async function grant(db: DB, userId: number, amount: number, kind: "grant" | "purchase" | "refund", ref: string, note = ""): Promise<boolean> {
  return (await db.run("INSERT INTO ledger (user_id, delta, kind, ref, note, created_at) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (kind, ref) DO NOTHING",
    [userId, amount, kind, ref, note, Date.now()])) > 0;
}

/** Take back a purchase that was refunded or disputed (once per Stripe charge). The balance may go negative. */
export async function reverse(db: DB, userId: number, amount: number, ref: string, note: string): Promise<boolean> {
  return (await db.run("INSERT INTO ledger (user_id, delta, kind, ref, note, created_at) VALUES ($1, $2, 'reversal', $3, $4, $5) ON CONFLICT (kind, ref) DO NOTHING",
    [userId, -amount, ref, note, Date.now()])) > 0;
}

/** How many charges were refunded for this user since `since` (failed designs). */
export async function refundsSince(db: DB, userId: number, since: number) {
  return Number((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM ledger WHERE user_id = $1 AND kind = 'refund' AND created_at > $2", [userId, since]))?.n ?? 0);
}

/** Charges across all users since `since` (the daily design cap). */
export async function chargesSince(db: DB, since: number) {
  return Number((await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'charge' AND created_at > $1", [since]))?.n ?? 0);
}

/** Take credits, or throw NotEnoughCredits. Returns the charge's ref for a later refund. */
export async function charge(db: DB, userId: number, amount: number, note: string): Promise<string> {
  return db.tx(async (t) => {
    // Lock the user's row so two charges at once can't both see the same balance.
    await t.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const b = await balance(t, userId);
    if (b < amount) throw new NotEnoughCredits(b, amount);
    const ref = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    await t.run("INSERT INTO ledger (user_id, delta, kind, ref, note, created_at) VALUES ($1, $2, 'charge', $3, $4, $5)", [userId, -amount, ref, note, Date.now()]);
    return ref;
  });
}

/** Give a charge back (once). */
export async function refund(db: DB, userId: number, chargeRef: string) {
  const row = await db.one<{ delta: number }>("SELECT delta FROM ledger WHERE kind = 'charge' AND ref = $1 AND user_id = $2", [chargeRef, userId]);
  if (row) await grant(db, userId, -row.delta, "refund", chargeRef, "design failed");
}

export async function history(db: DB, userId: number, limit = 50) {
  return db.query("SELECT delta, kind, note, created_at FROM ledger WHERE user_id = $1 ORDER BY id DESC LIMIT $2", [userId, limit]);
}
