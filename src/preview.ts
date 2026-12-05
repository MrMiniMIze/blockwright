// The approval page: before anything is placed, the player who asked gets a private link to a 3D preview
// of the design and decides there (or in chat): build it, ask for changes, or cancel.
// Each build gets an unguessable token; the link only goes to that player, and in-game decisions are only
// taken from them. The server listens on localhost by default (see config.preview).
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { color, kindOf, label, mcId, type BlockId } from "./blocks.js";
import { AIR, type OpsResult } from "./blueprint.js";
import { gridBoxes, type Box } from "./commands.js";
import { readFileSync } from "node:fs";
import { PREVIEW_HTML } from "./preview-page.js";
import { fromRoot } from "./root.js";

/** The shared 3D viewer module (web/viewer.js), served next to the page. */
export const VIEWER_JS = readFileSync(fromRoot("web", "viewer.js"), "utf8");

export type Decision = { action: "approve" | "reject" | "changes"; note?: string } | { action: "timeout" };
export type Status = "pending" | "revising" | "building" | "done" | "rejected" | "expired";

/** What the page shows. Coordinates are the build's own: x/z centered on 0, front toward +z, y=1 on the ground. */
export interface PreviewData {
  player: string;
  want: string;
  name: string;
  brief?: string;
  details?: string[];
  stats: { width: number; depth: number; height: number; blocks: number; commands: number; seconds: number; cost: number };
  palette: PaletteEntry[];
  blocks?: number[]; // x, y, z, palette index, state, ... (small builds: one shape each)
  boxes?: number[]; // x1, y1, z1, x2, y2, z2, palette index, state, ... (big builds: merged boxes)
  tier?: string;
  terrain: { xs: number[]; zs: number[]; h: number[][]; water: boolean[][] } | null;
  r: number;
}

interface Item {
  data: PreviewData;
  version: number;
  status: Status;
  message: string;
  waiter?: (d: Decision) => void;
  created: number;
}

const SEE_THROUGH: Partial<Record<BlockId, number>> = { glass: 0.35, water: 0.55, ice: 0.75, leaves: 0.92 };

/**
 * The 3D viewer's geometry for a build: one shape per block for normal builds, merged boxes (plus supports) for
 * huge ones, with the palette and the terrain.
 */
export function viewerGeometry(ops: OpsResult, opts: { supports?: Box[]; terrain?: PreviewData["terrain"]; r: number }) {
  const supports = opts.supports ?? [];
  const ids = [...new Set<BlockId>([...ops.blocks.map((x) => x.t), ...supports.map((x) => x.t as BlockId)])];
  const pi = new Map(ids.map((id, i) => [id, i]));
  const small = ops.blocks.length <= 60_000;
  return {
    palette: ids.map(paletteEntry),
    ...(small
      ? { blocks: ops.blocks.flatMap((x) => [x.x, x.y, x.z, pi.get(x.t)!, x.s ?? 0]) }
      : { boxes: [...gridBoxes(ops.grid, (c) => c !== AIR), ...supports].flatMap((x) => [x.x1, x.y1, x.z1, x.x2, x.y2, x.z2, pi.get(x.t as BlockId)!, x.s ?? 0]) }),
    terrain: opts.terrain ?? null,
    r: opts.r,
  };
}

/** How the viewer draws a block: its color and opacity, shape kind, surface texture, and whether it gives off light. */
export interface PaletteEntry {
  id: string; label: string; color: string; alpha: number; kind: string;
  pattern: Pattern; // procedural texture (same names and rules as src/render.ts)
  glow: boolean; // a light source: drawn emissive with a halo
  dark: boolean; // nether bricks (dark mortar) and mossy stone/cobble (moss patches)
}

export type Pattern = "flat" | "fine" | "wool" | "brick" | "stonebrick" | "tiles" | "planks" | "log" | "leaves" | "cobble"
  | "glass" | "water" | "hay" | "books";

const WOODS = /(oak|spruce|birch|jungle|acacia|mangrove|cherry|bamboo|crimson|warped|pale)/;

