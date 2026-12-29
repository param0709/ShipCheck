import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it, beforeAll, afterAll } from "vitest";

import { createRanker, type Ranker } from "@shipcheck/intelligence";
import {
  classifyIntentSemantically,
  GENERIC_INTENTS,
  GENERIC_INTENT_MEANINGS,
  type RankFn,
} from "@shipcheck/core";

/**
 * Real-MiniLM acceptance evidence for R3 (Task 7C.2A, defect 3).
 *
 * The earlier submission's before/after showed 3/11 → 3/11: no real-world gain,
 * because the single-gloss anchor was too noisy and the C-tests proved only the
 * mechanism with a controlled ranker. Here the SHIPPED classifier runs against
 * the SHIPPED local MiniLM over a labelled dataset whose expected labels were
 * fixed before any tuning. It must beat the single-gloss baseline on supported
 * paraphrases, make no wrong-intent guess, and still refuse every ambiguous or
 * unsupported requirement.
 *
 * REAL here: the local MiniLM model and the shipped multi-exemplar classifier.
 * The "baseline" is the exact single-gloss logic shipped at a4593fc, kept inline
 * so the comparison is like-for-like.
 */

const MODEL_PATH = "models";
const haveModel = existsSync("models/all-MiniLM-L6-v2/onnx/model_quantized.onnx");

interface EvalItem {
  readonly id: string;
  readonly domain: string;
  readonly text: string;
  readonly expected: string;
}
const dataset = JSON.parse(readFileSync("tests/fixtures/intent-eval.json", "utf8")) as {
  original: EvalItem[];
  fresh: EvalItem[];
};
const items = [...dataset.original, ...dataset.fresh];
const NEGATIVES = new Set(["ambiguous", "unsupported"]);

// The single-gloss classifier shipped at a4593fc, reproduced for comparison.
async function baselineByGloss(rank: RankFn, text: string): Promise<string | null> {
  const cands = GENERIC_INTENTS.filter((i) => GENERIC_INTENT_MEANINGS[i] !== undefined);
  const ranked = [...(await rank(text, cands, (i) => GENERIC_INTENT_MEANINGS[i] ?? i))].sort(
    (a, b) => b.score - a.score,
  );
  const best = ranked[0];
  if (best === undefined || best.tied || best.score < 0.3) return null;
  const second = ranked[1];
  if (second !== undefined && best.score - second.score < 0.1) return null;
  return best.item;
}

describe.skipIf(!haveModel)("real-MiniLM intent interpretation (R3)", () => {
  let ranker: Ranker;
  let rank: RankFn;
  beforeAll(async () => {
    ranker = await createRanker({ modelPath: MODEL_PATH });
    rank = ((q, is, k) => ranker.rank(q, is, k)) as RankFn;
  }, 60_000);
  afterAll(async () => {
    await ranker.dispose();
  });

  it("the fixed-label dataset keeps the original 11 and adds 20+ fresh, independently worded examples", () => {
    expect(dataset.original).toHaveLength(11);
    expect(dataset.fresh.length).toBeGreaterThanOrEqual(20);
    // Fresh set includes both ambiguous and unsupported negatives.
    expect(dataset.fresh.some((i) => i.expected === "ambiguous")).toBe(true);
    expect(dataset.fresh.some((i) => i.expected === "unsupported")).toBe(true);
  });

  it(
    "beats the single-gloss baseline on supported paraphrases, guesses no wrong intent, and refuses every negative",
    async () => {
      let oldSupOk = 0;
      let newSupOk = 0;
      let supported = 0;
      let newSupWrong = 0;
      let newNegRefused = 0;
      let oldNegRefused = 0;
      let negatives = 0;

      for (const item of items) {
        const oldP = await baselineByGloss(rank, item.text);
        const newP = await classifyIntentSemantically(rank, item.text);
        if (NEGATIVES.has(item.expected)) {
          negatives += 1;
          if (oldP === null) oldNegRefused += 1;
          if (newP === null) newNegRefused += 1;
        } else {
          supported += 1;
          if (oldP === item.expected) oldSupOk += 1;
          if (newP === item.expected) newSupOk += 1;
          else if (newP !== null) newSupWrong += 1;
        }
      }

      // The supported set is the 30 paraphrases (37 total minus 7 negatives).
      expect(supported).toBe(30);
      // Measurable, real improvement on supported paraphrases.
      expect(newSupOk).toBeGreaterThan(oldSupOk);
      // A clear bar, not merely "more than zero".
      expect(newSupOk).toBeGreaterThanOrEqual(18);
      // Honest classification preserved: the improved classifier never forces a
      // supported requirement into the wrong capability...
      expect(newSupWrong).toBe(0);
      // ...and refuses every ambiguous or unsupported requirement, with no
      // regression against the baseline's refusals.
      expect(newNegRefused).toBe(negatives);
      expect(newNegRefused).toBeGreaterThanOrEqual(oldNegRefused);
    },
    120_000,
  );
});
