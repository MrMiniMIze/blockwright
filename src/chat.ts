export interface ChatMessage {
  player: string;
  text: string;
}

/**
 * Turn one console line into a chat message, or null if it isn't player chat.
 *
 * Vanilla 1.21 console lines look like:
 *   [00:31:02] [Server thread/INFO]: <Chris> /build a lighthouse
 *   [00:31:02] [Server thread/INFO]: [Not Secure] <Chris> hello
 *   [00:31:05] [Server thread/INFO]: [Rcon] Building...      <- our own /say echo, not a player
 *   [00:31:09] [Server thread/INFO]: Chris joined the game   <- not chat
 */
export function parseChatLine(line: string): ChatMessage | null {
  // Anchored right after the log prefix, so "<Steve>" typed inside a message can't impersonate Steve.
  const m = line.match(/\]: (?:\[Not Secure\] )?<([A-Za-z0-9_]{3,16})> (.*)$/);
  return m ? { player: m[1], text: m[2].trim() } : null;
}

/**
 * A request forwarded by the ArchitectBridge Paper plugin (plugin/), turned into the same "!verb text" form
 * players type in chat:  [12:00:00 INFO]: [ArchitectBridge] request Chris build a lighthouse
 */
export function parsePluginLine(line: string): ChatMessage | null {
  // Anchored to the log prefix at the start of the line, so chat text can't fake it.
  const m = line.match(/^(?:\[[^\]]+\] )*\[[^\]]+\]: \[ArchitectBridge\] request ([A-Za-z0-9_]{3,16}) (build|improve|undo|stop|stage|speed|plot|link|approve|reject)(?: (.*))?$/);
  return m ? { player: m[1], text: `!${m[2]}${m[3] ? " " + m[3].trim() : ""}` } : null;
}

export type Command =
  | { kind: "build"; want: string }
  | { kind: "improve"; note: string }
  | { kind: "undo" }
  | { kind: "stop" }
  | { kind: "stage"; look: string }
  | { kind: "speed"; speed: string }
  | { kind: "plot" }
  | { kind: "link"; code: string }
  | { kind: "approve" }
  | { kind: "reject" }
  | { kind: "help" };

/** "!build a lighthouse" -> { kind: "build", want: "a lighthouse" }. Plain chat returns null. */
export function parseCommand(text: string): Command | null {
  const m = text.match(/^!(\w+)\s*(.*)$/s);
  if (!m) return null;
  const [, name, rest] = m;
  switch (name.toLowerCase()) {
    case "build": return { kind: "build", want: rest.trim() };
    case "improve": return { kind: "improve", note: rest.trim() };
    case "undo": return { kind: "undo" };
    case "stop": case "cancel": return { kind: "stop" };
    case "stage": return { kind: "stage", look: rest.trim().toLowerCase() || "golden" };
    case "speed": return { kind: "speed", speed: rest.trim().toLowerCase() };
    case "plot": return { kind: "plot" };
    case "link": return { kind: "link", code: rest.trim() };
    case "approve": case "yes": return { kind: "approve" };
    case "reject": case "no": return { kind: "reject" };
    case "help": case "architect": return { kind: "help" };
    default: return null;
  }
}

/** Default build area: 31x31, 45 tall. */
export const DEFAULT_AREA = { r: 15, h: 45 };
export const MAX_AREA = { r: 256, h: 160 };

export interface BuildRequest {
  want: string; // what to build, with coordinates taken out
  r: number; // half-width of the build area (31x31 -> 15)
  h: number; // height limit
  at?: { x: number; y?: number; z: number }; // "at 100 70 -200" or "at 100 -200"
  onWater: boolean; // something meant to sit on water (ship, pier...): don't move it to the shore
  tier: "fast" | "detailed" | "masterpiece"; // a leading "detailed" or "masterpiece" asks for more passes
}

const SIZE_WORDS: [RegExp, number][] = [
  [/\b(colossal|gigantic|enormous|massive|huge|giant|mega)\b/i, 48],
  [/\b(big|large|grand)\b/i, 24],
  [/\b(tiny|little|small|mini)\b/i, 8],
];

/**
 * Pull the size and place out of a build request:
 *   "a 500 by 500 arena" -> r 250;  "a 64x64x30 castle" -> r 32, h 30;  "a huge dragon" -> r 48
 *   "a tower at 100 70 -200" -> at {x:100, y:70, z:-200}, want "a tower"
 */
export function parseRequest(text: string): BuildRequest {
  let want = text.trim();
  let tier: BuildRequest["tier"] = "fast";
  const t = want.match(/^(fast|quick|detailed|detail|masterpiece|hero)\b[:,]?\s*/i);
  if (t) {
    const w = t[1].toLowerCase();
    tier = w === "detailed" || w === "detail" ? "detailed" : w === "masterpiece" || w === "hero" ? "masterpiece" : "fast";
    want = want.slice(t[0].length);
  }
  let at: BuildRequest["at"];
  const pos = want.match(/\s*\bat (-?\d+)(?:,?\s+(-?\d+))?,?\s+(-?\d+)\b/i);
  if (pos) {
    at = pos[2] !== undefined ? { x: +pos[1], y: +pos[2], z: +pos[3] } : { x: +pos[1], z: +pos[3] };
    want = (want.slice(0, pos.index) + want.slice(pos.index! + pos[0].length)).trim();
  }
  let r = DEFAULT_AREA.r, h = DEFAULT_AREA.h, sized = false;
  const dims = want.match(/\b(\d{1,4})\s*(?:x|by|\*|×)\s*(\d{1,4})(?:\s*(?:x|by|\*|×)\s*(\d{1,4}))?\b/i);
  if (dims) {
    r = Math.ceil((Math.max(+dims[1], +dims[2]) - 1) / 2);
    if (dims[3]) h = +dims[3];
    sized = true;
  } else {
    const wide = want.match(/\b(\d{1,4})\s*(?:blocks?\s*)?(?:wide|across|long|big)\b/i);
    if (wide) { r = Math.ceil((+wide[1] - 1) / 2); sized = true; }
  }
  const tall = want.match(/\b(\d{1,4})\s*(?:blocks?\s*)?(?:tall|high)\b/i);
  if (tall) h = +tall[1];
  if (!sized) for (const [re, size] of SIZE_WORDS) if (re.test(want)) { r = size; break; }
  // Bigger areas get more headroom, unless a height was given.
  if (!tall && !dims?.[3]) h = Math.max(h, Math.min(120, Math.round(r * 0.6)));
  r = Math.max(4, Math.min(MAX_AREA.r, r));
  h = Math.max(8, Math.min(MAX_AREA.h, h));
  const onWater = /\b(on|in|over|across|into) (the )?(water|lake|river|sea|ocean|pond)\b|\b(ship|boat|pier|dock|jetty|bridge|raft|houseboat|floating|island|lighthouse in the sea)\b/i.test(want);
  return { want, r, h, at, onWater, tier };
}
