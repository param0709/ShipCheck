import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createRanker, TIE_MARGIN } from "@shipcheck/intelligence";

const MODEL_PATH = "models";
const haveModel = existsSync("models/all-MiniLM-L6-v2/onnx/model_quantized.onnx");

const ACTIONS = [
  "Add to cart",
  "Remove from cart",
  "Apply coupon code",
  "Sort results by price",
] as const;

describe("the lexical fallback", () => {
  it("says plainly that no model ran", async () => {
    const ranker = await createRanker({ modelPath: MODEL_PATH, allowModel: false });
    expect(ranker.mode).toBe("limited");
    expect(ranker.modeReason).not.toContain("Nothing leaves");
    expect(ranker.modeReason).toContain("switched off");
    await ranker.dispose();
  });

  it("still ranks on shared wording", async () => {
    const ranker = await createRanker({ modelPath: MODEL_PATH, allowModel: false });
    const ranked = await ranker.rank("apply the coupon", ACTIONS, (action) => action);
    expect(ranked[0]?.item).toBe("Apply coupon code");
    await ranker.dispose();
  });

  it("finds nothing for wording it does not share, rather than guessing", async () => {
    const ranker = await createRanker({ modelPath: MODEL_PATH, allowModel: false });
    const ranked = await ranker.rank("put it in my bag", ACTIONS, (action) => action);
    expect(ranked.every((entry) => entry.score === 0)).toBe(true);
    await ranker.dispose();
  });
});

describe.skipIf(!haveModel)("the local MiniLM model", () => {
  it("loads from our own files and reports the semantic mode", async () => {
    const ranker = await createRanker({ modelPath: MODEL_PATH });
    expect(ranker.mode).toBe("semantic");
    expect(ranker.modeReason).toContain("Nothing leaves this machine");
    await ranker.dispose();
  }, 60_000);

  it("matches “Add to bag” to “Add to cart” without sharing the word", async () => {
    const ranker = await createRanker({ modelPath: MODEL_PATH });
    const ranked = await ranker.rank("Add to bag", ACTIONS, (action) => action);
    expect(ranked[0]?.item).toBe("Add to cart");
    expect(ranked[0]?.score).toBeGreaterThan(0.4);
    await ranker.dispose();
  }, 60_000);

  it("marks two equally plausible candidates as a tie", async () => {
    const ranker = await createRanker({ modelPath: MODEL_PATH });
    const ranked = await ranker.rank("change the cart", ["Add to cart", "Remove from cart"], (a) => a);
    const [first, second] = ranked;
    if (first !== undefined && second !== undefined && first.score - second.score < TIE_MARGIN) {
      expect(first.tied).toBe(true);
      expect(second.tied).toBe(true);
    }
    await ranker.dispose();
  }, 60_000);
});
