import { statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * The files the quantised MiniLM needs, with the smallest size each can
 * plausibly have. A truncated download passes a presence check and then fails
 * at the first ranking call, so size is part of the check.
 */
const REQUIRED: readonly (readonly [string, number])[] = [
  ["config.json", 400],
  ["tokenizer.json", 100_000],
  ["tokenizer_config.json", 100],
  ["onnx/model_quantized.onnx", 20_000_000],
];

export interface ModelCheck {
  /** The directory that was examined. */
  readonly path: string;
  /** Empty when the model is complete; one plain sentence per problem. */
  readonly problems: readonly string[];
}

/**
 * Whether the local ranking model is really there and usable.
 *
 * ShipCheck can run without it — it says "Limited functionality" instead of
 * claiming a model ran — but a container is built with the model inside it, so
 * a container that cannot find it is misconfigured, not degraded. The
 * container entrypoints refuse to start on that rather than quietly ranking by
 * keyword and reporting results as though a model had been used.
 */
export function checkModelAssets(modelPath: string): ModelCheck {
  const base = resolve(modelPath);
  const target = join(base, "all-MiniLM-L6-v2");
  const problems: string[] = [];
  for (const [file, least] of REQUIRED) {
    const path = join(target, file);
    try {
      const info = statSync(path);
      if (!info.isFile()) problems.push(`${file} is not a file.`);
      else if (info.size < least) {
        problems.push(`${file} is ${info.size} bytes, which is smaller than a complete file.`);
      }
    } catch {
      problems.push(`${file} is missing.`);
    }
  }
  return { path: target, problems };
}
