// Credit prices per model and tier. Every price keeps at least 3x margin over the worst case: the worst measured
// model call (with a 1.5x buffer) times the most calls a tier can make, against the least we keep per credit.
import { config } from "./config.js";
import type { Tier } from "./pipeline.js";

/** Most model calls a design can make: design + retry, then furnish (detailed), then review (masterpiece). */
export const CALLS: Record<Tier, number> = { fast: 2, detailed: 3, masterpiece: 4 };
const TIER_LIST: Tier[] = ["fast", "detailed", "masterpiece"];

/** The least a credit brings in, in dollars: the cheapest pack per credit, after Stripe's fee. */
export function creditFloorUSD() {
  const { pct, cents } = config.studio.stripeFee;
  return Math.min(...config.studio.packs.map((p) => (p.cents * (1 - pct) - cents) / p.credits)) / 100;
}

const modelInfo = (id: string) => {
  const m = config.studio.models.find((x) => x.id === id);
  if (!m) throw new Error(`Unknown model ${id}`);
  return m;
};

export const isStudioModel = (id: string) => config.studio.models.some((m) => m.id === id);

/** Credits for one design, before the size multiplier. The 1e-9 keeps exact prices from rounding up. */
export function basePrice(model: string, tier: Tier) {
  const worst = modelInfo(model).worstCallUSD * 1.5 * CALLS[tier];
  return Math.max(1, Math.ceil((3 * worst) / creditFloorUSD() - 1e-9));
}

/** Bigger areas cost more (a value charge: API cost barely grows with size). x1 up to 31 wide, x2 up to 65, x4 above. */
export const sizeMultiplier = (r: number): 1 | 2 | 4 => (r <= 15 ? 1 : r <= 32 ? 2 : 4);

/** What a design may spend on model calls: a third of what its base price brings in. */
export const budgetUSD = (model: string, tier: Tier) => (basePrice(model, tier) * creditFloorUSD()) / 3;

export function priceTable(): Record<string, Record<Tier, number>> {
  return Object.fromEntries(config.studio.models.map((m) => [m.id, Object.fromEntries(TIER_LIST.map((t) => [t, basePrice(m.id, t)])) as Record<Tier, number>]));
}
