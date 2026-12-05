// The studio API end to end, without spending on a model: a bad OpenAI key makes designs fail fast, which also
// exercises the refund path. Stored designs are inserted directly to test viewing and downloads. The database is
// PGlite in memory: real Postgres, no server.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
// Config reads the environment when it's first imported, so set it before importing anything that uses it.
process.env.OPENAI_API_KEY = "sk-test-invalid-key-for-tests-0000000000";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.STRIPE_SECRET_KEY = "";
delete process.env.DATABASE_URL;
const { openDB, idOf } = await import("./db.js");
const { createStudio } = await import("./server.js");
const { charge, balance, grant, NotEnoughCredits } = await import("./credits.js");
const { verifySignature } = await import("./payments.js");
const { EXAMPLE } = await import("../example.js");
const { readSchem } = await import("../schematic.js");

const db = await openDB(":memory:");
const server = createStudio(db, { loginsPerMinute: 1000, signupsPerDay: 1000 });
let base = "";
before(async () => { await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
after(async () => { server.closeAllConnections(); server.close(); await db.close(); });

/** A tiny client that keeps its session cookie. */
function client() {
  let jar = "";
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, {
      method, headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(jar ? { Cookie: jar } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get("set-cookie");
    if (set) jar = set.split(";")[0];
    const type = res.headers.get("content-type") ?? "";
    return { status: res.status, body: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()), headers: res.headers };
  };
  return call;
}

const userId = async (email: string) => idOf(await db.one("SELECT id FROM users WHERE email = $1", [email]));

test("logins are rate limited per IP", async () => {
  const other = await openDB(":memory:");
  const limited = createStudio(other, { loginsPerMinute: 3 });
  await new Promise<void>((r) => limited.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(limited.address() as AddressInfo).port}/api/login`;
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@b.co", password: "nope" }) })).status);
  limited.closeAllConnections(); limited.close();
  await other.close();
  assert.deepEqual(codes, [400, 400, 400, 429, 429]);
});

test("pages are served", async () => {
  for (const p of ["/", "/app", "/studio.css", "/app.js", "/viewer.js"]) assert.equal((await fetch(base + p)).status, 200, p);
});

test("signup gives starter credits; login, me, logout", async () => {
  const c = client();
  const s = await c("POST", "/api/signup", { email: "builder@example.com", password: "correct horse" });
  assert.equal(s.status, 200);
  assert.equal(s.body.credits, 5);
  assert.equal((await c("GET", "/api/me")).body.email, "builder@example.com");
  assert.equal((await c("POST", "/api/signup", { email: "BUILDER@example.com", password: "another one" })).status, 400, "emails are unique, any case");
  assert.equal((await c("POST", "/api/logout", {})).status, 200);
  assert.equal((await c("GET", "/api/me")).status, 401);
  assert.equal((await c("POST", "/api/login", { email: "builder@example.com", password: "wrong pass" })).status, 400);
  assert.equal((await c("POST", "/api/login", { email: "builder@example.com", password: "correct horse" })).status, 200);
  assert.equal((await c("POST", "/api/signup", { email: "x", password: "longenough" })).status, 400);
  assert.equal((await c("POST", "/api/signup", { email: "short@example.com", password: "short" })).status, 400);
});

test("writes must be JSON from this site", async () => {
  const c = client();
  await c("POST", "/api/signup", { email: "csrf@example.com", password: "password123" });
  const form = await fetch(base + "/api/projects", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "prompt=castle" });
  assert.equal(form.status, 415);
  assert.equal((await c("POST", "/api/projects", { prompt: "a castle" }, { Origin: "https://evil.example" })).status, 403);
});

test("a failed design is refunded and frees the design slot; no credits means no design", async () => {
  const c = client();
  await c("POST", "/api/signup", { email: "refund@example.com", password: "password123" });
  const r = await c("POST", "/api/projects", { prompt: "a cozy cottage", tier: "detailed" });
  assert.equal(r.status, 502);
  assert.match(r.body.error, /refunded/);
  assert.equal((await c("GET", "/api/me")).body.credits, 5);
  assert.equal(Number((await db.one("SELECT COUNT(*) AS n FROM design_locks")).n), 0, "the slot is released after a failure");
  const big = await c("POST", "/api/projects", { prompt: "a castle", tier: "masterpiece", model: "gpt-6-sol" });
  assert.equal(big.status, 402, "a sol masterpiece costs 18, the account has 5");
});

test("one design per user at a time, across instances (the lock lives in the database)", async () => {
  const c = client();
  await c("POST", "/api/signup", { email: "busy@example.com", password: "password123" });
  const uid = await userId("busy@example.com");
  await db.run("INSERT INTO design_locks (user_id, started_at) VALUES ($1, $2)", [uid, Date.now()]);
  assert.equal((await c("POST", "/api/projects", { prompt: "a hut" })).status, 409);
  await db.run("UPDATE design_locks SET started_at = $1 WHERE user_id = $2", [Date.now() - 3600_000, uid]);
  assert.equal((await c("POST", "/api/projects", { prompt: "a hut" })).status, 502, "a stale lock (a dead instance) doesn't block forever");
});

test("credits: charges can't overdraw, even at once; grants with a used ref are ignored", async () => {
  const u = idOf(await db.one("INSERT INTO users (email, email_key, pass, created_at) VALUES ('ledger@x.com', 'ledger@x.com', 'x', 0) RETURNING id"));
  assert.ok(await grant(db, u, 3, "purchase", "cs_1"));
  assert.ok(!(await grant(db, u, 3, "purchase", "cs_1")), "same checkout session twice");
  assert.equal(await balance(db, u), 3);
  await charge(db, u, 2, "test");
  await assert.rejects(charge(db, u, 2, "test"), NotEnoughCredits);
  assert.equal(await balance(db, u), 1);
  // Two charges racing for a balance that covers one: exactly one wins.
  await grant(db, u, 1, "purchase", "cs_2");
  const both = await Promise.allSettled([charge(db, u, 2, "race"), charge(db, u, 2, "race")]);
  assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(await balance(db, u), 0);
});

test("projects are private, versions view and download as schematics", async () => {
  const a = client(), b = client();
  await a("POST", "/api/signup", { email: "owner@example.com", password: "password123" });
  await b("POST", "/api/signup", { email: "other@example.com", password: "password123" });
  const owner = await userId("owner@example.com");
  const pid = idOf(await db.one("INSERT INTO projects (user_id, title, prompt, r, h, created_at, updated_at) VALUES ($1, 'Oak cottage', 'a cottage', 15, 45, 0, 0) RETURNING id", [owner]));
  const vid = idOf(await db.one("INSERT INTO versions (project_id, n, tier, name, brief, blueprint, blocks, cost_usd, created_at) VALUES ($1, 1, 'fast', 'Oak cottage', 'b', $2, 700, 0, 0) RETURNING id", [pid, JSON.stringify(EXAMPLE)]));
  await db.run("INSERT INTO messages (project_id, role, text, version_id, created_at) VALUES ($1, 'architect', 'hi', $2, 0)", [pid, vid]);
  assert.equal((await a("GET", "/api/projects")).body.length, 1);
  assert.equal((await a("GET", "/api/projects")).body[0].versions, 1, "counts come back as numbers");
  assert.equal((await b("GET", "/api/projects")).body.length, 0);
  assert.equal((await b("GET", `/api/projects/${pid}`)).status, 404, "someone else's project");
  assert.equal((await a("GET", `/api/projects/${pid}`)).body.messages[0].versionId, vid, "camelCase aliases survive Postgres");
  assert.equal((await b("GET", `/api/versions/${vid}`)).status, 404);
  const v = await a("GET", `/api/versions/${vid}`);
  assert.equal(v.status, 200);
  assert.ok(v.body.blocks.length > 1000 && v.body.palette.length > 10);
  const f = await a("GET", `/api/versions/${vid}/download.schem`);
  assert.equal(f.status, 200);
  assert.match(f.headers.get("content-disposition")!, /Oak-cottage-v1\.schem/);
  assert.equal(readSchem(f.body as Buffer).version, 3);
  assert.equal((await a("GET", `/api/versions/${vid}/download.nbt`)).status, 200);
  assert.equal((await b("GET", `/api/versions/${vid}/download.nbt`)).status, 404);
});

test("store: dev mode grants packs; the Stripe webhook only trusts signed, fresh, unseen events", async () => {
  const c = client();
  const me = (await c("POST", "/api/signup", { email: "buyer@example.com", password: "password123" })).body;
  assert.equal(me.devStore, true);
  assert.equal((await c("POST", "/api/checkout", { pack: "starter" })).body.dev, true);
  assert.equal((await c("GET", "/api/me")).body.credits, 55);

  const uid = await userId("buyer@example.com");
  const event = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_1", payment_status: "paid", amount_total: 1000, payment_intent: "pi_1", metadata: { user_id: String(uid), pack: "builder" } } } });
  const sign = (body: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", "whsec_test").update(`${t}.${body}`).digest("hex")}`;
  const hook = (body: string, sig: string) => fetch(base + "/api/stripe/webhook", { method: "POST", headers: { "Stripe-Signature": sig, "Content-Type": "application/json" }, body });
  assert.equal((await hook(event, "t=1,v1=deadbeef")).status, 400, "bad signature");
  assert.equal((await hook(event, sign(event, Math.floor(Date.now() / 1000) - 3600))).status, 400, "too old");
  assert.equal((await hook(event, sign(event))).status, 200);
  assert.equal((await hook(event, sign(event))).status, 200, "a replay is acknowledged but not granted again");
  assert.equal((await c("GET", "/api/me")).body.credits, 175);
  assert.ok(!verifySignature(Buffer.from(event), sign(event + " "), "whsec_test"));

  // A wrong amount or an unknown user grants nothing, and doesn't make Stripe retry forever.
  const cheap = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_2", payment_status: "paid", amount_total: 1, payment_intent: "pi_2", metadata: { user_id: String(uid), pack: "studio" } } } });
  const ghost = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: "cs_test_3", payment_status: "paid", amount_total: 500, payment_intent: "pi_3", metadata: { user_id: "99999", pack: "starter" } } } });
  assert.equal((await hook(cheap, sign(cheap))).status, 200);
  assert.equal((await hook(ghost, sign(ghost))).status, 200);
  assert.equal((await c("GET", "/api/me")).body.credits, 175);

  // A refund takes the credits back, once.
  const refunded = JSON.stringify({ type: "charge.refunded", data: { object: { id: "ch_1", payment_intent: "pi_1", amount_refunded: 1000 } } });
  assert.equal((await hook(refunded, sign(refunded))).status, 200);
  assert.equal((await hook(refunded, sign(refunded))).status, 200);
  assert.equal((await c("GET", "/api/me")).body.credits, 55);
});

