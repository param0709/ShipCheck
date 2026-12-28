/**
 * Checks that the local ranking model is really present and usable, by file
 * and by size. A missing or truncated model does not stop ShipCheck — it says
 * "Limited functionality" instead of claiming a model ran — but an image that
 * is meant to carry it should fail its build rather than ship without it.
 *
 * Run with: node scripts/check-model.mjs [modelPath]
 */
import { stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const base = resolve(process.argv[2] ?? process.env.SHIPCHECK_MODEL_PATH ?? join(root, "models"));
const target = join(base, "all-MiniLM-L6-v2");

/** Smallest size each file can plausibly have, in bytes. */
const REQUIRED = [
  ["config.json", 400],
  ["tokenizer.json", 100_000],
  ["tokenizer_config.json", 100],
  ["onnx/model_quantized.onnx", 20_000_000],
];

let bad = 0;
for (const [file, least] of REQUIRED) {
  const path = join(target, file);
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size < least) {
      console.error(`${file}  is only ${String(info.size)} bytes; expected at least ${String(least)}`);
      bad += 1;
      continue;
    }
    console.log(`${file}  ${String(Math.round(info.size / 1024))} kB`);
  } catch {
    console.error(`${file}  is missing from ${target}`);
    bad += 1;
  }
}

if (bad > 0) {
  console.error(`The ranking model at ${target} is not complete.`);
  process.exitCode = 1;
} else {
  console.log(`The ranking model at ${target} is complete.`);
}
