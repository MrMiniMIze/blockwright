// The studio's design service: a project is a prompt plus a conversation; every message makes a new version.
// Credits are charged per tier before the model runs and refunded if the design fails.
import { parseRequest } from "../chat.js";
import { limitsFor, runOps, type Blueprint, type OpsResult } from "../blueprint.js";
import { designBuild, reviseBuild, type Tier, TIERS } from "../pipeline.js";
import { friendlyError } from "../designer.js";
import { fitToTerrain } from "../terrain.js";
import { extentOf } from "../site.js";
import { viewerGeometry } from "../preview.js";
import { toSchem, toStructure, DEFAULT_DATA_VERSION } from "../schematic.js";
import { config } from "../config.js";
import { basePrice, isStudioModel, sizeMultiplier } from "../pricing.js";
import { charge, chargesSince, NotEnoughCredits, refund, refundsSince } from "./credits.js";
import { idOf, type DB } from "./db.js";
import type { User } from "./auth.js";

export class StudioError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

// A design lock older than this belongs to an instance that died mid-design (a design takes a few minutes at most).
const STALE_MS = 15 * 60_000;
export let dataVersion = DEFAULT_DATA_VERSION; // set from the server's level.dat when known
export const setDataVersion = (v: number) => { dataVersion = v; };

interface ProjectRow { id: number; user_id: number; title: string; prompt: string; r: number; h: number; created_at: number; updated_at: number }
interface VersionRow { id: number; project_id: number; n: number; tier: string; note: string | null; name: string | null; brief: string | null; blueprint: string; blocks: number; cost_usd: number; model: string | null; created_at: number }

const tierOf = (t: unknown): Tier => (TIERS.includes(t as Tier) ? (t as Tier) : "fast");

async function project(db: DB, user: User, id: number): Promise<ProjectRow> {
  const p = await db.one<ProjectRow>("SELECT * FROM projects WHERE id = $1 AND user_id = $2", [id, user.id]);
  if (!p) throw new StudioError(404, "That project doesn't exist.");
  return p;
}

async function latest(db: DB, projectId: number): Promise<VersionRow> {
  return (await db.one<VersionRow>("SELECT * FROM versions WHERE project_id = $1 ORDER BY n DESC LIMIT 1", [projectId]))!;
}

/** Credits for a design: the model and tier's price (src/pricing.ts), times the size multiplier. */
export function priceFor(model: string, tier: Tier, r: number) {
  return basePrice(model, tier) * sizeMultiplier(r);
}

/** The model a request asks for. Absent means the default; anything we don't offer is refused, never swapped. */
export function modelOf(m: unknown): string {
  if (m === undefined || m === null || m === "") return config.studio.defaultModel;
  if (typeof m === "string" && isStudioModel(m)) return m;
  throw new StudioError(400, "That model isn't available. Reload the page and pick another.");
}

const DAY = 864e5;

/**
 * Take the user's design slot: one design per user at a time and a few at once overall, across every server
 * instance (the locks live in the database). "mine": this user already has one running; "full": too many at once.
 */
async function lock(db: DB, userId: number): Promise<"ok" | "mine" | "full"> {
  return db.tx(async (t) => {
    await t.query("SELECT pg_advisory_xact_lock(7340212)"); // one lock decision at a time
    const stale = Date.now() - STALE_MS;
    const running = await t.query<{ user_id: number }>("SELECT user_id FROM design_locks WHERE started_at > $1", [stale]);
    if (running.some((r) => Number(r.user_id) === userId)) return "mine";
    if (running.length >= config.studio.maxConcurrent) return "full";
    await t.run("INSERT INTO design_locks (user_id, started_at) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET started_at = EXCLUDED.started_at", [userId, Date.now()]);
    return "ok";
  });
}

const unlock = (db: DB, userId: number) => db.run("DELETE FROM design_locks WHERE user_id = $1", [userId]);

/** Charge, run `fn`, refund if it throws. One design per user at a time, a few at once overall, daily caps. */
async function metered<T>(db: DB, user: User, model: string, tier: Tier, r: number, note: string, fn: () => Promise<T>): Promise<T> {
  if (await chargesSince(db, Date.now() - DAY) >= config.studio.maxDesignsPerDay) throw new StudioError(503, "We've hit today's design limit. Try again tomorrow.");
  if (await refundsSince(db, user.id, Date.now() - DAY) >= config.studio.maxFailuresPerDay) throw new StudioError(429, "Several of your designs failed today, so designing is paused for your account until tomorrow.");
  const slot = await lock(db, user.id);
  if (slot === "mine") throw new StudioError(409, "You already have a design in progress. Wait for it to finish.");
  if (slot === "full") throw new StudioError(503, "Lots of builders are designing right now. Try again in a minute.");
  try {
    const price = priceFor(model, tier, r);
    let ref: string;
    try { ref = await charge(db, user.id, price, note); } catch (e) {
      if (e instanceof NotEnoughCredits) throw new StudioError(402, `This needs ${price} credit${price === 1 ? "" : "s"}. Buy more in the store.`);
      throw e;
    }
    try {
      return await fn();
    } catch (e) {
      await refund(db, user.id, ref);
      throw e instanceof StudioError ? e : new StudioError(502, `${friendlyError(e)} Your credits were refunded.`);
    }
  } finally {
    await unlock(db, user.id);
  }
}

