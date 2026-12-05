// The Blockwright studio: a website where builders prompt, refine designs in a conversation, and download schematics.
//   npm run studio            (http://localhost:8780)
// Pages are static files in web/studio; everything else is a small JSON API on the same handler. Locally it runs
// as a Node server (main); on Vercel the same handler is one function (src/studio/vercel.ts) for every route.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { config } from "../config.js";
import { priceTable } from "../pricing.js";
import { fromRoot } from "../root.js";
import { openDB, type DB } from "./db.js";
import { AuthError, emailKey, endSession, linkCode, login, newSession, purgeSessions, sessionCookie, sessionUser, signup, cookie, COOKIE, type User } from "./auth.js";
import { balance, history } from "./credits.js";
import { checkStoreConfig, checkout, devMode, handleWebhook, packById, StoreClosed, storeOpen } from "./payments.js";
import { StudioError, continueProject, listProjects, projectView, sendToPlot, setDataVersion, startProject, versionData, versionFile } from "./designs.js";
import { DEFAULT_DATA_VERSION } from "../schematic.js";
import { runOps } from "../blueprint.js";
import { EXAMPLE } from "../example.js";
import { fitToTerrain } from "../terrain.js";
import { viewerGeometry } from "../preview.js";
import { exampleData, exampleFile, exampleList } from "./examples.js";

/** The landing page's live model: the hand-made cottage, built once. */
const DEMO = (() => {
  const ops = runOps(EXAMPLE.ops);
  return JSON.stringify(viewerGeometry(ops, { supports: fitToTerrain(ops.grid, () => 0).supports, r: 11 }));
})();

const WEB = fromRoot("web");
const STATIC: Record<string, [file: string, type: string]> = {
  "/": ["studio/index.html", "text/html; charset=utf-8"],
  "/app": ["studio/app.html", "text/html; charset=utf-8"],
  "/studio.css": ["studio/studio.css", "text/css; charset=utf-8"],
  "/app.js": ["studio/app.js", "text/javascript; charset=utf-8"],
  "/landing.js": ["studio/landing.js", "text/javascript; charset=utf-8"],
  "/examples": ["studio/examples.html", "text/html; charset=utf-8"],
  "/examples.js": ["studio/examples.js", "text/javascript; charset=utf-8"],
  "/viewer.js": ["viewer.js", "text/javascript; charset=utf-8"],
};

const HTTPS = config.studio.url.startsWith("https:");
const HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "same-origin", "X-Frame-Options": "DENY", "Cache-Control": "no-store",
  ...(HTTPS ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
};

/**
 * Content Security Policy for a page: scripts only from this site, three.js's CDN, and the page's own inline
 * scripts (the import map), allowed by hash.
 */
function csp(html: string) {
  const hashes = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => `'sha256-${createHash("sha256").update(m[1]).digest("base64")}'`);
  return [
    "default-src 'self'",
    ["script-src 'self' https://cdn.jsdelivr.net", ...hashes].join(" "),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self' https://cdn.jsdelivr.net",
    "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
  ].join("; ");
}

function send(res: ServerResponse, status: number, type: string, body: string | Buffer, extra: Record<string, string> = {}) {
  res.writeHead(status, { "Content-Type": type, ...HEADERS, ...extra });
  res.end(body);
}
const json = (res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) => send(res, status, "application/json", JSON.stringify(body), extra);

function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let n = 0;
    req.on("data", (d: Buffer) => { n += d.length; if (n > max) { reject(new StudioError(413, "Request too large.")); req.destroy(); } else chunks.push(d); });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** The client's address: the socket's, or behind a trusted proxy the address it reports (Vercel: x-real-ip). */
function clientIp(req: IncomingMessage) {
  if (config.studio.trustProxy) {
    const real = String(req.headers["x-real-ip"] ?? "").trim();
    if (real) return real;
    const hops = String(req.headers["x-forwarded-for"] ?? "").split(",").map((h) => h.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1];
  }
  return req.socket.remoteAddress ?? "?";
}

/**
 * At most `max` hits per key per `windowMs`, counted in the database so every server instance sees them.
 * Old hits are swept now and then.
 */
async function limit(db: DB, key: string, max: number, windowMs: number, message: string) {
  const now = Date.now();
  if (Math.random() < 0.02) await db.run("DELETE FROM rate_hits WHERE at < $1", [now - 2 * 864e5]);
  await db.run("INSERT INTO rate_hits (key, at) VALUES ($1, $2)", [key, now]);
  const row = await db.one<{ n: number }>("SELECT COUNT(*) AS n FROM rate_hits WHERE key = $1 AND at > $2", [key, now - windowMs]);
  if (Number(row?.n ?? 0) > max) throw new StudioError(429, message);
}

export interface StudioOptions { loginsPerMinute?: number; signupsPerDay?: number }
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