/** The texture a block gets, guessed from its Minecraft id the same way render.ts does. */
export function patternOf(t: BlockId): Pattern {
  const id = mcId(t).replace(/^minecraft:/, "").replace(/\[.*$/, "");
  if (id === "water") return "water";
  if (id.includes("glass") || id === "ice" || id === "packed_ice" || id === "blue_ice") return "glass";
  if (id.includes("leaves") || id.includes("azalea") && !id.includes("potted") || id === "moss_block") return "leaves";
  if (id.includes("bookshelf")) return "books";
  if (/_log$|_wood$|_stem$|_hyphae$|^stripped_/.test(id)) return "log";
  if (id === "hay_block") return "hay";
  if (id.includes("cobble") || id.includes("mossy")) return "cobble";
  if (/^bricks$|^brick_|^nether_brick|^red_nether_brick|^mud_brick/.test(id)) return "brick";
  if (id.includes("tile")) return "tiles";
  if (id.includes("brick")) return "stonebrick";
  if (WOODS.test(id) && /planks|stairs|slab|fence|door|trapdoor|sign|pressure_plate/.test(id) || /barrel|crafting_table|chest|composter|lectern/.test(id)) return "planks";
  if (id.includes("wool") || id.includes("carpet") || id.endsWith("_bed")) return "wool";
  if (/concrete$|quartz|smooth|polished|cut_|_block$|copper|iron|gold|lantern|glowstone|froglight|shroomlight/.test(id) && !id.includes("powder")) return "flat";
  return "fine";
}

/** Blocks that give off light (same list as render.ts). */
export const glowsOf = (t: BlockId) => /glowstone|sea_lantern|lantern|torch|candle|shroomlight|froglight|magma|campfire|redstone_lamp|jack_o_lantern|lava|end_rod/.test(mcId(t));

export function paletteEntry(id: BlockId): PaletteEntry {
  const pane = kindOf(id) === "thin" && /glass/.test(mcId(id));
  const alpha = SEE_THROUGH[id] ?? (/leaves/.test(id) ? 0.92 : /glass/.test(id) && kindOf(id) === "full" ? 0.35 : pane ? 0.55 : 1);
  return { id, label: label(id), color: color(id), alpha, kind: kindOf(id), pattern: patternOf(id), glow: glowsOf(id), dark: /nether_brick|mossy/.test(mcId(id)) };
}

export class PreviewServer {
  private items = new Map<string, Item>();
  private server?: ReturnType<typeof createServer>;
  private sweep?: NodeJS.Timeout;

  constructor(private port: number, private host: string, private baseUrl: string) {}

  start() {
    const server = createServer((req, res) => this.route(req, res).catch((e) => { console.error("preview:", e); send(res, 500, "text/plain", "error"); }));
    server.on("error", (e) => console.error(`preview server: ${e.message}`));
    server.listen(this.port, this.host);
    this.server = server;
    // Forget decided previews after an hour.
    this.sweep = setInterval(() => {
      for (const [t, it] of this.items) if (it.status !== "pending" && it.status !== "revising" && Date.now() - it.created > 3600_000) this.items.delete(t);
    }, 600_000);
    this.sweep.unref();
  }

  stop() {
    clearInterval(this.sweep);
    this.server?.closeAllConnections();
    this.server?.close();
  }

  /** A new preview; returns its private URL. */
  open(data: PreviewData) {
    const token = randomBytes(18).toString("base64url");
    this.items.set(token, { data, version: 1, status: "pending", message: "Waiting for you", created: Date.now() });
    return { token, url: `${this.baseUrl.replace(/\/$/, "")}/p/${token}` };
  }

  /** Replace the design (after a revision) or just the status line. */
  update(token: string, patch: { data?: PreviewData; status?: Status; message?: string }) {
    const it = this.items.get(token);
    if (!it) return;
    if (patch.data) { it.data = patch.data; it.version++; }
    if (patch.status) it.status = patch.status;
    if (patch.message !== undefined) it.message = patch.message;
  }

  /** Wait for the player's decision (from the page or from chat via decide()). */
  wait(token: string, timeoutMs: number): Promise<Decision> {
    const it = this.items.get(token);
    if (!it) return Promise.resolve({ action: "timeout" });
    return new Promise((resolve) => {
      const timer = setTimeout(() => { it.waiter = undefined; resolve({ action: "timeout" }); }, timeoutMs);
      it.waiter = (d) => { clearTimeout(timer); it.waiter = undefined; resolve(d); };
    });
  }

  /** Deliver a decision. Returns false if nothing is waiting for one. */
  decide(token: string, d: Decision) {
    const it = this.items.get(token);
    if (!it?.waiter || it.status !== "pending") return false;
    it.waiter(d);
    return true;
  }

  private async route(req: IncomingMessage, res: ServerResponse) {
    if (req.url === "/viewer.js") return send(res, 200, "text/javascript; charset=utf-8", VIEWER_JS);
    const m = (req.url ?? "").match(/^\/p\/([A-Za-z0-9_-]{24})(\/data|\/status|\/decide)?(\?.*)?$/);
    const it = m && this.items.get(m[1]);
    if (!m || !it) return send(res, 404, "text/plain", "This preview doesn't exist or has expired.");
    const [, token, sub] = m;
    if (!sub && req.method === "GET") return send(res, 200, "text/html; charset=utf-8", PREVIEW_HTML);
    if (sub === "/data" && req.method === "GET") return send(res, 200, "application/json", JSON.stringify({ ...it.data, version: it.version }));
    if (sub === "/status" && req.method === "GET") return send(res, 200, "application/json", JSON.stringify({ version: it.version, status: it.status, message: it.message }));
    if (sub === "/decide" && req.method === "POST") {
      const body = await readBody(req, 2000);
      let d: { action?: string; note?: string } = {};
      try { d = JSON.parse(body); } catch {}
      const note = String(d.note ?? "").trim().slice(0, 300);
      const ok = d.action === "approve" || d.action === "reject" || (d.action === "changes" && note)
        ? this.decide(token, d.action === "changes" ? { action: "changes", note } : { action: d.action as "approve" | "reject" })
        : false;
      return send(res, ok ? 200 : 409, "application/json", JSON.stringify({ ok }));
    }
    send(res, 405, "text/plain", "not allowed");
  }
}

function send(res: ServerResponse, status: number, type: string, body: string) {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
  res.end(body);
}

function readBody(req: IncomingMessage, max: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let s = "";
    req.on("data", (d) => { s += d; if (s.length > max) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => resolve(s));
    req.on("error", reject);
  });
}
