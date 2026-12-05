// The architect: turns a chat request into a blueprint. Prompts are adapted from mockup.html.
import { existsSync, readFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { BLOCK_IDS, kindOf, type Kind } from "./blocks.js";
import { KITS_SPEC, LIMITS, OPS_SPEC, parseJSON, type Blueprint, type Limits } from "./blueprint.js";
import { config } from "./config.js";
import { EXAMPLE_HOUSE, EXAMPLE_SPIRE } from "./example.js";
import type { Budget } from "./budget.js";

export interface Design { blueprint: Blueprint; model: string; usage: { input: number; output: number }; ms: number }

export class DesignError extends Error {
  constructor(readonly code: "no_key" | "http" | "invalid_json" | "too_long" | "refused" | "empty" | "budget", message: string) { super(message); }
}

/** What players see in chat when a design fails. */
export function friendlyError(e: unknown): string {
  const code = e instanceof DesignError ? e.code : "";
  return ({
    no_key: "I don't have a design model connected yet.",
    invalid_json: "My blueprint came out garbled. Try !build again.",
    too_long: "That design got too big to finish. Ask for something smaller.",
    refused: "I can't build that one. Try something else.",
    empty: "The design came back empty. Try rephrasing.",
    http: "I couldn't reach my design model. Try again in a bit.",
    budget: "That design ran out of its budget.",
  } as Record<string, string>)[code] ?? "Something went wrong designing that. Try again.";
}

/** The block ids grouped by kind, with the states each kind takes. */
function catalog() {
  const groups: [Kind, string][] = [
    ["full", "Full blocks"], ["stairs", "Stairs (facing, half)"], ["slab", "Slabs (half: bottom|top|double)"],
    ["door", "Doors (facing, open; two tall, the top half is added for you)"], ["trapdoor", "Trapdoors (facing, half, open)"],
    ["thin", "Fences, walls, panes, bars (connect to neighbors on their own)"], ["axis", "Logs and chains (axis)"],
    ["lantern", "Lanterns (lamp = a real lantern; hanging: true to hang it under a block. The full block called lantern is a glowing sea-lantern cube)"], ["facing", "Facing blocks (facing = the side that faces out)"],
    ["detail", "Small details"], ["carpet", "Carpets and plates"], ["bed", "Beds (facing = foot to head; prefer the bed kit)"],
  ];
  return groups.map(([kind, title]) => `- ${title}: ${BLOCK_IDS.filter((id) => kindOf(id) === kind).join(", ")}`).join("\n");
}

/** The world, the ops, the style guide and the budget, for a build area of the given size. */
function rules(lim: Limits, terrain = "") {
  const w = 2 * lim.xz + 1;
  const big = lim.xz > LIMITS.xz;
  return `World: a ${w}x${w} area of the real world, centered at x=0,z=0, where the player is looking; it's turned so its front faces them. ${terrain ? "The ground there is described below." : "The ground is flat."} The ground at the center is y=0, so a build standing there starts at y=1. +y is up. Keep every block inside x and z from -${lim.xz} to ${lim.xz} and y from ${lim.yMin} to ${lim.y}. The front of the build faces +z; players and the camera approach from +z and orbit around it.${terrain ? `

${terrain}` : ""}${big ? `

Scale: the player asked for a big build, so this area is ${w}x${w} and up to ${lim.y} tall, far bigger than a normal ${2 * LIMITS.xz + 1}x${2 * LIMITS.xz + 1} build. Design at that scale and use the whole area: big boxes, cylinders, cones and layers for the main masses, and repeated features (rows of pillars, tiers of seating, towers along the walls, paths) as separate ops. Single blocks are invisible at this size; spend ops on structure.` : ""}

Describe the build as ops:
${OPS_SPEC}

${KITS_SPEC}

Block ids (use only these):
${catalog()}

Style guide (what separates a great build from a box):
- Concept first: before placing anything, decide the build's story and style (era, culture, who lives or works there, its age and weathering). Put it in "brief" and let it drive every choice. Give it one unexpected, delightful feature that fits: a waterwheel, a rooftop garden, a bell tower, a balcony with flower boxes, a greenhouse, a leaning chimney, a lookout, a hanging sign on a bracket.
- Silhouette: the shape alone should say what it is. Use round primitives (cylinder, cone, sphere) for anything round: towers, lighthouses, trees, domes, animals' bodies and heads.
- Use the height. Towers, lighthouses, statues and landmarks should be 20 to 40 tall; a build that is wider than it is tall should be a request for something low (a shop, a bridge, a wall). Exaggerate the defining feature (a lighthouse is a tall round tapering tower with a lantern room; a castle is about 21 wide with 1-thick walls at least 8 tall, round corner towers rising 5+ above the walls with battlements and cone roofs, and a keep that is the tallest thing; a ramen shop has a shop front, curtains, lanterns and a sign).
- Massing: never one plain box. Combine 2 to 4 volumes of different heights (a main block, a wing or annex, a tower or turret, a porch, a bay window) so the footprint is L, T or U shaped, and give each volume its own roof.
- Depth: every wall has at least three planes. A plinth 1 out at the bottom (cobble, stone, deepslate), corner posts or pillars 1 out, a beam or belt course between floors, framed windows with sills, an overhanging roof. Timber-frame upper floors can jut out 1 over the lower floor. A wall with nothing sticking out looks unfinished.
- Texture: big surfaces mix 2 or 3 related blocks so they look handmade and aged: stone bricks with mossy and cracked stone bricks, cobble with mossy cobble, planks with stripped logs, bricks with a few granite or terracotta. Scatter about one block in five with block or layer ops; keep it subtle.
- Roofs: use the roof op. Steep (pitch 2) for cottages, medieval, Gothic and towers; pitch 1 for barns, shops and Mediterranean; hip for manors and pagodas (stack hip roofs on shrinking footprints for tiers); cones for round towers. The roof color contrasts with the walls. Add dormers (a small box poking out of the roof with its own gable roof op and a window), and a chimney of brick or cobble rising 2 above the ridge.
- Windows: use the windows op on every wall people see, with a frame and a sill; shutters on homes, awnings on shops, tall 2 to 3 wide windows on halls, chapels and libraries. Upper floors get windows too.
- Interiors: every building a person can walk into gets a real interior, not an empty shell. Give each floor a solid floor, walls, and a ceiling 4 to 5 blocks above it (3 to 4 air layers). Give every room a purpose that fits the request (a tavern: bar counter, tables with chairs, fireplace; a house: living room, kitchen, bedroom; a castle keep: throne hall, banquet table, bedrooms, armory) and furnish it with kits: seating, tables, beds, storage, a rug, and light (chandelier, lamps). Connect floors with a staircase kit and leave the floor above it open. Put a real door in each entrance (oak_door, spruce_door...). Keep a walkable path 2 wide through each room and keep furniture inside the walls.
- Palette: one main material, one trim, one roof color, one accent, plus light (lanterns, glowstone, shroomlight). Prefer natural materials (wood, stone, brick, terracotta) over concrete, which reads flat. Save bright colors for accents: doors, awnings, flower beds, a banner of wool.
- Plan 4 to 6 signature details specific to the request and make sure each one is clearly visible from outside.
- Animals, characters and statues: model them from ellipsoids and spheres (body, head, snout, haunches), cylinders for legs and necks, cones for ears, horns and tails. Pose them (sitting or standing on four legs), face them toward +z, and give the face clear features with single blocks: eyes, nose, mouth, ear color.
- Setting: the build sits in a place. Add a path to the door (dirt path or gravel edged with stone), a yard or garden with flowers and bushes (leaves), one or two trees (a log trunk with an ellipsoid of leaves), a fence or low wall, lanterns on posts, and props the request implies (a well, barrels and crates, a cart, a bench, a market stall). Keep it inside the area and low.
- Use mirror for symmetric facades and repeat for anything regular (pillars, battlements, windows, posts): it keeps ops short and accurate.

Rules:
- Size it to the request: ${big ? "fill the area the player asked for" : "small things around 9 to 15 wide, landmarks up to the full area and height"}. A build that uses most of the area should rise at least two thirds of its width somewhere (or to the height limit), or it reads as flat from the camera.
- The ground is already there. Don't build terrain, cliffs or big solid plinths unless the request is about them. Gaps of up to 5 blocks under your lowest blocks are filled in for you with matching supports; bigger gaps stay open.
- Inside your build (between its floor and roof), any terrain or trees in the way are cleared for you. Outside it, nothing is cleared: to clear trees or level a spot where that would look better, carve it with air on purpose.
${Number.isFinite(lim.blocks)
    ? `- Every visible block counts toward the budget. Make anything bigger than 5x5x5 hollow (hollow: true, or a shell of boxes).
- Stay under ${lim.blocks} blocks total and about 30 to 150 ops. Spend them on detail, not on filling solid volumes.`
    : `- There's no block limit at this size: thick walls and solid masses are fine (they're placed as big fills). Keep rooms people would walk into hollow.
- Use up to ${lim.ops} ops. Prefer big ops; every op that covers a large area is cheap, many tiny ops are slow.`}

Two examples of good blueprints (design yours for the actual request; don't copy these):
${JSON.stringify(EXAMPLE_HOUSE)}
${JSON.stringify(EXAMPLE_SPIRE)}`;
}

