import type * as Transformers from "@huggingface/transformers";

import { MODEL_ID } from "./model.js";
import type { ModelBudget } from "./model-budget.js";

export type RankerMode = "semantic" | "limited";

export interface Ranked<T> {
  readonly item: T;
  readonly score: number;
  /** True when two candidates are too close to tell apart. */
  readonly tied: boolean;
}

export interface Ranker {
  readonly mode: RankerMode;
  /** Why the mode is what it is, in words a product manager can read. */
  readonly modeReason: string;
  rank<T>(query: string, candidates: readonly T[], describe: (item: T) => string): Promise<Ranked<T>[]>;
  dispose(): Promise<void>;
}

/** Two candidates this close are a tie, and a tie never triggers an action. */
export const TIE_MARGIN = 0.05;

type Extractor = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist: () => number[][] }>;

export interface RankerOptions {
  /** Directory (Node) or base URL (browser) holding the pinned model files. */
  readonly modelPath: string;
  /** Set false to exercise the fallback deliberately. */
  readonly allowModel?: boolean;
  /** Shown to the person when the model is not used. */
  readonly reason?: string;
  /**
   * Counts each real MiniLM inference, for honest usage reporting. Local
   * inference is free and offline, so it is counted but never refused: the
   * budget only ever withholds an EXTERNAL provider call.
   */
  readonly budget?: ModelBudget;
}

/**
 * Loads the pinned MiniLM if it is there. If it is not, ranking still works on
 * wording alone and says so: it never claims a model ran.
 */
export async function createRanker(options: RankerOptions): Promise<Ranker> {
  if (options.allowModel === false) {
    return lexicalRanker(options.reason ?? "Semantic ranking was switched off for this run.");
  }

  try {
    // Loaded by name at runtime, so a browser build that never ranks by
    // meaning does not carry the model runtime or its 21 MB of WebAssembly.
    const runtime = "@huggingface/transformers";
    const { env, pipeline } = (await import(/* @vite-ignore */ runtime)) as typeof Transformers;
    env.allowRemoteModels = false;
    env.localModelPath = options.modelPath;
    const extractor = (await pipeline("feature-extraction", MODEL_ID, {
      dtype: "q8",
    })) as unknown as Extractor & { dispose?: () => Promise<void> };

    const cache = new Map<string, number[]>();

    const embed = async (texts: readonly string[]): Promise<number[][]> => {
      const missing = texts.filter((text) => !cache.has(text));
      if (missing.length > 0) {
        const output = await extractor([...missing], { pooling: "mean", normalize: true });
        const vectors = output.tolist();
        missing.forEach((text, index) => {
          const vector = vectors[index];
          if (vector !== undefined) cache.set(text, vector);
        });
      }
      return texts.map((text) => cache.get(text) ?? []);
    };

    return {
      mode: "semantic",
      modeReason: `Ranking with the local ${MODEL_ID} model. Nothing leaves this machine.`,
      async rank(query, candidates, describe) {
        if (candidates.length === 0) return [];
        options.budget?.localInference();
        const texts = [query, ...candidates.map(describe)];
        const vectors = await embed(texts);
        const queryVector = vectors[0] ?? [];
        const scored = candidates.map((item, index) => ({
          item,
          score: cosine(queryVector, vectors[index + 1] ?? []),
          tied: false,
        }));
        return markTies(scored);
      },
      async dispose() {
        cache.clear();
        await extractor.dispose?.();
      },
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown reason";
    return lexicalRanker(
      `Limited functionality: the local model could not be loaded (${detail}). Ranking falls back to wording alone, and no result claims a model ran.`,
    );
  }
}

/**
 * Wording alone. A build that must not carry model weights, such as the public
 * site, uses this directly so the runtime never enters its bundle.
 */
export function createLexicalRanker(reason: string): Ranker {
  return lexicalRanker(reason);
}

function lexicalRanker(reason: string): Ranker {
  return {
    mode: "limited",
    modeReason: reason,
    async rank(query, candidates, describe) {
      await Promise.resolve();
      const wanted = tokens(query);
      const scored = candidates.map((item) => ({
        item,
        score: overlap(wanted, tokens(describe(item))),
        tied: false,
      }));
      return markTies(scored);
    },
    async dispose() {
      await Promise.resolve();
    },
  };
}

function markTies<T>(scored: Ranked<T>[]): Ranked<T>[] {
  const sorted = [...scored].sort((a, b) => b.score - a.score);
  const best = sorted[0];
  const second = sorted[1];
  if (best === undefined || second === undefined) return sorted;
  if (best.score - second.score >= TIE_MARGIN) return sorted;
  return sorted.map((entry, index) => (index <= 1 ? { ...entry, tied: true } : entry));
}

function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  for (let index = 0; index < a.length; index += 1) {
    dot += (a[index] ?? 0) * (b[index] ?? 0);
  }
  return dot; // the vectors are already normalised
}

function tokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9₹ ]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length > 2),
  );
}

function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const word of a) if (b.has(word)) shared += 1;
  return shared / Math.sqrt(a.size * b.size);
}
