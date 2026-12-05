// Per-model pricing: every (model, tier) price keeps at least 3x margin over the worst-case API cost.
import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "./config.js";
import { basePrice, budgetUSD, CALLS, creditFloorUSD, priceTable, sizeMultiplier } from "./pricing.js";
import { TIERS } from "./pipeline.js";

test("the credit floor is what the cheapest pack keeps per credit after Stripe's fee", () => {
  assert.ok(Math.abs(creditFloorUSD() - 0.059) < 1e-9, String(creditFloorUSD()));
});

test("price table from the worst measured call per model", () => {
  assert.deepEqual(priceTable(), {
    "gpt-6-luna": { fast: 1, detailed: 1, masterpiece: 2 },
    "gpt-6-sol": { fast: 9, detailed: 14, masterpiece: 18 },
    "gpt-6-astra": { fast: 31, detailed: 46, masterpiece: 62 },
  });
});

test("every price covers 3x the worst case, and the budget is a third of what we keep", () => {
  for (const m of config.studio.models) for (const t of TIERS) {
    const kept = basePrice(m.id, t) * creditFloorUSD();
    assert.ok(kept >= 3 * m.worstCallUSD * 1.5 * CALLS[t] - 1e-12, `${m.id} ${t}`);
    assert.ok(budgetUSD(m.id, t) * 3 <= kept + 1e-12, `${m.id} ${t} budget`);
  }
});

test("size multiplier, unknown models, and exact prices don't round up a credit", () => {
  assert.deepEqual([sizeMultiplier(15), sizeMultiplier(16), sizeMultiplier(32), sizeMultiplier(33)], [1, 2, 2, 4]);
  assert.throws(() => basePrice("gpt-9", "fast"));
  config.studio.models.push({ id: "t", label: "T", worstCallUSD: (0.059 * 2) / 9 }); // fast is exactly 2
  try { assert.equal(basePrice("t", "fast"), 2); } finally { config.studio.models.pop(); }
});
