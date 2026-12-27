/**
 * The model is pinned, quantised and served from our own files. It is never
 * fetched from a third party at runtime, and nothing is ever sent to it
 * off-machine, because it runs here.
 */
export const MODEL_ID = "all-MiniLM-L6-v2";

export const MODEL_FILES = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/model_quantized.onnx",
] as const;

export const MODEL_LICENCE = {
  source: "Xenova/all-MiniLM-L6-v2",
  licence: "Apache-2.0",
  quantisation: "q8",
} as const;
