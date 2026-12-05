// The Blockwright bot: listens to server chat for !build / !improve / !undo / !stop / !help.
//   EXAROTON_SERVER_ID=<id> npm run bot
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseChatLine, parseCommand, parsePluginLine, parseRequest, DEFAULT_AREA, type BuildRequest } from "./chat.js";
import { Console } from "./console.js";
import { gridBoxes, gridLayers, tellraw } from "./commands.js";
import { AIR, finish, Grid, limitsFor, runOps, type Blueprint, type OpsResult } from "./blueprint.js";
import type { BlockId } from "./blocks.js";
import { PreviewServer, paletteEntry, type PreviewData } from "./preview.js";
import { costUSD, friendlyError, improve } from "./designer.js";
import { designBuild, problem, type Result } from "./pipeline.js";
import { findPreset } from "./presets.js";
import { place, type Mode } from "./placer.js";
import { renderPNG } from "./render.js";
import { loadZone, type Zone } from "./world.js";
import { extentOf, forceload, lookOf, makeSite, planArea, raycast, restore, withMarker, type Area, type Site } from "./site.js";
import { describeTerrain, fitToTerrain, groundOf, heights } from "./terrain.js";
import { helpCommands, type Box } from "./commands.js";
import { config } from "./config.js";
import { openDB, type DB } from "./studio/db.js";
import { linkMinecraft } from "./studio/auth.js";
import { Plots, plotBorder, type Plot } from "./plots.js";
import { allowance, pay, refundPayment, type Payment } from "./trial.js";
import { groundY } from "./world.js";
import { mkdirs, upload } from "./files.js";

/** Tell the plot plugin (Paper servers) who owns which plot. Harmless on vanilla, where nothing reads it. */
export async function syncPlotOwners(plots: Plots) {
  await mkdirs("plugins/ArchitectBridge");
  await upload("plugins/ArchitectBridge/plots.txt", await plots.ownersFile());
}

interface Built { want: string; name: string; blueprint: Blueprint | null; r: number; h: number; ops: OpsResult; area: Area; site?: Site; cost?: number; player?: string }

/** Trial server mode: plots, and the studio database for accounts, credits and the build queue. */
export interface Trial { db: DB; plots: Plots }
type Speed = "slow" | "normal" | "fast";

/** How a build goes up for a speed setting. Big builds go through a datapack: even 3D fills one by one take minutes. */
export function speedPlan(speed: Speed, ops: OpsResult): { mode: Mode; seconds: number } {
  const big = ops.grid.r > 24;
  if (big && speed !== "slow") return { mode: "datapack", seconds: 0 };
  if (speed === "fast") return { mode: "boxes", seconds: 0 };
  if (speed === "slow") return !big && ops.blocks.length <= 4000 ? { mode: "blocks", seconds: 75 } : { mode: "layers", seconds: big ? 0 : 75 };
  return { mode: "layers", seconds: 30 };
}

/** Limits for an area: as deep as its terrain dips (to 40 below), so builds can follow the ground down. */
function limitsOf(area: Area, h: number) {
  return limitsFor(area.r, h, Math.max(-40, Math.min(1, heights(area.terrain).min - 2)));
}

const STATE_FILE = "data/state.json";
const log = (...a: unknown[]) => console.log(new Date().toLocaleTimeString(), ...a);

export class Architect {
  private busy: string | null = null;
  private cancel = false;
  private last: Built | null = null;
  private undoSite: Site | null = null; // where the last placement's snapshot can be restored
  private speed: Speed = config.placing.speed;
  private designTimes: number[] = [];
  private pending: { player: string; token: string } | null = null; // a design waiting for its player's approval

  constructor(private c: Console, private zone: Zone | null = null, private preview: PreviewServer | null = null, private trial: Trial | null = null) {
    // Pick up where the last run left off, so !undo and !improve survive a bot restart.
    try {
      const st = JSON.parse(readFileSync(STATE_FILE, "utf8"));
      const l = st.last;
      if (l?.blueprint && l.site && l.area) this.last = { ...l, ops: runOps(l.blueprint.ops, limitsOf(l.area, l.h), groundOf(l.area.terrain)) };
      this.undoSite = st.undoSite ?? null;
      if (st.speed) this.speed = st.speed;
    } catch {}
  }