export function designPrompt(want: string, feedback = "", lim: Limits = LIMITS, terrain = "") {
  return `You are "Blockwright", a Minecraft build bot. A player typed this in server chat:
!build ${want}

Design that build so it reads clearly and looks great in a timelapse video.${feedback ? `\n\nA previous attempt had a problem: ${feedback}` : ""}

${rules(lim, terrain)}

Reply with only a JSON object: {"name": short name, "brief": one sentence describing the concept and style, "details": [4 to 6 signature details], "ops": [...]}`;
}

export function improvePrompt(want: string, prev: Blueprint, note: string, hasImage: boolean, lim: Limits = LIMITS, terrain = "") {
  return `You are "Blockwright", a Minecraft build bot. Earlier you designed a build for "!build ${want}".${hasImage ? " The attached image shows it rendered front-right and back-left, and, if it has an interior, a third view on the right cut away a few layers up so the ground floor shows." : ""}${note ? `\nThe player asked: "${note}"` : ""}

Your previous blueprint:
${JSON.stringify(prev).slice(0, 60000)}

Look at it critically. Does it read as the requested thing? Are proportions, silhouette, roof, details and colors good? ${note ? "Do what the player asked, and " : "Then "}return an improved version. Keep what works and fix the biggest problems.

${rules(lim, terrain)}

Reply with only a JSON object: {"critique": one sentence on what you changed and why, "name": short name, "brief": one sentence, "details": [3 to 5 signature details], "ops": [...]}`;
}