/** The whole site as one request handler. `database` is the DB, or a function that opens it on first use. */
export function studioHandler(database: DB | (() => Promise<DB>), opts: StudioOptions = {}): Handler {
  const getDb = typeof database === "function" ? database : async () => database;
  // Passwords can't be guessed at speed: per IP and per account. Starter credits can't be farmed from one IP.
  const loginsPerMinute = opts.loginsPerMinute ?? 10;
  const signupsPerDay = opts.signupsPerDay ?? config.studio.signupsPerIpPerDay;
  const slow = "Too many attempts. Wait a minute and try again.";
  const secure = HTTPS;
  const pages = new Map<string, { body: Buffer; csp?: string }>();
  const me = async (db: DB, u: User) => ({
    email: u.email, credits: await balance(db, u.id), mcName: u.mc_name,
    prices: priceTable(), models: config.studio.models.map(({ id, label }) => ({ id, label })), defaultModel: config.studio.defaultModel, packs: config.studio.packs, devStore: devMode(), storeOpen: storeOpen(),
  });

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    const path = url.pathname;

    // Static pages (no database needed).
    if (req.method === "GET" && STATIC[path]) {
      const [file, type] = STATIC[path];
      let page = pages.get(path);
      if (!page) {
        const body = readFileSync(join(WEB, file));
        page = { body, csp: type.startsWith("text/html") ? csp(body.toString("utf8")) : undefined };
        if (process.env.NODE_ENV === "production" || process.env.VERCEL) pages.set(path, page); // re-read while developing
      }
      return send(res, 200, type, page.body, page.csp ? { "Content-Security-Policy": page.csp } : {});
    }

    // Build renders for the landing page: plain names only, so nothing outside web/studio/img can be read.
    const img = req.method === "GET" && path.match(/^\/img\/([a-z0-9-]{1,64})\.png$/);
    if (img) {
      const file = join(WEB, "studio", "img", `${img[1]}.png`);
      if (!existsSync(file)) return send(res, 404, "text/plain", "not found");
      return send(res, 200, "image/png", readFileSync(file), { "Cache-Control": "public, max-age=3600" });
    }

    // Example builds: public, no account. Plain slugs only.
    const exFile = req.method === "GET" && path.match(/^\/examples\/([a-z0-9-]{1,40})\.(schem|nbt)$/);
    if (exFile) {
      const f = exampleFile(exFile[1], exFile[2] as "schem" | "nbt");
      if (!f) return send(res, 404, "text/plain", "not found");
      return send(res, 200, "application/octet-stream", f.body, { "Content-Disposition": `attachment; filename="${f.filename}"`, "Cache-Control": "public, max-age=3600" });
    }
    if (path === "/api/examples" && req.method === "GET") return json(res, 200, exampleList());
    const exData = req.method === "GET" && path.match(/^\/api\/examples\/([a-z0-9-]{1,40})$/);
    if (exData) {
      const d = exampleData(exData[1]);
      return d ? send(res, 200, "application/json", d) : json(res, 404, { error: "That example doesn't exist." });
    }
    if (!path.startsWith("/api/")) return send(res, 404, "text/plain", "Not found");
    if (path === "/api/demo" && req.method === "GET") return send(res, 200, "application/json", DEMO);

    const db = await getDb();

    // Stripe calls this with a signed raw body: no session, no JSON check.
    if (path === "/api/stripe/webhook" && req.method === "POST") {
      const r = await handleWebhook(db, await readBody(req, 1_000_000), String(req.headers["stripe-signature"] ?? ""));
      console.log("stripe webhook:", r.message);
      return json(res, r.status, { message: r.message });
    }

    // Writes must be JSON from this site: a form on another site can't send that (CSRF).
    let body: any = {};
    if (req.method === "POST") {
      if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) throw new StudioError(415, "Send JSON.");
      const origin = req.headers.origin;
      if (origin) {
        let host = "";
        try { host = new URL(origin).host; } catch {}
        if (host !== new URL(config.studio.url).host && host !== req.headers.host) throw new StudioError(403, "Wrong origin.");
      }
      const raw = await readBody(req, 20_000);
      try { body = raw.length ? JSON.parse(raw.toString("utf8")) : {}; } catch { throw new StudioError(400, "Bad JSON."); }
      if (!body || typeof body !== "object" || Array.isArray(body)) body = {};
    }

    if (path === "/api/signup" && req.method === "POST") {
      const ip = clientIp(req);
      await limit(db, `login-ip:${ip}`, loginsPerMinute, 60_000, slow);
      await limit(db, `signup-ip:${ip}`, signupsPerDay, 864e5, "Too many new accounts from your network today. Log in instead, or try tomorrow.");
      const u = await signup(db, body.email, body.password, config.studio.starterCredits);
      return json(res, 200, await me(db, u), { "Set-Cookie": sessionCookie(await newSession(db, u.id), secure) });
    }
    if (path === "/api/login" && req.method === "POST") {
      await limit(db, `login-ip:${clientIp(req)}`, loginsPerMinute, 60_000, slow);
      if (typeof body.email === "string" && body.email.includes("@")) await limit(db, `login-email:${emailKey(body.email)}`, loginsPerMinute, 15 * 60_000, "Too many attempts for this account. Wait 15 minutes and try again.");
      const u = await login(db, body.email, body.password);
      return json(res, 200, await me(db, u), { "Set-Cookie": sessionCookie(await newSession(db, u.id), secure) });
    }
    if (path === "/api/logout" && req.method === "POST") {
      const t = cookie(req, COOKIE);
      if (t) await endSession(db, t);
      return json(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", secure, 0) });
    }

    const user = await sessionUser(db, req);
    if (!user) throw new StudioError(401, "Log in first.");

    if (path === "/api/me" && req.method === "GET") return json(res, 200, await me(db, user));
    if (path === "/api/credits" && req.method === "GET") return json(res, 200, { credits: await balance(db, user.id), history: await history(db, user.id) });
    if (path === "/api/link" && req.method === "POST") return json(res, 200, { code: await linkCode(db, user.id) });
    if (path === "/api/checkout" && req.method === "POST") {
      const pack = packById(String(body.pack ?? ""));
      if (!pack) throw new StudioError(400, "Pick a pack.");
      return json(res, 200, await checkout(db, user, pack));
    }
    if (path === "/api/projects" && req.method === "GET") return json(res, 200, await listProjects(db, user));
    if (path === "/api/projects" && req.method === "POST") return json(res, 200, await startProject(db, user, body.prompt, body.tier, body.model));

    let m = path.match(/^\/api\/projects\/(\d+)$/);
    if (m && req.method === "GET") return json(res, 200, await projectView(db, user, +m[1]));
    m = path.match(/^\/api\/projects\/(\d+)\/messages$/);
    if (m && req.method === "POST") return json(res, 200, await continueProject(db, user, +m[1], body.text, body.tier, body.model));
    m = path.match(/^\/api\/versions\/(\d+)$/);
    if (m && req.method === "GET") return json(res, 200, await versionData(db, user, +m[1]));
    m = path.match(/^\/api\/versions\/(\d+)\/send$/);
    if (m && req.method === "POST") return json(res, 200, await sendToPlot(db, user, +m[1]));
    m = path.match(/^\/api\/versions\/(\d+)\/download\.(schem|nbt)$/);
    if (m && req.method === "GET") {
      const f = await versionFile(db, user, +m[1], m[2] as "schem" | "nbt");
      return send(res, 200, "application/octet-stream", f.body, { "Content-Disposition": `attachment; filename="${f.filename}"` });
    }
    throw new StudioError(404, "Not found.");
  }

  return async (req, res) => {
    try {
      await route(req, res);
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof StudioError) return json(res, e.status, { error: e.message });
      if (e instanceof AuthError) return json(res, 400, { error: e.message });
      if (e instanceof StoreClosed) return json(res, 503, { error: "The store isn't open yet. Check back soon." });
      console.error("studio error:", e);
      json(res, 500, { error: "Something broke on our side. Try again." });
    }
  };
}

