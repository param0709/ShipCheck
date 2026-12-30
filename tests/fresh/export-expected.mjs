/** Writes expected.json from the frozen truth in spec.mjs. Run once, before the freeze. */
import { writeFile } from "node:fs/promises";
import { DOCUMENTS } from "./spec.mjs";

const want = { healthy: "passed", defect: "failed", ambiguous: "unchecked", unsupported: "unchecked" };
const flipped = { healthy: "failed", defect: "passed" };
const expected = Object.fromEntries(Object.entries(DOCUMENTS).map(([site, { rules }]) => [site, rules.map((rule) => ({
  id: rule.id, truth: rule.truth, feature: rule.feature, traits: rule.traits, recoverable: rule.traits.includes("recoverable"),
  shipped: want[rule.truth], reversed: flipped[rule.truth] ?? null,
}))]));
await writeFile(new URL("./expected.json", import.meta.url), JSON.stringify(expected, null, 1) + "\n");
console.log(Object.values(expected).flat().length, "requirements written");
