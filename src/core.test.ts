import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChatLine, parseCommand, parsePluginLine } from "./chat.js";
import { runOps, placementOrder, parseJSON, LIMITS, type Block } from "./blueprint.js";
import { layerRects, buildLayers, tellraw, helpCommands, HELP } from "./commands.js";
import { PRESETS } from "./presets.js";
import { BLOCK_IDS, mcId } from "./blocks.js";

test("parseChatLine: vanilla, not-secure, and paper formats", () => {
  assert.deepEqual(parseChatLine("[00:31:02] [Server thread/INFO]: <Chris> !build a lighthouse"),
    { player: "Chris", text: "!build a lighthouse" });
  assert.deepEqual(parseChatLine("[00:31:02] [Server thread/INFO]: [Not Secure] <MrMiniMize> hello"),
    { player: "MrMiniMize", text: "hello" });
  assert.deepEqual(parseChatLine("[00:31:02 INFO]: <Bob_2> hi"), { player: "Bob_2", text: "hi" });
});

test("parseChatLine: ignores non-chat and spoofing", () => {
  assert.equal(parseChatLine("[00:31:09] [Server thread/INFO]: Chris joined the game"), null);
  assert.equal(parseChatLine("[00:31:05] [Server thread/INFO]: [Rcon] Building..."), null);
  assert.equal(parseChatLine("[00:31:05] [Server thread/INFO]: [Server] hi"), null);
  // Bob typing "<Steve> !build" is still Bob.
  assert.equal(parseChatLine("[00:31:02] [Server thread/INFO]: <Bob> <Steve> !build x")?.player, "Bob");
  assert.equal(parseChatLine("[00:31:02] [Server thread/INFO]: <Bob> x]: <Steve> !build x")?.player, "Bob");
});

test("parsePluginLine maps /build to the same !build handler", () => {
  assert.deepEqual(parsePluginLine("[12:00:00 INFO]: [ArchitectBridge] request Chris build a lighthouse"),
    { player: "Chris", text: "!build a lighthouse" });
  assert.deepEqual(parsePluginLine("[12:00:00 INFO]: [ArchitectBridge] request Chris undo"), { player: "Chris", text: "!undo" });
  assert.equal(parsePluginLine("[12:00:00 INFO]: <Chris> [ArchitectBridge] request Bob build x"), null);
  assert.equal(parsePluginLine("[12:00:00 INFO]: <Chris> x]: [ArchitectBridge] request Bob build x"), null);
  assert.equal(parsePluginLine("[12:00:00] [Server thread/INFO]: [ArchitectBridge] request Bob build x")?.player, "Bob");
});

test("parseCommand", () => {
  assert.deepEqual(parseCommand("!build a ramen shop"), { kind: "build", want: "a ramen shop" });
  assert.deepEqual(parseCommand("!BUILD   tower "), { kind: "build", want: "tower" });
  assert.deepEqual(parseCommand("!improve make the roof taller"), { kind: "improve", note: "make the roof taller" });
  assert.deepEqual(parseCommand("!undo"), { kind: "undo" });
  assert.deepEqual(parseCommand("!stage Dusk"), { kind: "stage", look: "dusk" });
  assert.deepEqual(parseCommand("!stage"), { kind: "stage", look: "golden" });
  assert.equal(parseCommand("build a thing"), null);
  assert.equal(parseCommand("!dance"), null);
});

test("runOps: shapes, carving, bounds, unknown ids", () => {
  const r = runOps([
    { op: "box", from: [0, 1, 0], to: [2, 3, 2], block: "plank", hollow: true },
    { op: "block", at: [1, 1, 0], block: "air" },
    { op: "block", at: [99, 1, 0], block: "gold" },
    { op: "block", at: [0, 5, 0], block: "unobtainium" },
    { op: "block", at: [1, 5, 0], block: "sandDark" },
    { op: "block", at: [2, 5, 0], block: "minecraft:Glass" },
  ]);
  const has = (x: number, y: number, z: number) => r.blocks.find((b) => b.x === x && b.y === y && b.z === z);
  assert.equal(has(1, 2, 1), undefined, "hollow box keeps its inside empty");
  assert.equal(has(1, 1, 0), undefined, "air carves");
  assert.equal(r.skipped, 1);
  assert.equal(r.unknown, 1);
  assert.equal(has(0, 5, 0)?.t, "stone");
  assert.equal(has(1, 5, 0)?.t, "sandDark", "mixed-case ids resolve");
  assert.equal(has(2, 5, 0)?.t, "glass");
});

test("runOps: buried blocks are culled, glass doesn't hide", () => {
  const r = runOps([{ op: "box", from: [0, 1, 0], to: [4, 5, 4], block: "stone" }]);
  // Inner 3x3 columns from the ground up to y=4 are covered on every side (the ground covers y=1 from below).
  assert.equal(r.hidden, 36);
  assert.equal(r.blocks.length, 125 - 36);
  const g = runOps([{ op: "box", from: [0, 1, 0], to: [2, 3, 2], block: "stone" }, { op: "block", at: [1, 3, 1], block: "stone" },
    { op: "block", at: [1, 3, 1], block: "glass" }]);
  assert.ok(g.blocks.some((b) => b.x === 1 && b.y === 2 && b.z === 1), "block under glass stays visible");
});

test("runOps: block limit keeps the lowest layers", () => {
  const lim = { ...LIMITS, blocks: 3500 };
  const r = runOps([{ op: "box", from: [-15, 1, -15], to: [15, 45, 15], block: "stone" }], lim);
  assert.equal(r.blocks.length, lim.blocks);
  assert.ok(r.clipped > 0);
  assert.ok(r.blocks.every((b) => b.y < 45), "the roof is the part that gets dropped");
});