// A design that takes longer than this is treated as failed, so the bot never stays stuck "busy".
const TIMEOUT_MS = 150_000;

function readKey(file: string) {
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8").match(/(sk-[A-Za-z0-9_-]{20,})/)?.[1] ?? null;
}

async function callOpenAI(model: string, prompt: string, image: Buffer | undefined, maxTokens: number) {
  const key = process.env.OPENAI_API_KEY ?? readKey(config.openaiKeyFile);
  if (!key) throw new DesignError("no_key", "No OpenAI key");
  const content: any[] = [{ type: "text", text: prompt }];
  if (image) content.push({ type: "image_url", image_url: { url: `data:image/png;base64,${image.toString("base64")}` } });
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content }],
      response_format: { type: "json_object" },
      reasoning_effort: config.reasoningEffort,
      max_completion_tokens: maxTokens,
    }),
  });
  const d: any = await res.json();
  if (!res.ok) throw new DesignError("http", `OpenAI ${res.status}: ${d?.error?.message ?? "error"}`);
  const choice = d.choices?.[0];
  if (choice?.finish_reason === "length") throw new DesignError("too_long", "Hit max tokens");
  if (choice?.message?.refusal) throw new DesignError("refused", choice.message.refusal);
  return { text: choice?.message?.content ?? "", usage: { input: d.usage?.prompt_tokens ?? 0, output: d.usage?.completion_tokens ?? 0 } };
}

