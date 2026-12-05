import { homedir } from "node:os";
import { join } from "node:path";

export const config = {
  // Which exaroton server to talk to. Never defaulted: changing a world must be a deliberate choice.
  serverId: process.env.EXAROTON_SERVER_ID ?? "",
  apiKeyFile: process.env.EXAROTON_API_KEY_FILE ?? join(homedir(), ".claude", "exaroton-api-key.txt"),

  // Who designs builds. "openai" until there's a Claude key; then switch to "anthropic".
  provider: (process.env.ARCHITECT_PROVIDER ?? "openai") as "openai" | "anthropic",
  models: {
    // detailed: the furnishing and review passes of the detailed and masterpiece tiers.
    anthropic: { build: "claude-haiku-5-5", improve: "claude-sonnet-5-5", detailed: "claude-sonnet-5-5" },
    // gpt-6-luna ($0.10 / $0.50 per M tokens) beat gpt-5.4-mini ($0.75 / $4.50) on data/bench/v8-*.png at 1/7 the
    // cost (~0.1 cents a design), but takes 13-25 s instead of 7-11 s. Override per run with ARCHITECT_MODEL_*.
    openai: {
      build: process.env.ARCHITECT_MODEL_BUILD ?? "gpt-6-luna",
      improve: process.env.ARCHITECT_MODEL_IMPROVE ?? "gpt-6-luna",
      detailed: process.env.ARCHITECT_MODEL_DETAILED ?? "gpt-6-sol", // bench v8: sol furnishes and details far better
    },
  },
  // OpenAI reasoning effort for designs: "low" is cheapest; "medium" plans better shapes for ~2x the tokens.
  reasoningEffort: (process.env.ARCHITECT_EFFORT ?? "low") as "low" | "medium" | "high",
  // Render-and-review rounds before placing (README "quality loop"). Each adds ~1 cent and ~8 s.
  reviewRounds: Number(process.env.ARCHITECT_REVIEW ?? 0),
  // Spending cap: model calls allowed per rolling hour (all players combined). ~1 cent each at low effort.
  maxDesignsPerHour: Number(process.env.ARCHITECT_MAX_PER_HOUR ?? 40),
  openaiKeyFile: join(homedir(), ".claude", "openai-api-key.txt"),
  anthropicKeyFile: join(homedir(), ".claude", "anthropic-api-key.txt"),

  placing: {
    // How builds go up by default; players change it with !speed. See speedPlan() in bot.ts.
    speed: (process.env.ARCHITECT_SPEED ?? "normal") as "slow" | "normal" | "fast",
    mode: (process.env.ARCHITECT_PLACE_MODE ?? "layers") as "blocks" | "layers" | "boxes", // for scripts
    seconds: Number(process.env.ARCHITECT_BUILD_SECONDS ?? 30), // for scripts
    minDelayMs: 15,
  },
  // The approval page: every build is previewed for the player who asked before anything is placed.
  preview: {
    enabled: process.env.ARCHITECT_APPROVAL !== "off",
    port: Number(process.env.ARCHITECT_PREVIEW_PORT ?? 8765),
    host: process.env.ARCHITECT_PREVIEW_HOST ?? "127.0.0.1", // 0.0.0.0 to serve the LAN
    // What players' browsers open. localhost works when the player is on this machine; set a tunnel URL for others.
    url: process.env.ARCHITECT_PREVIEW_URL ?? `http://localhost:${process.env.ARCHITECT_PREVIEW_PORT ?? 8765}`,
    minutes: 10, // how long a preview waits for a decision
  },
  // Trial server mode: each player gets a plot, builds go there, and they're paid with trial builds or credits.
  trial: {
    enabled: process.env.ARCHITECT_TRIAL === "on",
    freeBuilds: Number(process.env.ARCHITECT_FREE_BUILDS ?? 3),
    plot: { size: 63, path: 7, columns: 10, origin: { x: 200, z: 200 } }, // plot i: column i % 10, row i / 10
  },
  // The web studio (src/studio): accounts, credits, payments. Prices are in credits; packs in US cents.
  studio: {
    port: Number(process.env.STUDIO_PORT ?? 8780),
    host: process.env.STUDIO_HOST ?? "127.0.0.1",
    url: process.env.STUDIO_URL ?? `http://localhost:${process.env.STUDIO_PORT ?? 8780}`,
    // Postgres (Neon) when DATABASE_URL is set: the website and the trial bot share it. Otherwise a local PGlite
    // directory (one process only). Neon's Vercel integration sets DATABASE_URL to its pooled connection.
    db: process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? process.env.STUDIO_DB ?? "data/pglite",
    starterCredits: 5,
    // Models builders can pick. Prices come from worstCallUSD (the most one model call has cost, from the bench):
    // see src/pricing.ts. Only models we have a key for.
    models: [
      { id: "gpt-6-luna", label: "GPT-6 Luna", worstCallUSD: 0.0033 },
      { id: "gpt-6-sol", label: "GPT-6 Sol", worstCallUSD: 0.057 },
      { id: "gpt-6-astra", label: "GPT-6 Astra", worstCallUSD: 0.201 },
    ] as { id: string; label: string; worstCallUSD: number }[],
    defaultModel: "gpt-6-luna",
    // Stripe's cut, taken high (2.9% + 1.5% for international cards, plus 30 cents) so the margin is on what we keep.
    stripeFee: { pct: 0.044, cents: 30 },
    packs: [
      { id: "starter", credits: 50, cents: 500, label: "Starter" },
      { id: "builder", credits: 120, cents: 1000, label: "Builder" },
      { id: "studio", credits: 400, cents: 2500, label: "Studio" },
    ],
    // Abuse and spend limits.
    maxStudioR: 64, // studio builds up to 129 wide; bigger areas are for the server
    maxConcurrent: Number(process.env.STUDIO_MAX_CONCURRENT ?? 4), // designs running at once, all users
    maxDesignsPerDay: Number(process.env.STUDIO_MAX_DESIGNS_PER_DAY ?? 500), // all users (caps API spend)
    maxFailuresPerDay: 6, // refunded failures per user before they're paused for the day
    signupsPerIpPerDay: 3,
    // Behind a proxy that sets the client address (your own reverse proxy, or Vercel, which overwrites the header).
    trustProxy: process.env.STUDIO_TRUST_PROXY === "1" || process.env.VERCEL === "1",
    stripeKey: process.env.STRIPE_SECRET_KEY ?? "",
    stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? "",
  },
  // The build zone itself (center + ground height) is picked by `npm run zone` and saved in data/zone.json.
};
