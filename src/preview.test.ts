// The approval page server, and how huge builds are split into datapack functions.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { PreviewServer, paletteEntry, type PreviewData } from "./preview.js";
import { chunk, volume } from "./datapack.js";

const data: PreviewData = {
  player: "Chris", want: "a tower", name: "Stone Tower", brief: "A tower.", details: ["tall"],
  stats: { width: 9, depth: 9, height: 20, blocks: 400, commands: 40, seconds: 40, cost: 0.008 },
  palette: [paletteEntry("stone")], blocks: [0, 1, 0, 0, 0], terrain: null, r: 15,
};

let port = 18765;
const servers: PreviewServer[] = [];
after(() => servers.forEach((s) => s.stop()));
async function server() {
  const p = new PreviewServer(++port, "127.0.0.1", `http://localhost:${port}`);
  p.start();
  servers.push(p);
  await new Promise((r) => setTimeout(r, 50));
  return p;
}

test("preview: private link serves the page and its data; other tokens 404", async () => {
  const p = await server();
  const { url } = p.open(data);
  assert.match(url, /^http:\/\/localhost:\d+\/p\/[A-Za-z0-9_-]{24}$/);
  const page = await fetch(url);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Blockwright Preview/);
  const d = await (await fetch(url + "/data")).json();
  assert.equal(d.name, "Stone Tower");
  assert.equal(d.version, 1);
  assert.equal((await fetch(url.replace(/[^/]{24}$/, "x".repeat(24)))).status, 404);
  assert.equal((await fetch(url.replace(/\/p\/.*/, "/"))).status, 404);
});

test("preview: approving from the page resolves the wait; a second decision is refused", async () => {
  const p = await server();
  const { token, url } = p.open(data);
  const waiting = p.wait(token, 5000);
  const post = (body: object) => fetch(url + "/decide", { method: "POST", body: JSON.stringify(body) });
  assert.equal((await post({ action: "approve" })).status, 200);
  assert.deepEqual(await waiting, { action: "approve" });
  p.update(token, { status: "building", message: "Building" });
  assert.equal((await post({ action: "reject" })).status, 409, "decided already");
  const st = await (await fetch(url + "/status")).json();
  assert.equal(st.status, "building");
});

test("preview: change requests carry the note; empty notes and junk are refused", async () => {
  const p = await server();
  const { token, url } = p.open(data);
  const post = (body: string) => fetch(url + "/decide", { method: "POST", body });
  const waiting = p.wait(token, 5000);
  assert.equal((await post(JSON.stringify({ action: "changes", note: "  " }))).status, 409);
  assert.equal((await post("not json")).status, 409);
  assert.equal((await post(JSON.stringify({ action: "explode" }))).status, 409);
  assert.equal((await post(JSON.stringify({ action: "changes", note: "add a moat" }))).status, 200);
  assert.deepEqual(await waiting, { action: "changes", note: "add a moat" });
  p.update(token, { data: { ...data, name: "Moated Tower" }, status: "pending" });
  const d = await (await fetch(url + "/data")).json();
  assert.deepEqual([d.name, d.version], ["Moated Tower", 2], "revisions bump the version the page polls");
});

test("preview: in-game decisions go through decide(); waits time out", async () => {
  const p = await server();
  const { token } = p.open(data);
  assert.equal(p.decide(token, { action: "approve" }), false, "nothing waiting yet");
  const w = p.wait(token, 5000);
  assert.equal(p.decide(token, { action: "reject" }), true);
  assert.deepEqual(await w, { action: "reject" });
  assert.deepEqual(await p.wait(token, 30), { action: "timeout" });
});

test("datapack: functions keep order and stay under ~3M blocks each", () => {
  const big = "fill 0 0 0 180 0 180 minecraft:stone"; // 32761 blocks
  const cmds = [...Array(250)].map((_, i) => big.replace("0 0 0", `0 ${i} 0`).replace("180 0 180", `180 ${i} 180`));
  const parts = chunk(cmds);
  assert.deepEqual(parts.flat(), cmds, "same commands, same order");
  for (const p of parts) assert.ok(p.reduce((s, c) => s + volume(c), 0) <= 3_000_000);
  assert.equal(parts.length, 3);
  assert.equal(volume("setblock 1 2 3 minecraft:stone"), 1);
});

test("preview: palette entries carry the texture pattern, lights and see-through panes", () => {
  const pat = (id: Parameters<typeof paletteEntry>[0]) => paletteEntry(id).pattern;
  assert.equal(pat("brick"), "brick");
  assert.equal(pat("stone"), "stonebrick");
  assert.equal(pat("deepslate_tiles"), "tiles");
  assert.equal(pat("plank"), "planks");
  assert.equal(pat("oak_stairs"), "planks");
  assert.equal(pat("log"), "log");
  assert.equal(pat("stripped_oak"), "log");
  assert.equal(pat("leaves"), "leaves");
  assert.equal(pat("glass"), "glass");
  assert.equal(pat("water"), "water");
  assert.equal(pat("cobble"), "cobble");
  assert.equal(pat("white"), "flat");
  assert.equal(pat("red_carpet"), "wool");
  assert.equal(pat("bookshelf"), "books");
  assert.equal(pat("hay"), "hay");
  assert.ok(paletteEntry("mossy_cobble").dark && paletteEntry("netherbrick").dark && !paletteEntry("brick").dark);
  for (const id of ["glow", "lantern", "lamp", "torch", "candle", "shroomlight", "ochre_light"] as const) assert.ok(paletteEntry(id).glow, id);
  assert.ok(!paletteEntry("stone").glow);
  assert.ok(paletteEntry("light_blue_pane").alpha < 1, "glass panes are see-through");
  assert.equal(paletteEntry("iron_bars").alpha, 1);
});
