// The spending budget: each model call's output cap is what's left of the design's budget.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Budget } from "./budget.js";
import { costUSD, estimateInputTokens, rates } from "./designer.js";
import { budgetUSD } from "./pricing.js";

test("a call's cap is what the rest of the budget buys, up to 24000 tokens", () => {
  assert.equal(new Budget(0.02).capFor("gpt-6-luna", 8000), 24000);
  assert.ok(Math.abs(new Budget(0.177).capFor("gpt-6-sol", 8000) - 16100) <= 1);
  const b = new Budget(0.177);
  b.spend(0.17);
  assert.equal(b.capFor("gpt-6-sol", 8000), 0, "under 3000 tokens isn't a useful call");
  assert.equal(Budget.unlimited().capFor("gpt-6-astra", 1e6), 24000);
});

test("input estimate, rates and cost", () => {
  assert.equal(estimateInputTokens("x".repeat(3000), true), 2600);
  assert.deepEqual(rates("gpt-6-sol"), [2, 10]);
  assert.equal(costUSD("gpt-6-sol", { input: 1e6, output: 0 }), 2);
});

test("the cheapest design's first pass still runs with a huge prompt", () => {
  const b = new Budget(budgetUSD("gpt-6-luna", "fast"));
  assert.ok(b.capFor("gpt-6-luna", estimateInputTokens("x".repeat(180000), true)) > 0);
});
