// Test helpers: a Console wired to a fake server, so placer/site logic runs without exaroton.
import { Console } from "./console.js";

export type Reply = (cmd: string) => string | null;

/**
 * A Console wired to a fake server. Like exaroton, each command is echoed right away and the reply comes
 * a moment later. `reply` returns the server's answer for a command (null = no reply).
 */
export function fakeConsole(reply: Reply = () => null) {
  const sent: string[] = [];
  let c: Console;
  const server = {
    executeCommand: async (cmd: string) => {
      sent.push(cmd);
      setImmediate(() => {
        (c as any).onLine(cmd);
        const r = reply(cmd);
        if (r !== null) setImmediate(() => (c as any).onLine(`[05:00:00] [Server thread/INFO]: ${r}`));
      });
    },
  };
  c = new (Console as any)(server);
  return { c, sent, line: (l: string) => (c as any).onLine(l) };
}

/** The answer a healthy 1.21 server gives to each command the placer uses. */
export const healthy: Reply = (cmd) => {
  const loaded = cmd.match(/^execute if loaded (-?\d+) 0 (-?\d+) run forceload query/);
  if (loaded) return `Chunk at [${+loaded[1] >> 4}, ${+loaded[2] >> 4}] in minecraft:overworld is marked for force loading`;
  return cmd.startsWith("clone") ? "Successfully cloned 1 block(s)"
  : cmd.startsWith("time query") ? "The time is 1234"
  : cmd.startsWith("forceload") ? "Marked 4 chunks in minecraft:overworld to be force loaded"
  : cmd.startsWith("fill") ? "Successfully filled 1 block(s)"
  : cmd.startsWith("execute if block") ? "Test passed"
  : cmd.startsWith("setblock") ? "Changed the block at 0, 0, 0"
  : null;
};

const f6 = (n: number) => n.toFixed(6);

/**
 * A fake world for site tests: ground height and water per column, and a player standing somewhere.
 * Answers the probes site.ts sends (teleporting the probe marker) the way a real server does.
 */
export function fakeWorld(ground: (x: number, z: number) => number, water: (x: number, z: number) => boolean,
  player: { pos: [number, number, number]; yaw: number; pitch: number }): Reply {
  return (cmd) => {
    let m;
    if ((m = cmd.match(/^data get entity \w+ Pos$/))) return `Chris has the following entity data: [${player.pos.map((v) => `${v}d`).join(", ")}]`;
    if ((m = cmd.match(/^data get entity \w+ Rotation$/))) return `Chris has the following entity data: [${player.yaw}f, ${player.pitch}f]`;
    if (/summon minecraft:marker/.test(cmd)) return "Summoned new Marker";
    if ((m = cmd.match(/^execute positioned (-?\d+) (-?\d+) (-?\d+) (if|unless) block ~ ~ ~ #minecraft:air run tp/))) {
      const [x, y, z] = [+m[1], +m[2], +m[3]];
      const solid = y <= ground(x, z);
      if (solid !== (m[4] === "unless")) return null;
      return `Teleported Marker to ${f6(x + (solid ? 0.5 : 0.25))}, ${f6(y)}, ${f6(z + 0.5)}`;
    }
    if ((m = cmd.match(/^execute positioned (-?\d+) 0 (-?\d+) positioned over motion_blocking_no_leaves (positioned ~ ~-1 ~ (if|unless) block ~ ~ ~ minecraft:water )?run tp/))) {
      const [x, z] = [+m[1], +m[2]];
      if (m[3]) {
        if (water(x, z) !== (m[4] === "if")) return null;
        return `Teleported Marker to ${f6(x + (water(x, z) ? 0.75 : 0.25))}, ${f6(ground(x, z))}, ${f6(z + 0.5)}`;
      }
      return `Teleported Marker to ${f6(x + 0.5)}, ${f6(ground(x, z) + 1)}, ${f6(z + 0.5)}`;
    }
    return healthy(cmd);
  };
}

