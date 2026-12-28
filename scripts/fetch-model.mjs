/**
 * Downloads the pinned, quantised MiniLM into models/ so semantic ranking can
 * run locally. Run with: node scripts/fetch-model.mjs
 *
 * The weights are deliberately not committed. Without them ShipCheck still
 * works and says "Limited functionality" rather than claiming a model ran.
 */
import { mkdir, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Pinned to one revision, so an image built today and an image built in a year
 * carry the same weights. Override with SHIPCHECK_MODEL_REVISION only when you
 * mean to move to another revision on purpose.
 */
const REVISION = process.env.SHIPCHECK_MODEL_REVISION ?? "751bff37182d3f1213fa05d7196b954e230abad9";
const REPO = `https://huggingface.co/Xenova/all-MiniLM-L6-v2/resolve/${REVISION}`;
const FILES = ["config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx"];

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "models/all-MiniLM-L6-v2");

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

for (const file of FILES) {
  const destination = join(target, file);
  if (await exists(destination)) {
    console.log(`${file}  already here`);
    continue;
  }
  await mkdir(dirname(destination), { recursive: true });
  const response = await fetch(`${REPO}/${file}`);
  if (!response.ok) {
    console.error(`${file}  failed with HTTP ${String(response.status)}`);
    process.exitCode = 1;
    break;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  await writeFile(destination, bytes);
  console.log(`${file}  ${String(Math.round(bytes.length / 1024))} kB`);
}
