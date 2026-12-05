// Trial server: plot allocation, free builds, linked accounts paying with credits, refunds, and the build queue.
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB, idOf } from "./studio/db.js";
import { signup, linkCode, linkMinecraft, userByMinecraft } from "./studio/auth.js";
import { balance } from "./studio/credits.js";
import { Plots, plotAt, plotBorder } from "./plots.js";
import { allowance, pay, refundPayment } from "./trial.js";
import { basePrice } from "./pricing.js";
import { sendToPlot, StudioError } from "./studio/designs.js";
import { parseCommand } from "./chat.js";

test("plots: a grid away from spawn, one per player, claimed in order", async () => {
  const db = await openDB(":memory:");
  const plots = new Plots(db);
  const a = await plots.claim("Alex"), b = await plots.claim("Steve"), again = await plots.claim("alex");
  assert.deepEqual([a.fresh, b.fresh, again.fresh], [true, true, false], "names are case-insensitive");
  assert.equal(again.plot.index, a.plot.index);
  assert.deepEqual(a.plot.center, { x: 200, z: 200 });
  assert.deepEqual(b.plot.center, { x: 270, z: 200 }, "63-wide plots with 7-block paths");
  assert.deepEqual(plotAt(10).center, { x: 200, z: 270 }, "ten plots per row");
  assert.equal(a.plot.r, 31);
  const border = plotBorder(a.plot, 64);
  assert.ok(border.some((c) => c === "fill 168 64 168 232 64 168 minecraft:stone_bricks"));
  assert.equal(plotBorder(a.plot, 64).length, 12);
  assert.equal(await plots.ownersFile(), "0 Alex\n1 Steve\n", "what the plot plugin reads");
  const racing = await Promise.all([plots.claim("Cleo"), plots.claim("Dana")]);
  assert.notEqual(racing[0].plot.index, racing[1].plot.index, "two claims at once get different plots");
  await db.close();
});

test("trial: three free fast builds per name, then an account is needed", async () => {
  const db = await openDB(":memory:");
  const paid = [await pay(db, "Alex", "fast"), await pay(db, "Alex", "fast"), await pay(db, "Alex", "fast")];
  assert.ok(paid.every((p) => "kind" in p && p.kind === "trial"));
  const fourth = await pay(db, "alex", "fast");
  assert.ok("error" in fourth && /free builds/.test(fourth.error), "names are case-insensitive");
  await refundPayment(db, paid[0] as any);
  await refundPayment(db, paid[0] as any);
  assert.equal(await allowance(db, "Alex"), "1 of 3 free builds left", "a build that didn't happen gives the trial build back, once");
  const detailed = await pay(db, "Steve", "detailed");
  assert.ok("error" in detailed && /fast quality/.test(detailed.error), "detailed needs an account");
  await db.close();
});

test("trial: a linked account pays with credits and gets refunds", async () => {
  const db = await openDB(":memory:");
  const u = await signup(db, "player@example.com", "password123", 5);
  const code = await linkCode(db, u.id);
  assert.equal(await linkMinecraft(db, "WRONG", "Alex"), null);
  assert.equal((await linkMinecraft(db, code.toLowerCase(), "Alex"))?.id, u.id, "codes are case-insensitive");
  assert.equal(await linkMinecraft(db, code, "Alex"), null, "a code works once");
  assert.equal(code.length, 16, "16 hex characters: too many to guess");
  const late = await linkCode(db, u.id);
  await db.run("UPDATE users SET link_expires = $1 WHERE id = $2", [Date.now() - 1, u.id]);
  assert.equal(await linkMinecraft(db, late, "Steve"), null, "codes expire after 15 minutes");
  assert.equal((await userByMinecraft(db, "alex"))?.id, u.id);
  const p = await pay(db, "Alex", "detailed");
  assert.ok("kind" in p && p.kind === "credits");
  assert.equal(await balance(db, u.id), 5 - basePrice("gpt-6-luna", "detailed"), "in game is priced as the default model");
  await refundPayment(db, p as any);
  assert.equal(await balance(db, u.id), 5);
  const m = await pay(db, "Alex", "masterpiece");
  assert.equal(await balance(db, u.id), 5 - basePrice("gpt-6-luna", "masterpiece"));
  await refundPayment(db, m as any);
  assert.equal(await balance(db, u.id), 5);
  for (let i = 0; i < 5; i++) await pay(db, "Alex", "fast");
  const broke = await pay(db, "Alex", "fast");
  assert.ok("error" in broke && /has 0/.test(broke.error));
  await db.close();
});

test("send to plot: needs a linked account, owns the version, at most 3 waiting", async () => {
  const db = await openDB(":memory:");
  const u = await signup(db, "site@example.com", "password123", 5);
  const pid = idOf(await db.one("INSERT INTO projects (user_id, title, prompt, r, h, created_at, updated_at) VALUES ($1, 't', 'p', 15, 45, 0, 0) RETURNING id", [u.id]));
  const vid = idOf(await db.one(`INSERT INTO versions (project_id, n, tier, blueprint, blocks, cost_usd, created_at) VALUES ($1, 1, 'fast', '{"ops":[{"op":"block","at":[0,1,0],"block":"stone"}]}', 1, 0, 0) RETURNING id`, [pid]));
  await assert.rejects(sendToPlot(db, u, vid), (e: StudioError) => e.status === 400);
  await linkMinecraft(db, await linkCode(db, u.id), "Builder");
  const linked = { ...u, mc_name: "Builder" };
  for (let i = 0; i < 3; i++) assert.match((await sendToPlot(db, linked, vid)).message, /Builder's plot/);
  await assert.rejects(sendToPlot(db, linked, vid), (e: StudioError) => e.status === 429);
  const other = await signup(db, "other@example.com", "password123", 5);
  await assert.rejects(sendToPlot(db, { ...other, mc_name: "Other" }, vid), (e: StudioError) => e.status === 404);
  await db.close();
});

test("chat: !plot and !link", () => {
  assert.deepEqual(parseCommand("!plot"), { kind: "plot" });
  assert.deepEqual(parseCommand("!link ab12cd34"), { kind: "link", code: "ab12cd34" });
});
