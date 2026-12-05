// Accounts and sessions: scrypt password hashes (async, so logins don't stall the server), random session
// tokens in an HttpOnly cookie, and short-lived codes that link a Minecraft name to an account.
import { randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { IncomingMessage } from "node:http";
import { idOf, type DB } from "./db.js";
import { grant } from "./credits.js";

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const SESSION_DAYS = 30;
const LINK_MINUTES = 15;
export const COOKIE = "architect_session";

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${(await scrypt(pw, salt, 64)).toString("base64")}`;
}

export async function checkPassword(pw: string, stored: string) {
  const [, salt, hash] = stored.split("$");
  const want = Buffer.from(hash, "base64");
  const got = await scrypt(pw, Buffer.from(salt, "base64"), want.length);
  return timingSafeEqual(want, got);
}

// Checked when an email has no account, so a login takes the same time either way.
let dummy: Promise<string> | null = null;

export interface User { id: number; email: string; mc_name: string | null; link_code: string | null }

export class AuthError extends Error {}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,24}$/;

/** One account per mailbox: lowercase, no +tags, and Gmail ignores dots. */
export function emailKey(email: string) {
  const [local, domain] = email.trim().toLowerCase().split("@");
  let l = local.split("+")[0];
  if (domain === "gmail.com" || domain === "googlemail.com") l = l.replace(/\./g, "");
  return `${l}@${domain === "googlemail.com" ? "gmail.com" : domain}`;
}

const checkInput = (email: unknown, pw: unknown) => {
  const e = String(email ?? "").trim();
  const p = String(pw ?? "");
  if (!EMAIL.test(e)) throw new AuthError("That doesn't look like an email address.");
  if (p.length < 8) throw new AuthError("Use a password of at least 8 characters.");
  if (p.length > 128) throw new AuthError("Use a password of at most 128 characters.");
  return { e, p };
};

export async function signup(db: DB, email: unknown, pw: unknown, starterCredits: number): Promise<User> {
  const { e, p } = checkInput(email, pw);
  const key = emailKey(e);
  if (await db.one("SELECT 1 FROM users WHERE email_key = $1", [key])) throw new AuthError("There's already an account with that email. Log in instead.");
  const pass = await hashPassword(p);
  const id = await db.tx(async (t) => {
    // Two sign-ups with the same mailbox at once: the unique key lets only one through.
    const row = await t.one<{ id: number }>("INSERT INTO users (email, email_key, pass, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT (email_key) DO NOTHING RETURNING id", [e, key, pass, Date.now()]);
    if (!row) throw new AuthError("There's already an account with that email. Log in instead.");
    const id = idOf(row);
    await grant(t, id, starterCredits, "grant", `starter-${id}`, "welcome credits");
    return id;
  });
  return (await userById(db, id))!;
}

export async function login(db: DB, email: unknown, pw: unknown): Promise<User> {
  const e = String(email ?? "").trim(), p = String(pw ?? "").slice(0, 128);
  const row = EMAIL.test(e) ? await db.one<{ id: number; pass: string }>("SELECT id, pass FROM users WHERE email_key = $1", [emailKey(e)]) : undefined;
  dummy ??= hashPassword("not a real password");
  const ok = await checkPassword(p, row ? row.pass : await dummy);
  if (!row || !ok) throw new AuthError("Wrong email or password.");
  return (await userById(db, row.id))!;
}

export async function userById(db: DB, id: number): Promise<User | null> {
  return (await db.one<User>("SELECT id, email, mc_name, link_code FROM users WHERE id = $1", [id])) ?? null;
}

export async function newSession(db: DB, userId: number) {
  const token = randomBytes(32).toString("base64url");
  await db.run("INSERT INTO sessions (token, user_id, expires_at) VALUES ($1, $2, $3)", [token, userId, Date.now() + SESSION_DAYS * 864e5]);
  return token;
}

export async function endSession(db: DB, token: string) {
  await db.run("DELETE FROM sessions WHERE token = $1", [token]);
}

export async function purgeSessions(db: DB) {
  await db.run("DELETE FROM sessions WHERE expires_at < $1", [Date.now()]);
}

export async function sessionUser(db: DB, req: IncomingMessage): Promise<User | null> {
  const token = cookie(req, COOKIE);
  if (!token) return null;
  const row = await db.one<{ user_id: number; expires_at: number }>("SELECT user_id, expires_at FROM sessions WHERE token = $1", [token]);
  if (!row || row.expires_at < Date.now()) return null;
  return userById(db, row.user_id);
}

export function cookie(req: IncomingMessage, name: string) {
  for (const part of String(req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k !== name) continue;
    try { return decodeURIComponent(v.join("=")); } catch { return null; } // a mangled cookie is just no session
  }
  return null;
}

export function sessionCookie(token: string, secure: boolean, maxAgeDays = SESSION_DAYS) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeDays * 86400}${secure ? "; Secure" : ""}`;
}

/** A code the player types in game (!link CODE) to tie their Minecraft name to this account. 15 minutes, once. */
export async function linkCode(db: DB, userId: number) {
  const code = randomBytes(8).toString("hex").toUpperCase();
  await db.run("UPDATE users SET link_code = $1, link_expires = $2 WHERE id = $3", [code, Date.now() + LINK_MINUTES * 60_000, userId]);
  return code;
}

export async function linkMinecraft(db: DB, code: string, mcName: string): Promise<User | null> {
  const id = await db.tx(async (t) => {
    // Locked, so the same code can't be spent twice at once.
    const row = await t.one<{ id: number; link_expires: number | null }>("SELECT id, link_expires FROM users WHERE link_code = $1 FOR UPDATE", [String(code).trim().toUpperCase()]);
    if (!row || !row.link_expires || row.link_expires < Date.now()) return null;
    await t.run("UPDATE users SET mc_name = NULL WHERE lower(mc_name) = lower($1)", [mcName]);
    await t.run("UPDATE users SET mc_name = $1, link_code = NULL, link_expires = NULL WHERE id = $2", [mcName, row.id]);
    return row.id;
  });
  return id === null ? null : userById(db, id);
}

export async function userByMinecraft(db: DB, mcName: string): Promise<User | null> {
  const row = await db.one<{ id: number }>("SELECT id FROM users WHERE lower(mc_name) = lower($1)", [mcName]);
  return row ? userById(db, row.id) : null;
}