  private saveState() {
    try {
      mkdirSync("data", { recursive: true });
      writeFileSync(STATE_FILE, JSON.stringify({ undoSite: this.undoSite, speed: this.speed, last: this.last && { ...this.last, ops: undefined } }));
    } catch (e) { log("couldn't save state:", e); }
  }

  // Chat output never throws: a dropped message must not take the bot down.
  say(text: string, color = "white") { return this.c.send(tellraw(text, color)).catch((e) => log("say failed:", e?.message ?? e)); }

  actionbar(text: string) { return this.c.send(`title @a actionbar ${JSON.stringify({ text, color: "gold" })}`).catch(() => {}); }

  async handle(player: string, text: string) {
    const cmd = parseCommand(text);
    if (!cmd) return;
    log(`${player}: ${text}`);
    // While a design waits for approval, its player decides: !approve, !reject/!stop, or !improve <changes>.
    const p = this.pending;
    if (p && (cmd.kind === "approve" || cmd.kind === "reject" || cmd.kind === "stop" || cmd.kind === "improve")) {
      if (player !== p.player) return this.say(`Only ${p.player} can approve or change this design.`, "gray");
      const note = cmd.kind === "improve" ? cmd.note || "Improve it however you think is best." : "";
      this.preview?.decide(p.token, cmd.kind === "approve" ? { action: "approve" } : cmd.kind === "improve" ? { action: "changes", note } : { action: "reject" });
      return;
    }
    if (cmd.kind === "approve" || cmd.kind === "reject") return this.say("Nothing is waiting for approval.", "gray");
    if (cmd.kind === "stop") {
      if (!this.busy) return this.say("Nothing is being built right now.", "gray");
      this.cancel = true;
      return this.say("Stopping.", "yellow");
    }
    if (cmd.kind === "help") {
      for (const line of helpCommands(player)) await this.c.send(line).catch((e) => log("help failed:", e?.message ?? e));
      return;
    }
    if (cmd.kind === "stage") return this.stage(cmd.look);
    if (cmd.kind === "speed") return this.setSpeed(cmd.speed);
    if (cmd.kind === "link") return this.link(player, cmd.code);
    // On the shared trial server, only the player who built something can change or remove it.
    if (this.trial && (cmd.kind === "undo" || cmd.kind === "improve") && this.last?.player && this.last.player !== player) {
      return this.say(`Only ${this.last.player} can change their build. Type !plot for your own plot.`, "gray");
    }
    if (this.busy) return this.say(`Busy with ${this.busy}. Type !stop to cancel it.`, "gray");
    if ((cmd.kind === "build" || cmd.kind === "improve") && !this.allowDesign()) {
      return this.say("I've hit my design limit for this hour. Try again a bit later.", "gray");
    }
    this.busy = cmd.kind;
    this.cancel = false;
    try {
      if (cmd.kind === "build") await this.build(player, cmd.want);
      if (cmd.kind === "improve") await this.refine(player, cmd.note);
      if (cmd.kind === "undo") await this.undo();
      if (cmd.kind === "plot") await this.goToPlot(player, true);
    } catch (e) {
      log("error", e);
      await this.say("Something broke on my end. Try again.", "red");
    } finally {
      this.busy = null;
    }
  }

  /** Rolling-hour cap on model calls, so a busy server can't run up the bill. */
  private allowDesign() {
    const hourAgo = Date.now() - 3600_000;
    this.designTimes = this.designTimes.filter((t) => t > hourAgo);
    if (this.designTimes.length >= config.maxDesignsPerHour) return false;
    this.designTimes.push(Date.now());
    return true;
  }