async function saveVersion(db: DB, projectId: number, n: number, tier: Tier, model: string, note: string | null, bp: Blueprint, ops: OpsResult, cost: number) {
  return idOf(await db.one("INSERT INTO versions (project_id, n, tier, model, note, name, brief, blueprint, blocks, cost_usd, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id",
    [projectId, n, tier, model, note, String(bp.name ?? "").slice(0, 80), String(bp.brief ?? "").slice(0, 400), JSON.stringify(bp), ops.blocks.length, cost, Date.now()]));
}

async function say(db: DB, projectId: number, role: "user" | "architect", text: string, versionId: number | null = null) {
  await db.run("INSERT INTO messages (project_id, role, text, version_id, created_at) VALUES ($1, $2, $3, $4, $5)", [projectId, role, text, versionId, Date.now()]);
}

/** A new project from a prompt: the first version. */
export async function startProject(db: DB, user: User, prompt: string, tier0: unknown, model0?: unknown) {
  prompt = String(prompt ?? "").trim().slice(0, 500);
  if (!prompt) throw new StudioError(400, "Describe what to build.");
  const req = parseRequest(prompt);
  if (req.r > config.studio.maxStudioR) throw new StudioError(400, `The studio designs up to ${2 * config.studio.maxStudioR + 1} by ${2 * config.studio.maxStudioR + 1}. Ask for a smaller area.`);
  const tier = tierOf(tier0 ?? req.tier);
  const model = modelOf(model0);
  const lim = limitsFor(req.r, req.h);
  return metered(db, user, model, tier, req.r, `${tier} design (${model}): ${req.want.slice(0, 60)}`, async () => {
    const res = await designBuild(req.want, { tier, model, limits: lim });
    const cost = res.steps.reduce((s, x) => s + x.cost, 0);
    const now = Date.now();
    const title = String(res.blueprint.name ?? req.want).slice(0, 80);
    return db.tx(async (t) => {
      const pid = idOf(await t.one("INSERT INTO projects (user_id, title, prompt, r, h, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
        [user.id, title, req.want, req.r, req.h, now, now]));
      await say(t, pid, "user", prompt);
      const vid = await saveVersion(t, pid, 1, tier, model, null, res.blueprint, res.ops, cost);
      await say(t, pid, "architect", [res.blueprint.brief, ...(((res.blueprint as any).details ?? []) as string[]).slice(0, 4).map((d) => `• ${d}`)].filter(Boolean).join("\n"), vid);
      return { projectId: pid, versionId: vid };
    });
  });
}

/** Continue the conversation: the note revises the latest version into a new one. */
export async function continueProject(db: DB, user: User, projectId: number, note: string, tier0: unknown, model0?: unknown) {
  const p = await project(db, user, projectId);
  note = String(note ?? "").trim().slice(0, 500);
  if (!note) throw new StudioError(400, "Say what to change.");
  const tier = tierOf(tier0);
  const model = modelOf(model0);
  const prev = await latest(db, p.id);
  // Earlier requests give the reviser the direction of the conversation, not just the last line.
  const earlier = (await db.query<{ text: string }>("SELECT text FROM messages WHERE project_id = $1 AND role = 'user' ORDER BY id DESC LIMIT 3", [p.id])).reverse().map((m) => m.text);
  const fullNote = earlier.length ? `${note} (Earlier in this conversation they asked, oldest first: ${earlier.join(" / ")})` : note;
  return metered(db, user, model, tier, p.r, `${tier} revision (${model}): ${note.slice(0, 60)}`, async () => {
    const res = await reviseBuild(p.prompt, JSON.parse(prev.blueprint), fullNote, { tier, model, limits: limitsFor(p.r, p.h) });
    const cost = res.steps.reduce((s, x) => s + x.cost, 0);
    return db.tx(async (t) => {
      await say(t, p.id, "user", note);
      const vid = await saveVersion(t, p.id, prev.n + 1, tier, model, note, res.blueprint, res.ops, cost);
      await say(t, p.id, "architect", String(res.blueprint.critique ?? res.blueprint.brief ?? "Updated."), vid);
      await t.run("UPDATE projects SET updated_at = $1, title = $2 WHERE id = $3", [Date.now(), String(res.blueprint.name ?? p.title).slice(0, 80), p.id]);
      return { projectId: p.id, versionId: vid };
    });
  });
}