async function callAnthropic(model: string, prompt: string, image: Buffer | undefined, maxTokens: number) {
  const key = process.env.ANTHROPIC_API_KEY ?? readAnthropicKey();
  if (!key) throw new DesignError("no_key", "No Anthropic key");
  const client = new Anthropic({ apiKey: key, timeout: TIMEOUT_MS });
  const content: Anthropic.Beta.BetaContentBlockParam[] = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: "image/png", data: image.toString("base64") } });
  content.push({ type: "text", text: prompt });
  // Streamed because max_tokens this high needs it; finalMessage() collects the whole reply.
  // Low effort keeps Haiku designs cheap and quick; reviews (Sonnet) get a bit more thought.
  // Sonnet also gets the server-side refusal fallback ("default" routing), so a false-positive
  // safety decline is re-run on another model instead of failing the build.
  const sonnet = model.includes("sonnet");
  const msg = await client.beta.messages.stream({
    model,
    max_tokens: maxTokens,
    output_config: { effort: model.includes("haiku") ? "low" : "medium" },
    messages: [{ role: "user", content }],
    ...(sonnet ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
  }).finalMessage();
  if (msg.stop_reason === "max_tokens") throw new DesignError("too_long", "Hit max tokens");
  if (msg.stop_reason === "refusal") throw new DesignError("refused", msg.stop_details?.category ?? "Refused");
  const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return { text, usage: { input: msg.usage.input_tokens, output: msg.usage.output_tokens } };
}

/** Anthropic keys look like sk-ant-...; the file may hold notes around it. */
function readAnthropicKey() {
  if (!existsSync(config.anthropicKeyFile)) return null;
  return readFileSync(config.anthropicKeyFile, "utf8").match(/(sk-ant-[A-Za-z0-9_-]{20,})/)?.[1] ?? null;
}

/** Which model a call runs on, and the design's budget it spends from. */
export interface CallOpts { model?: string; budget?: Budget }

/** A deliberately high guess at a prompt's input tokens (about 4 characters a token in practice), plus an image. */
export const estimateInputTokens = (prompt: string, hasImage: boolean) => Math.ceil(prompt.length / 3) + (hasImage ? 1600 : 0);

async function ask(kind: "build" | "improve" | "detailed", prompt: string, image?: Buffer, call: CallOpts = {}): Promise<Design> {
  const model = call.model ?? config.models[config.provider][kind];
  const maxTokens = call.budget ? call.budget.capFor(model, estimateInputTokens(prompt, !!image)) : 24000;
  if (maxTokens === 0) throw new DesignError("budget", "Not enough budget left for this call");
  const t0 = Date.now();
  const { text, usage } = await (model.startsWith("claude-") ? callAnthropic : callOpenAI)(model, prompt, image, maxTokens).catch((e) => {
    if (e instanceof DesignError) throw e;
    throw new DesignError("http", e?.name === "TimeoutError" ? "Design timed out" : String(e?.message ?? e));
  });
  call.budget?.spend(costUSD(model, usage)); // paid for, even if the reply turns out unusable
  if (!text.trim()) throw new DesignError("empty", "Empty reply");
  const j = parseJSON(text);
  if (!j || !Array.isArray(j.ops)) throw new DesignError("invalid_json", "Reply had no ops array");
  return { blueprint: j, model, usage, ms: Date.now() - t0 };
}