test("hardening: CSP on pages, odd bodies and cookies don't crash, size scales the price", async () => {
  const page = await fetch(base + "/app");
  assert.match(page.headers.get("content-security-policy") ?? "", /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'sha256-/, "the app's import map is allowed by hash");
  const landing = (await fetch(base + "/")).headers.get("content-security-policy") ?? "";
  assert.match(landing, /script-src 'self' https:\/\/cdn\.jsdelivr\.net;/, "the landing page has no inline scripts at all");
  assert.doesNotMatch(landing, /script-src[^;]*unsafe-inline/);
  const png = await fetch(base + "/img/house.png");
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.equal((await fetch(base + "/img/..%2Fapp.png")).status, 404, "image names can't leave the image folder");
  const c = client();
  assert.equal((await c("POST", "/api/login", null)).status, 400, "a null body is just a bad login");
  const bad = await fetch(base + "/api/me", { headers: { Cookie: "architect_session=%" } });
  assert.equal(bad.status, 401, "a mangled cookie is no session");
  const odd = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", Origin: "null" }, body: "{}" });
  assert.equal(odd.status, 403);
  const { priceFor } = await import("./designs.js");
  assert.deepEqual([priceFor("gpt-6-luna", "fast", 15), priceFor("gpt-6-luna", "fast", 32), priceFor("gpt-6-sol", "detailed", 64)], [1, 2, 56]);
  await c("POST", "/api/signup", { email: "big@example.com", password: "password123" });
  assert.equal((await c("POST", "/api/projects", { prompt: "a 500 by 500 city" })).status, 400, "the studio caps the size");
});

test("one account per mailbox: case, +tags and Gmail dots don't make new accounts", async () => {
  const c = client();
  assert.equal((await c("POST", "/api/signup", { email: "Jane.Doe+mc@gmail.com", password: "password123" })).status, 200);
  assert.equal((await c("POST", "/api/signup", { email: "janedoe@gmail.com", password: "password123" })).status, 400);
  assert.equal((await c("POST", "/api/login", { email: "JANEDOE+x@googlemail.com", password: "password123" })).status, 200);
});

test("examples: public list, 3D data and downloads, no account needed", async () => {
  const list = await (await fetch(`${base}/api/examples`)).json();
  assert.ok(list.length >= 6 && list.every((x: any) => x.slug && x.prompt && x.blocks > 1000), "examples listed with prompts and sizes");
  const d = await (await fetch(`${base}/api/examples/${list[0].slug}`)).json();
  assert.ok(d.palette?.length && d.stats.blocks === list[0].blocks);
  const f = await fetch(`${base}/examples/${list[0].slug}.schem`);
  assert.equal(f.status, 200);
  assert.match(String(f.headers.get("content-disposition")), /attachment; filename=".+\.schem"/);
  assert.equal((await fetch(`${base}/examples/nope.schem`)).status, 404);
  assert.notEqual((await fetch(`${base}/api/examples/..%2Fstudio`)).status, 200, "odd slugs never resolve");
  const page = await fetch(`${base}/examples`);
  assert.equal(page.status, 200);
  assert.match(String(page.headers.get("content-security-policy")), /script-src 'self' https:\/\/cdn\.jsdelivr\.net 'sha256-/);
});

test("models: unknown is refused, omitted is the default, prices come from the table", async () => {
  const c = client();
  await c("POST", "/api/signup", { email: "models@example.com", password: "password123" });
  const me = (await c("GET", "/api/me")).body;
  assert.equal(me.defaultModel, "gpt-6-luna");
  assert.equal(me.models.length, 3);
  assert.equal(me.prices["gpt-6-astra"].masterpiece, 62);
  const odd = await c("POST", "/api/projects", { prompt: "a cozy cottage", model: "gpt-6-astra " });
  assert.equal(odd.status, 400, "an unknown model is refused, not swapped for the default");
  assert.equal((await c("GET", "/api/me")).body.credits, 5, "and nothing was charged");
  const wide = await c("POST", "/api/projects", { prompt: "a 100 by 100 castle", tier: "fast", model: "gpt-6-sol" });
  assert.equal(wide.status, 402, "sol fast is 9, x4 for the size");
});

test("versions from before model choice still load", async () => {
  const c = client();
  await c("POST", "/api/signup", { email: "old@example.com", password: "password123" });
  const pid = idOf(await db.one("INSERT INTO projects (user_id, title, prompt, r, h, created_at, updated_at) VALUES ($1, 'Old', 'a hut', 15, 45, 0, 0) RETURNING id", [await userId("old@example.com")]));
  await db.run("INSERT INTO versions (project_id, n, tier, blueprint, blocks, cost_usd, created_at) VALUES ($1, 1, 'fast', $2, 700, 0, 0)", [pid, JSON.stringify(EXAMPLE)]);
  const view = await c("GET", `/api/projects/${pid}`);
  assert.equal(view.status, 200);
  assert.equal(view.body.versions[0].model, null);
});