test("runOps: water only where it's contained", () => {
  const pool = runOps([{ op: "box", from: [-2, 1, -2], to: [2, 2, 2], block: "stone" }, { op: "box", from: [-1, 2, -1], to: [1, 2, 1], block: "water" }]);
  assert.equal(pool.blocks.filter((b) => b.t === "water").length, 9, "a walled pool keeps its water");
  const loose = runOps([{ op: "block", at: [15, 1, 0], block: "water" }, { op: "block", at: [0, 5, 0], block: "water" }]);
  assert.ok(loose.blocks.every((b) => b.t === "ice"), "water that could spill turns to ice");
});

test("runOps: ellipsoid", () => {
  const r = runOps([{ op: "ellipsoid", center: [0, 10, 0], radii: [6, 3, 2], block: "white" }]);
  const xs = r.blocks.map((b) => b.x), ys = r.blocks.map((b) => b.y), zs = r.blocks.map((b) => b.z);
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [-6, 6]);
  assert.deepEqual([Math.min(...ys), Math.max(...ys)], [7, 13]);
  assert.deepEqual([Math.min(...zs), Math.max(...zs)], [-2, 2]);
  const hollow = runOps([{ op: "ellipsoid", center: [0, 10, 0], radii: [6, 4, 4], block: "white", hollow: true }]);
  assert.ok(!hollow.blocks.some((b) => b.x === 0 && b.y === 10 && b.z === 0), "hollow ellipsoid is empty inside");
});

test("runOps: layer op", () => {
  const r = runOps([{ op: "layer", y: 2, origin: [-1, -1], rows: ["ab.", ".a"], key: { a: "red", b: "blue" } }]);
  assert.deepEqual(r.blocks.map((b) => [b.x, b.y, b.z, b.t]).sort(),
    [[-1, 2, -1, "red"], [0, 2, -1, "blue"], [0, 2, 0, "red"]].sort());
});

test("placementOrder is bottom-up", () => {
  const order = placementOrder(PRESETS[0].gen());
  for (let i = 1; i < order.length; i++) assert.ok(order[i].y >= order[i - 1].y);
});

// Expand rectangles back into blocks and check they match the input exactly (no gaps, no overlap).
function expand(rects: ReturnType<typeof layerRects>) {
  const out = new Map<string, string>();
  for (const r of rects) for (let x = r.x1; x <= r.x2; x++) for (let z = r.z1; z <= r.z2; z++) {
    const k = `${x},${z}`;
    assert.ok(!out.has(k), `overlap at ${k}`);
    out.set(k, r.t);
  }
  return out;
}

for (const p of PRESETS) {
  test(`layerRects covers ${p.name} exactly`, () => {
    const blocks = p.gen();
    const byY = Map.groupBy(blocks, (b: Block) => b.y);
    let rects = 0;
    for (const [, layer] of byY) {
      const rs = layerRects(layer);
      rects += rs.length;
      const got = expand(rs);
      assert.equal(got.size, layer.length);
      for (const b of layer) assert.equal(got.get(`${b.x},${b.z}`), b.t);
    }
    assert.ok(rects < blocks.length, `${p.name}: ${rects} commands for ${blocks.length} blocks`);
  });
}

test("layerRects on a random layer", () => {
  for (let seed = 0; seed < 50; seed++) {
    const layer: Block[] = [];
    for (let x = -6; x <= 6; x++) for (let z = -6; z <= 6; z++)
      if (Math.sin(seed * 999 + x * 31 + z * 17) > 0) layer.push({ x, y: 1, z, t: BLOCK_IDS[(x * z + seed) & 3] });
    const got = expand(layerRects(layer));
    assert.equal(got.size, layer.length);
    for (const b of layer) assert.equal(got.get(`${b.x},${b.z}`), b.t);
  }
});

test("buildLayers uses world coordinates", () => {
  const layers = buildLayers([{ x: 0, y: 1, z: 0, t: "gold" }, { x: 1, y: 1, z: 0, t: "gold" }, { x: 0, y: 2, z: 0, t: "glass" }],
    { x: 100, y: 64, z: -20 });
  assert.deepEqual(layers.map((l) => l.commands), [
    ["fill 100 65 -20 101 65 -20 minecraft:gold_block"],
    ["setblock 100 66 -20 minecraft:glass"],
  ]);
});

test("every block id maps to a namespaced minecraft id", () => {
  for (const id of BLOCK_IDS) assert.match(mcId(id), /^minecraft:[a-z_]+(\[[a-z_=,]+\])?$/);
});

test("tellraw is valid JSON after the selector", () => {
  const cmd = tellraw('He said "hi"');
  assert.doesNotThrow(() => JSON.parse(cmd.replace(/^tellraw @a /, "")));
});

test("parseJSON handles fences and chatter", () => {
  assert.deepEqual(parseJSON('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJSON('Sure! {"a":1} hope that helps'), { a: 1 });
  assert.equal(parseJSON("nope"), null);
});

test("!help: one tellraw per line, to the asking player, valid JSON with click-to-type", () => {
  const cmds = helpCommands("Chris");
  assert.equal(cmds.length, HELP.length + 1);
  for (const cmd of cmds) {
    assert.match(cmd, /^tellraw Chris \[/);
    assert.doesNotThrow(() => JSON.parse(cmd.replace(/^tellraw Chris /, "")));
  }
  assert.match(cmds[1], /"suggest_command","command":"!build a cozy cottage with a garden"/);
  assert.ok(HELP.every((h) => parseCommand(h.example ?? h.cmd)), "every example is a real command");
});