/**
 * The furnishing pass (detailed and masterpiece tiers): given the shell and where its floors are, return only
 * furniture and decor ops to append.
 */
export function furnishPrompt(want: string, shell: Blueprint, floors: string, hasImage: boolean, lim: Limits = LIMITS) {
  return `You are "Blockwright", a Minecraft build bot, doing the interior pass for "!build ${want}".${hasImage ? " The attached image shows the build from two angles and, on the right, cut away a few layers up so the ground floor shows." : ""}

The shell is designed. Your job: furnish and decorate it so every room has a purpose and feels lived in, without changing the structure.

The shell's blueprint:
${JSON.stringify(shell).slice(0, 60000)}

Interior floor space found in it (y = the first air layer above each floor):
${floors || "(none found: if the build has rooms, find them from the blueprint)"}

${OPS_SPEC}

${KITS_SPEC}

Block ids (use only these):
${catalog()}

Rules for this pass:
- Only add: furniture kits, carpets, lamps and chandeliers, flower pots, barrels, chests, bookshelves, crafting tables, doors where an entrance has none, trapdoor shutters, window boxes, small details. Never place blocks inside walls, floors or roofs, and never carve them.
- Every room gets a purpose that fits "${want}" and enough furniture to read from a screenshot: seating, a table or work surface, storage, a rug, and light. Bedrooms get beds and nightstands; kitchens a kitchen counter; halls a long table or throne.
- Keep a 2-wide walkable path through each room, from its door to its stairs. Keep everything inside the area: x and z from -${lim.xz} to ${lim.xz}, y from ${lim.yMin} to ${lim.y}.
- Add a few outside details by the entrance too: lanterns on fence posts, flower pots, a bench.

Reply with only a JSON object: {"details": [2 to 4 interior highlights], "ops": [...]}`;
}

export const furnish = (want: string, shell: Blueprint, floors: string, image?: Buffer, lim: Limits = LIMITS, call?: CallOpts) =>
  ask("detailed", furnishPrompt(want, shell, floors, !!image, lim), image, call);

/** A revision on the detailed model (the studio's detailed and masterpiece tiers). */
export const improveDetailed = (want: string, prev: Blueprint, note = "", image?: Buffer, lim: Limits = LIMITS, terrain = "", call?: CallOpts) =>
  ask("detailed", improvePrompt(want, prev, note, !!image, lim, terrain), image, call);

/** The masterpiece review pass runs on the detailed model. */
export const review = (want: string, prev: Blueprint, image?: Buffer, lim: Limits = LIMITS, terrain = "", call?: CallOpts) =>
  ask("detailed", improvePrompt(want, prev, "", !!image, lim, terrain), image, call);

export const design = (want: string, feedback = "", lim: Limits = LIMITS, terrain = "", call?: CallOpts) =>
  ask("build", designPrompt(want, feedback, lim, terrain), undefined, call);

export const improve = (want: string, prev: Blueprint, note = "", image?: Buffer, lim: Limits = LIMITS, terrain = "", call?: CallOpts) =>
  ask("improve", improvePrompt(want, prev, note, !!image, lim, terrain), image, call);

/** Rough dollar cost of a design, for logs. */
export function costUSD(model: string, u: { input: number; output: number }) {
  const [i, o] = rates(model);
  return (u.input * i + u.output * o) / 1e6;
}

/** Dollars per million input and output tokens. */
export function rates(model: string): [number, number] {
  const price: Record<string, [number, number]> = {
    "gpt-5.4-mini": [0.75, 4.5], "gpt-5.4-nano": [0.2, 1.25],
    "gpt-6-luna": [0.1, 0.5], "gpt-6-sol": [2, 10], "gpt-6-astra": [10, 50], // third-party listings, Oct 2026
    "claude-haiku-5-5": [0.1, 0.5], "claude-sonnet-5-5": [2, 10], "claude-opus-5-5": [4, 20],
  };
  return price[model] ?? [0, 0];
}