/** A Node server around the handler (local runs and tests). */
export function createStudio(db: DB, opts: StudioOptions = {}) {
  const handler = studioHandler(db, opts);
  const server = createServer((req, res) => { void handler(req, res); });
  // Slow or idle clients can't hold connections open forever.
  server.headersTimeout = 20_000;
  server.requestTimeout = 300_000; // designs can take a couple of minutes
  server.maxConnections = 500;
  return server;
}

// ---- Serverless entry (Vercel) --------------------------------------------------------------------------------
// One database connection pool and one handler per instance, set up on the first request.

let ready: Promise<DB> | null = null;
function sharedDb(): Promise<DB> {
  ready ??= (async () => {
    checkStoreConfig();
    // Schematics are stamped as Minecraft 1.21.11: WorldEdit and vanilla upgrade older schematics forward but refuse
    // newer ones, so this works for builders on 1.21.9 up to 26.x. Every block id we use exists since 1.21.9.
    setDataVersion(DEFAULT_DATA_VERSION);
    const db = await openDB(config.studio.db);
    await purgeSessions(db);
    return db;
  })().catch((e) => { ready = null; throw e; });
  return ready;
}

let shared: Handler | null = null;
/** The handler with its database opened on first use (from config.studio.db: DATABASE_URL on Vercel). */
export function handle(req: IncomingMessage, res: ServerResponse) {
  shared ??= studioHandler(sharedDb);
  return shared(req, res);
}

async function main() {
  const db = await sharedDb();
  setInterval(() => purgeSessions(db).catch((e) => console.error("purge failed:", e)), 3600_000).unref();
  createStudio(db).listen(config.studio.port, config.studio.host, () => {
    console.log(`Blockwright studio on ${config.studio.url} (database: ${db.kind === "postgres" ? "Postgres" : `PGlite at ${config.studio.db}`})${devMode() ? " (store in dev mode: no Stripe key, packs are free)" : storeOpen() ? "" : " (store closed: set the Stripe keys)"}`);
  });
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