  /** Log every design (blueprint + render) to data/ so builds can be reviewed later. */
  private record(want: string, res: Result) {
    mkdirSync("data/renders", { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (res.ops.blocks.length < 300_000) writeFileSync(`data/renders/${stamp}.png`, renderPNG(res.ops.blocks));
    const cost = res.steps.reduce((s, x) => s + x.cost, 0);
    const { blocks, hidden, unknown, skipped, clipped } = { ...res.ops, blocks: res.ops.blocks.length };
    appendFileSync("data/builds.jsonl", JSON.stringify({ at: stamp, want, cost, blocks, hidden, unknown, skipped, clipped, steps: res.steps, blueprint: res.blueprint }) + "\n");
    log(`designed "${res.blueprint.name}" (${res.steps.map((x) => x.kind).join(" > ")}) $${cost.toFixed(4)}, ${blocks} blocks`);
  }

  private async build(player: string, text: string) {
    const req = parseRequest(text);
    if (!req.want) return this.say("Tell me what to build, like !build a ramen shop.", "gray");
    // Trial server: pay first, and build on the player's own plot, sized to fit it.
    let payment: Payment | null = null;
    if (this.trial) {
      const p = await pay(this.trial.db, player, req.tier);
      if ("error" in p) return this.say(p.error, "yellow");
      payment = p;
      const plot = await this.goToPlot(player, false);
      if (req.r > plot.r) await this.say(`Trial plots are ${2 * plot.r + 1} wide, so I'll fit it to your plot.`, "gray");
      req.r = Math.min(req.r, plot.r);
      req.at = { x: plot.center.x, z: plot.center.z };
    }
    let placed = false;
    try {
      placed = await this.buildFor(player, req);
    } finally {
      if (payment && !placed) await refundPayment(this.trial!.db, payment);
      if (payment) await this.say(placed ? `You have ${await allowance(this.trial!.db, player)}.` : "Nothing was built, so that one's on the house.", "gray");
    }
  }

  /** Design and place a parsed request. Returns true if anything was placed. */
  private async buildFor(player: string, req: BuildRequest): Promise<boolean> {
    const w = 2 * req.r + 1;
    // Where: read the player's view now, while they're still looking at the spot, and survey the land there.
    const look = await lookOf(this.c, player);
    let area: Area;
    if (look) {
      const hit = req.at ? null : await withMarker(this.c, player, () => raycast(this.c, look));
      area = await planArea(this.c, player, { look, hit, at: req.at, r: req.r, onWater: req.onWater });
    } else if (this.zone || req.at) {
      const o = req.at ? { x: req.at.x, y: req.at.y ?? this.zone?.origin.y ?? 64, z: req.at.z } : this.zone!.origin;
      area = { origin: o, rot: 0, r: req.r, terrain: null, onWater: req.onWater };
    } else { await this.say(`I can't see where ${player} is.`, "red"); return false; }
    await this.say(`On it. Designing ${req.want}${req.r > DEFAULT_AREA.r ? ` in a ${w}x${w} area` : ""}${req.tier !== "fast" ? ` (${req.tier})` : ""}.`);

    const lim = limitsOf(area, req.h);
    const ground = groundOf(area.terrain);
    let built: Built;
    try {
      const res = await designBuild(req.want, {
        model: config.studio.defaultModel, // in game every pass runs on the default model
        tier: req.tier, limits: lim, ground, terrain: area.terrain ? describeTerrain(area.terrain) : "",
        onStep: (s) => {
          if (s === "furnish") this.say("Furnishing the interior...", "gray");
          if (s === "review") this.say("Checking my design...", "gray");
        },
      });
      this.record(req.want, res);
      built = { want: req.want, name: String(res.blueprint.name ?? req.want).slice(0, 40), blueprint: res.blueprint, r: req.r, h: req.h, ops: res.ops, area, cost: res.steps.reduce((s, x) => s + x.cost, 0) };
      if (res.blueprint.brief) await this.say(String(res.blueprint.brief).slice(0, 240), "gray");
    } catch (e) {
      log("design failed:", e instanceof Error ? e.message : e);
      const preset = findPreset(req.want);
      if (!preset) { await this.say(friendlyError(e), "red"); return false; }
      await this.say(`${friendlyError(e)} Building my ${preset.name} instead.`, "yellow");
      built = { want: req.want, name: preset.name, blueprint: null, r: DEFAULT_AREA.r, h: DEFAULT_AREA.h, ops: finish(Grid.fromBlocks(preset.gen()), undefined, 0, 0, ground), area };
    }
    if (this.cancel) { await this.say("Cancelled.", "gray"); return false; }
    return this.placeBuild({ ...built, player }, player);
  }

  /** A revised version of a build (same spot, terrain and size), following the player's note. */
  private async revise(b: Built, note: string): Promise<Built> {
    if (!b.blueprint) throw new Error("this one was a stock design");
    const lim = limitsOf(b.area, b.h);
    const ground = groundOf(b.area.terrain);
    const terrain = b.area.terrain ? describeTerrain(b.area.terrain) : "";
    const image = b.ops.blocks.length < 300_000 ? renderPNG(b.ops.blocks, 600, { cutaway: true }) : undefined;
    let d = await improve(b.want, b.blueprint, note, image, lim, terrain);
    let r = runOps(d.blueprint.ops, lim, ground);
    const p = problem(r);
    if (p) {
      d = await improve(b.want, b.blueprint, `${note} ${p}`.trim(), image, lim, terrain);
      r = runOps(d.blueprint.ops, lim, ground);
    }
    const cost = costUSD(d.model, d.usage);
    this.record(b.want, { blueprint: d.blueprint, ops: r, steps: [{ kind: "review", model: d.model, ms: d.ms, cost, input: d.usage.input, output: d.usage.output, note }] });
    if (d.blueprint.critique) await this.say(String(d.blueprint.critique).slice(0, 240), "gray");
    return { ...b, name: String(d.blueprint.name ?? b.name).slice(0, 40), blueprint: d.blueprint, ops: r, site: undefined, cost: (b.cost ?? 0) + cost };
  }

  private async refine(player: string, note: string) {
    const last = this.last;
    if (!last?.blueprint || !last.site) return this.say("Build something with !build first, then !improve it.", "gray");
    let payment: Payment | null = null;
    if (this.trial) {
      const p = await pay(this.trial.db, player, "fast");
      if ("error" in p) return this.say(p.error, "yellow");
      payment = p;
    }
    await this.say(note ? `Reworking ${last.name}: ${note}.` : `Taking a critical look at ${last.name}.`);
    let placed = false;
    try {
      const next = await this.revise(last, note);
      if (this.cancel) return this.say("Cancelled.", "gray");
      // Same spot and facing; it replaces the old version once approved, so !undo goes back to before both.
      placed = await this.placeBuild(next, player, true);
    } catch (e) {
      log("improve failed:", e instanceof Error ? e.message : e);
      await this.say(friendlyError(e), "red");
    } finally {
      if (payment && !placed) await refundPayment(this.trial!.db, payment);
    }
  }

  /** What the approval page shows for a build. */
  private previewData(player: string, b: Built, supports: Box[]): PreviewData {
    const ext = extentOf(b.ops.grid);
    const { mode } = speedPlan(this.speed, b.ops);
    const solid = (c: number) => c !== AIR;
    const ids = [...new Set<BlockId>([...b.ops.blocks.map((x) => x.t), ...supports.map((x) => x.t as BlockId)])];
    const pi = new Map(ids.map((id, i) => [id, i]));
    const small = b.ops.blocks.length <= 60_000;
    const boxes = small ? [] : gridBoxes(b.ops.grid, solid);
    const carve = gridBoxes(b.ops.grid, (c) => c === AIR).length + supports.length;
    const commands = carve + (mode === "blocks" ? b.ops.blocks.length : mode === "layers" ? gridLayers(b.ops.grid, solid).flat().length : (small ? gridBoxes(b.ops.grid, solid) : boxes).length);
    const seconds = mode === "blocks" ? 85 : mode === "layers" ? 40 : mode === "boxes" ? 10 + commands * 0.03 : 20 + b.ops.blocks.length / 1e6;
    return {
      player, want: b.want, name: b.name, brief: b.blueprint?.brief ? String(b.blueprint.brief) : undefined,
      details: Array.isArray((b.blueprint as any)?.details) ? (b.blueprint as any).details.map(String).slice(0, 6) : undefined,
      stats: { width: ext.x1 - ext.x0 + 1, depth: ext.z1 - ext.z0 + 1, height: ext.top, blocks: b.ops.blocks.length, commands, seconds, cost: b.cost ?? 0 },
      palette: ids.map(paletteEntry),
      ...(small
        ? { blocks: b.ops.blocks.flatMap((x) => [x.x, x.y, x.z, pi.get(x.t)!, x.s ?? 0]), boxes: undefined }
        : { boxes: [...boxes, ...supports].flatMap((x) => [x.x1, x.y1, x.z1, x.x2, x.y2, x.z2, pi.get(x.t as BlockId)!, x.s ?? 0]) }),
      terrain: b.area.terrain, r: b.area.r,
    };
  }

  /** Private chat line to one player. */
  private tell(player: string, parts: object[]) {
    return this.c.send(`tellraw ${player} ${JSON.stringify([{ text: "[Blockwright] ", color: "gold", bold: true }, ...parts])}`).catch((e) => log("tell failed:", e?.message ?? e));
  }

  /**
   * Show the design to the player who asked and wait for their decision. Changes they ask for are designed
   * and shown again. Returns the approved build, or null if they cancelled or never answered.
   */
  private async review(player: string, b: Built): Promise<Built | null> {
    if (!this.preview) return b;
    const fitNow = () => fitToTerrain(b.ops.grid, groundOf(b.area.terrain)).supports;
    const { token, url } = this.preview.open(this.previewData(player, b, fitNow()));
    const link = (verb: string) => this.tell(player, [
      { text: `${verb} `, color: "white", bold: false },
      { text: "[Open preview]", color: "aqua", underlined: true, bold: false, click_event: { action: "open_url", url }, hover_event: { action: "show_text", value: url } },
      { text: "  ", bold: false },
      { text: "[Build it]", color: "green", bold: false, click_event: { action: "suggest_command", command: "!approve" }, hover_event: { action: "show_text", value: "Type !approve" } },
      { text: " ", bold: false },
      { text: "[Cancel]", color: "red", bold: false, click_event: { action: "suggest_command", command: "!reject" }, hover_event: { action: "show_text", value: "Type !reject" } },
      { text: "  or !improve <changes>", color: "gray", bold: false },
    ]);
    await link(`${b.name} is ready for you to check.`);
    await this.c.send(`tellraw @a[name=!${player}] ${JSON.stringify([{ text: "[Blockwright] ", color: "gold", bold: true }, { text: `${b.name} is waiting for ${player} to approve it.`, color: "gray", bold: false }])}`).catch(() => {});
    const busy = this.busy;
    this.busy = `${player}'s design (waiting for their approval)`;
    this.pending = { player, token };
    try {
      for (;;) {
        const d = await this.preview.wait(token, config.preview.minutes * 60_000);
        if (d.action === "approve") {
          this.preview.update(token, { status: "building", message: "Approved. Building it now; watch it go up in game." });
          return b;
        }
        if (d.action === "reject" || d.action === "timeout") {
          const expired = d.action === "timeout";
          this.preview.update(token, { status: expired ? "expired" : "rejected", message: expired ? "Expired: nothing was built." : "Cancelled: nothing was built." });
          await this.say(expired ? `${b.name} wasn't approved in time, so I didn't build it.` : `Cancelled ${b.name}. Nothing was built.`, "gray");
          return null;
        }
        this.preview.update(token, { status: "revising", message: `Revising: ${d.note}` });
        if (!this.allowDesign()) {
          this.preview.update(token, { status: "pending", message: "I've hit my design limit for this hour. Build this version or cancel." });
          continue;
        }
        await this.say(`Reworking ${b.name}: ${d.note}`);
        try {
          b = await this.revise(b, d.note ?? "");
          this.preview.update(token, { data: this.previewData(player, b, fitNow()), status: "pending", message: "Updated with your changes. Waiting for you" });
          await link(`Updated ${b.name} with your changes.`);
        } catch (e) {
          log("revise failed:", e instanceof Error ? e.message : e);
          this.preview.update(token, { status: "pending", message: `${friendlyError(e)} This version is still here.` });
        }
      }
    } finally {
      this.pending = null;
      this.busy = busy;
    }
  }

  /** Preview (unless approved already), then place. Returns true if anything was placed. */
  private async placeBuild(approve: Built, player: string, replacesLast = false, approved = false): Promise<boolean> {
    const b = config.preview.enabled && !approved ? await this.review(player, approve) : approve;
    if (!b) return false;
    if (replacesLast && this.undoSite) await this.restoreSite(this.undoSite);
    // Fit to the land: carve rooms out of whatever is in the way, support short gaps underneath.
    const fit = fitToTerrain(b.ops.grid, groundOf(b.area.terrain));
    let site: Site;
    try {
      site = makeSite(b.area.origin, b.area.rot, extentOf(b.ops.grid, fit.supports), b.area.onWater);
    } catch (e) {
      await this.say(`I can't build that here: ${e instanceof Error ? e.message : e}.`, "red");
      return false;
    }
    const ext = extentOf(b.ops.grid);
    const { mode, seconds } = speedPlan(this.speed, b.ops);
    const o = site.origin;
    await this.say(`Building ${b.name} at ${o.x} ${o.y + 1} ${o.z}: ${ext.x1 - ext.x0 + 1}x${ext.z1 - ext.z0 + 1}, ${ext.top} tall.`);
    const bar = (f: number) => "█".repeat(Math.round(f * 12)) + "░".repeat(12 - Math.round(f * 12));
    const phases = { snapshot: "saving the site for !undo", placing: "building" };
    const r = await place(this.c, site, { ...b.ops, supports: fit.supports }, {
      mode, seconds,
      cancelled: () => this.cancel,
      onPhase: (p) => { this.actionbar(`${b.name}: ${phases[p]}...`); },
      onProgress: (f) => { this.actionbar(`${b.name}  ${bar(f)}  ${Math.round(f * 100)}%`); },
    });
    if (r.aborted) { log("aborted:", r.aborted); await this.say(`I couldn't safely start: ${r.aborted}`, "red"); return false; }
    this.undoSite = r.snapshot ? site : null;
    this.saveState();
    log(`placed ${r.commands} commands (${mode}, ${fit.supports.length} supports, ${fit.carved} carved) in ${r.seconds.toFixed(1)}s, ${r.errors.length} errors, check ${r.check.passed}/${r.check.checked}`);
    if (r.errors.length) log("  first errors:", r.errors.slice(0, 3));
    if (r.cancelled) { await this.say("Stopped. !undo clears what I placed.", "yellow"); return r.commands > 0; }
    this.last = { ...b, site, player };
    this.saveState();
    const time = r.seconds >= 60 ? `${Math.floor(r.seconds / 60)}m${Math.round(r.seconds % 60)}s` : `${Math.round(r.seconds)}s`;
    await this.say(`Done: ${b.name} in ${time}. !improve to refine it, !undo to remove it.`, "green");
    return true;
  }

  // ---- Trial server ------------------------------------------------------------------------------------------

  /** The player's plot (claimed and outlined on first use), with them standing at its front edge looking in. */
  private async goToPlot(player: string, announce: boolean): Promise<Plot> {
    let claimed;
    try { claimed = await this.trial!.plots.claim(player); } catch (e) {
      await this.say(`${e instanceof Error ? e.message : e} Try the website instead: ${config.studio.url}`, "yellow");
      throw e;
    }
    const { plot, fresh } = claimed;
    const { x, z } = plot.center;
    const box = { x1: x - plot.r - 6, z1: z - plot.r - 6, x2: x + plot.r + 6, z2: z + plot.r + 6, y1: 0, y2: 0 };
    await forceload(this.c, box, true);
    if (fresh) {
      const y = (await groundY(this.c, x, z)) ?? 64;
      for (const cmd of plotBorder(plot, y)) await this.c.send(cmd);
      syncPlotOwners(this.trial!.plots).catch((e) => log("couldn't sync plot owners:", e?.message ?? e));
    }
    // Stand just outside the front (south) edge, facing north into the plot.
    await this.c.send(`execute positioned ${x} 0 ${z + plot.r + 4} positioned over motion_blocking_no_leaves run tp ${player} ~ ~ ~ 180 20`);
    await new Promise((r) => setTimeout(r, 1200));
    await forceload(this.c, box, false);
    if (announce) {
      await this.say(`${player}, this is your plot (#${plot.index + 1}). Type !build anything and it goes up here. You have ${await allowance(this.trial!.db, player)}.`, "green");
    }
    return plot;
  }

  private linkTries = new Map<string, number[]>(); // failed !link attempts per player, so codes can't be guessed

  private async link(player: string, code: string) {
    if (!this.trial) return this.say("Account linking is only on the trial server.", "gray");
    if (!code) return this.say(`Get a code at ${config.studio.url} (Link Minecraft account), then type !link CODE.`, "gray");
    const recent = (this.linkTries.get(player.toLowerCase()) ?? []).filter((t) => Date.now() - t < 600_000);
    if (recent.length >= 5) return this.say("Too many wrong codes. Wait 10 minutes, then copy a fresh code from the website.", "red");
    const user = await linkMinecraft(this.trial.db, code, player);
    if (!user) {
      this.linkTries.set(player.toLowerCase(), [...recent, Date.now()]);
      return this.say("That code didn't match or has expired. Get a fresh one on the website; codes last 15 minutes and work once.", "red");
    }
    await this.say(`Linked ${player} to your Blockwright account. In-game builds now use your credits (${await allowance(this.trial.db, player)}).`, "green");
  }

  /** Builds sent from the website ("Build on my plot"): placed on the player's plot while they're online. */
  async runQueue() {
    if (!this.trial || this.busy || this.pending) return;
    const job = await this.trial.db.one(`SELECT q.id, q.version_id, u.mc_name, v.blueprint, v.name, p.r, p.h, p.prompt
      FROM build_queue q JOIN users u ON u.id = q.user_id JOIN versions v ON v.id = q.version_id JOIN projects p ON p.id = v.project_id
      WHERE q.status = 'queued' AND u.mc_name IS NOT NULL ORDER BY q.id LIMIT 1`);
    if (!job) return;
    const player = String(job.mc_name);
    if (!(await lookOf(this.c, player))) return; // not online; try again later
    const set = (status: string, message = "") => this.trial!.db.run("UPDATE build_queue SET status = $1, message = $2 WHERE id = $3", [status, message, job.id]);
    this.busy = `${player}'s design from the website`;
    this.cancel = false;
    await set("building");
    try {
      const plot = await this.goToPlot(player, false);
      if (job.r > plot.r) { await set("failed", `Too big for a ${2 * plot.r + 1}-wide trial plot.`); await this.say(`${job.name} is too big for a trial plot.`, "yellow"); return; }
      await this.say(`Building ${job.name} from the website on ${player}'s plot.`);
      const look = await lookOf(this.c, player);
      const area = await planArea(this.c, player, { look: look!, hit: null, at: plot.center, r: job.r, onWater: false });
      const ops = runOps(JSON.parse(job.blueprint).ops, limitsOf(area, job.h), groundOf(area.terrain));
      const built: Built = { want: job.prompt, name: String(job.name || job.prompt).slice(0, 40), blueprint: JSON.parse(job.blueprint), r: job.r, h: job.h, ops, area, player };
      const ok = await this.placeBuild(built, player, false, true);
      await set(ok ? "done" : "failed", ok ? "" : "Couldn't place it.");
    } catch (e) {
      log("queue job failed:", e);
      await set("failed", "Something broke while building.").catch(() => {});
    } finally {
      this.busy = null;
    }
  }


  /** Put a site back from its underground copy (loading its chunks while that happens). */
  private async restoreSite(site: Site) {
    await forceload(this.c, site.box, true);
    try { return await restore(this.c, site); } finally { await forceload(this.c, site.box, false); }
  }

  private async setSpeed(speed: string) {
    if (!speed) return this.say(`Speed is ${this.speed}. Try !speed slow (block by block), normal (layer by layer) or fast (whole walls at once).`, "gray");
    if (speed !== "slow" && speed !== "normal" && speed !== "fast") return this.say("Try !speed slow, normal or fast.", "gray");
    this.speed = speed;
    this.saveState();
    return this.say(`Speed set to ${speed}.`, "gray");
  }

  /** Lighting for recording: freeze the clock at a nice time with clear skies, or hand time back ("live"). */
  private async stage(look: string) {
    const times: Record<string, number> = { golden: 11800, dusk: 12500, day: 6000, night: 18000 };
    if (look === "live") {
      for (const cmd of ["gamerule advance_time true", "gamerule advance_weather true", "gamerule doDaylightCycle true", "gamerule doWeatherCycle true"]) await this.c.send(cmd);
      return this.say("Time and weather are running again.", "gray");
    }
    const t = times[look];
    if (t === undefined) return this.say("Try !stage golden, dusk, day, night or live.", "gray");
    // New (1.21.11+) and old gamerule names; whichever the server doesn't know just errors.
    for (const cmd of [`time set ${t}`, "weather clear", "gamerule advance_time false", "gamerule advance_weather false", "gamerule doDaylightCycle false", "gamerule doWeatherCycle false"]) await this.c.send(cmd);
    await this.say(`Scene set: ${look}, clear skies, clock frozen. !stage live to undo.`, "gray");
  }

  private async undo() {
    if (!this.undoSite) return this.say("Nothing to undo.", "gray");
    const ok = await this.restoreSite(this.undoSite);
    this.undoSite = null;
    this.saveState();
    await this.say(ok ? "Undone. The site is back how it was." : "Undo partly failed; some blocks may remain.", ok ? "green" : "red");
  }
}

async function main() {
  process.on("unhandledRejection", (e) => log("unhandled rejection:", e));
  const zone = loadZone(); // only a fallback for requests from the console, with no player to look at
  const c = await Console.open({ start: process.argv.includes("--start") });
  let preview: PreviewServer | null = null;
  if (config.preview.enabled) {
    preview = new PreviewServer(config.preview.port, config.preview.host, config.preview.url);
    preview.start();
    log(`Approval pages on ${config.preview.url} (listening on ${config.preview.host}:${config.preview.port}).`);
  }
  // Trial server: plots and accounts live in the studio's database, shared with the website.
  let trial: Trial | null = null;
  if (config.trial.enabled) {
    const db = await openDB(config.studio.db);
    trial = { db, plots: new Plots(db) };
    // The website and the bot share accounts, credits and the queue only through Postgres. PGlite is one process.
    if (db.kind !== "postgres") log(`Trial mode without DATABASE_URL: the bot keeps its own local database (${config.studio.db}), so website accounts, !link codes and "Send to my plot" won't reach it. Set DATABASE_URL to the site's Neon database to share them.`);
    syncPlotOwners(trial.plots).catch((e) => log("couldn't sync plot owners:", e?.message ?? e));
    // A build that was mid-way when the bot stopped goes back in the queue.
    await db.run("UPDATE build_queue SET status = 'queued' WHERE status = 'building'");
    log(`Trial mode: plots, ${config.trial.freeBuilds} free builds per player, accounts from ${db.kind === "postgres" ? "Postgres (DATABASE_URL)" : config.studio.db}.`);
  }
  const bot = new Architect(c, zone, preview, trial);
  if (trial) setInterval(() => bot.runQueue().catch((e) => log("queue error:", e)), 5000);
  c.onAnyLine((line) => {
    if (process.env.ARCHITECT_DEBUG) log("console:", line.slice(0, 140));
    const chat = parseChatLine(line) ?? parsePluginLine(line);
    if (chat) { bot.handle(chat.player, chat.text).catch((e) => log("handler error:", e)); return; }
    const join = line.match(/\]: ([A-Za-z0-9_]{3,16}) joined the game$/);
    if (join) c.safeSend(`tellraw ${join[1]} ${JSON.stringify([{ text: "[Blockwright] ", color: "gold", bold: true }, { text: config.trial.enabled ? "Welcome! Type !plot to get your own plot, then !build <anything>. !help for more." : "Look at a spot and type !build <anything>. !help for more.", color: "white", bold: false }])}`);
  });
  log(`Blockwright online on ${c.server.name}.`);
  await bot.say("Online. Look at a spot and type !build <anything>.", "gray");
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { log("fatal:", e?.message ?? e); process.exit(1); });
