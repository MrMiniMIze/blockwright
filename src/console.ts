// A live connection to the server console: send commands, and wait for the reply lines they produce.
import type { Server } from "exaroton";
import { getServer, isOnline, streamConsole } from "./exaroton.js";
import { ServerStatus } from "exaroton";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Lines the server prints when a command fails. Used to count errors during a build. */
export const ERROR_LINE = /Unknown or incomplete command|Incorrect argument|That position is not loaded|Could not set the block|Cannot place blocks outside|Too many blocks|Expected |Invalid /;

// No correlation by echo: exaroton's echo of a command can arrive after the command's own reply. Callers use
// reply patterns specific to their command instead, so a fire-and-forget command's late reply can't match.
type Waiter = { re: RegExp; resolve: (m: RegExpMatchArray) => void };

export class Console {
  private waiters: Waiter[] = [];
  private lineListeners: ((line: string) => void)[] = [];
  private keepAlive?: NodeJS.Timeout;

  private constructor(readonly server: Server) {}

  /** Connect to a server, starting it first if needed (start=true). */
  static async open(opts: { start?: boolean; log?: (line: string) => void } = {}): Promise<Console> {
    const server = await getServer();
    const c = new Console(server);
    if (!isOnline(server)) {
      if (!opts.start) throw new Error(`${server.name} is not online (status ${server.status}).`);
      await c.startServer();
    }
    await streamConsole(server, (line) => c.onLine(line), 60_000);
    server.on("status", (s: Server) => console.log(`[console] ${s.name} status ${s.status}`));
    if (opts.log) c.onAnyLine(opts.log);
    return c;
  }

  private async startServer() {
    if (this.server.status === ServerStatus.OFFLINE || this.server.status === ServerStatus.CRASHED) {
      await this.server.start();
    }
    for (let i = 0; i < 90; i++) {
      await sleep(4000);
      await this.server.get();
      if (isOnline(this.server)) return;
    }
    throw new Error(`${this.server.name} did not come online (status ${this.server.status}).`);
  }

  /** exaroton stops empty servers after a few minutes; push that back while we work. */
  holdOpen(seconds = 300) {
    const extend = () => this.server.extendStopTime(seconds).catch(() => {});
    extend();
    this.keepAlive = setInterval(extend, (seconds / 2) * 1000);
  }

  onAnyLine(fn: (line: string) => void) { this.lineListeners.push(fn); }
  offAnyLine(fn: (line: string) => void) { this.lineListeners = this.lineListeners.filter((f) => f !== fn); }

  private onLine(line: string) {
    for (const fn of this.lineListeners) fn(line);
    const i = this.waiters.findIndex((w) => w.re.test(line));
    if (i >= 0) {
      const [w] = this.waiters.splice(i, 1);
      w.resolve(line.match(w.re)!);
    }
  }

  send(cmd: string) { return this.server.executeCommand(cmd); }

  /** Fire-and-forget send that logs instead of throwing. */
  safeSend(cmd: string) { this.send(cmd).catch((e) => console.error("send failed:", cmd.slice(0, 60), e?.message ?? e)); }

  /** Wait for the next console line matching `re`. */
  waitFor(re: RegExp, timeoutMs = 5000): Promise<RegExpMatchArray | null> {
    return new Promise((resolve) => {
      const w: Waiter = { re, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) { this.waiters.splice(i, 1); resolve(null); }
      }, timeoutMs);
    });
  }

  /** Send a command and return the first reply line matching `re`, or null on timeout. */
  async ask(cmd: string, re: RegExp, timeoutMs = 5000) {
    const p = this.waitFor(re, timeoutMs);
    await this.send(cmd);
    return p;
  }

  /**
   * Send a batch of commands at once and collect every reply line matching `re`. Sequential asks take
   * ~0.36 s each; a batch takes well under a second.
   * Two exaroton limits shape this:
   * - Replies come back out of order (one can even arrive after a query sent later), so each reply must
   *   identify itself (a teleport's coordinates) or just be counted.
   * - Commands always run, but the console stream only carries ~25 lines a second (about 250 per 10 s);
   *   past that, lines are silently dropped. Keep each batch to a few dozen reply lines.
   * Waits for `expect` replies when given; otherwise until replies stop coming for a moment.
   */
  async probe(cmds: string[], re: RegExp, opts: { expect?: number; timeoutMs?: number } = {}): Promise<RegExpMatchArray[]> {
    const out: RegExpMatchArray[] = [];
    let last = Date.now();
    const fn = (line: string) => { const m = line.match(re); if (m) { out.push(m); last = Date.now(); } };
    this.onAnyLine(fn);
    try {
      for (const cmd of cmds) this.send(cmd).catch(() => {});
      const end = Date.now() + (opts.timeoutMs ?? 10_000);
      await this.ask("time query gametime", /The time is \d+/, opts.timeoutMs ?? 10_000);
      last = Math.max(last, Date.now());
      while (Date.now() < end) {
        if (opts.expect !== undefined && out.length >= opts.expect) break;
        // Quiet for a while: done (or, with `expect`, the rest isn't coming: unloaded chunks, errors).
        if (Date.now() - last > (opts.expect !== undefined ? 2000 : 500)) break;
        await sleep(40);
      }
    } finally {
      this.offAnyLine(fn);
    }
    return out;
  }

  /**
   * Run commands that each answer with one line matching `reply`, paced under the console's line budget
   * (20 per second). Returns how many of those lines also match `ok` (compare with cmds.length).
   */
  async batch(cmds: string[], reply: RegExp, ok: RegExp = reply, size = 20): Promise<number> {
    let n = 0;
    for (let i = 0; i < cmds.length; i += size) {
      const t0 = Date.now();
      const part = cmds.slice(i, i + size);
      n += (await this.probe(part, reply, { expect: part.length })).filter((m) => ok.test(m[0])).length;
      if (i + size < cmds.length) await sleep(Math.max(0, 1000 - (Date.now() - t0)));
    }
    return n;
  }

  close() {
    clearInterval(this.keepAlive);
    this.server.unsubscribe();
  }
}