export async function listProjects(db: DB, user: User) {
  return db.query(`SELECT p.id, p.title, p.prompt, p.updated_at,
      (SELECT COUNT(*) FROM versions v WHERE v.project_id = p.id) AS versions
    FROM projects p WHERE p.user_id = $1 ORDER BY p.updated_at DESC LIMIT 100`, [user.id]);
}

export async function projectView(db: DB, user: User, id: number) {
  const p = await project(db, user, id);
  return {
    project: { id: p.id, title: p.title, prompt: p.prompt, width: 2 * p.r + 1, height: p.h },
    messages: await db.query(`SELECT role, text, version_id AS "versionId", created_at AS at FROM messages WHERE project_id = $1 ORDER BY id`, [p.id]),
    versions: await db.query("SELECT id, n, tier, model, note, name, blocks, created_at AS at FROM versions WHERE project_id = $1 ORDER BY n", [p.id]),
  };
}

// Building a version into blocks is the expensive part of viewing and downloading, so keep the last few.
const built = new Map<number, { v: VersionRow & { r: number; h: number; user_id: number }; ops: OpsResult; supports: ReturnType<typeof fitToTerrain>["supports"] }>();

/** A version the user owns, built into blocks (with carved interiors) ready to view or export. */
async function build(db: DB, user: User, versionId: number) {
  const hit = built.get(versionId);
  if (hit) {
    if (hit.v.user_id !== user.id) throw new StudioError(404, "That version doesn't exist.");
    built.delete(versionId); built.set(versionId, hit); // most recently used last
    return hit;
  }
  const v = await db.one<VersionRow & { r: number; h: number; user_id: number }>("SELECT v.*, p.r, p.h, p.user_id FROM versions v JOIN projects p ON p.id = v.project_id WHERE v.id = $1", [versionId]);
  if (!v || v.user_id !== user.id) throw new StudioError(404, "That version doesn't exist.");
  const ops = runOps(JSON.parse(v.blueprint).ops, limitsFor(v.r, v.h));
  const { supports } = fitToTerrain(ops.grid, () => 0);
  const entry = { v, ops, supports };
  built.set(versionId, entry);
  if (built.size > 24) built.delete(built.keys().next().value!);
  return entry;
}

export async function versionData(db: DB, user: User, versionId: number) {
  const { v, ops, supports } = await build(db, user, versionId);
  const ext = extentOf(ops.grid);
  const bp = JSON.parse(v.blueprint);
  return {
    id: v.id, n: v.n, tier: v.tier, name: v.name, brief: v.brief, details: bp.details ?? [],
    stats: { width: ext.x1 - ext.x0 + 1, depth: ext.z1 - ext.z0 + 1, height: ext.top, blocks: ops.blocks.length },
    ...viewerGeometry(ops, { supports, r: v.r }),
  };
}

export async function versionFile(db: DB, user: User, versionId: number, kind: "schem" | "nbt") {
  const { v, ops } = await build(db, user, versionId);
  const name = String(v.name || "blockwright-build").replace(/[^A-Za-z0-9 _-]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "blockwright-build";
  const body = kind === "schem" ? toSchem(ops.grid, { name: v.name ?? "Blockwright build", author: "Blockwright", dataVersion }) : toStructure(ops.grid, { dataVersion });
  return { filename: `${name}-v${v.n}.${kind}`, body };
}

/** Queue a version to be built on the player's plot on the trial server (picked up by the bot). */
export async function sendToPlot(db: DB, user: User, versionId: number) {
  if (!user.mc_name) throw new StudioError(400, "Link your Minecraft account first, then this builds on your plot.");
  await build(db, user, versionId); // ownership check
  const open = await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM build_queue WHERE user_id = $1 AND status = 'queued'", [user.id]);
  if (Number(open?.n ?? 0) >= 3) throw new StudioError(429, "You already have 3 builds waiting for your plot.");
  await db.run("INSERT INTO build_queue (user_id, version_id, status, created_at) VALUES ($1, $2, 'queued', $3)", [user.id, versionId, Date.now()]);
  return { message: `Queued for ${user.mc_name}'s plot. It goes up the next time you're on the server.` };
}
