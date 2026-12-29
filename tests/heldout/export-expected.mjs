/** Writes the frozen expectations as data, so scoring needs no code from here. */
import { writeFile } from "node:fs/promises";
import { SITES } from "./spec.mjs";
await writeFile(new URL("./expected.json", import.meta.url), JSON.stringify({ benchmark: "7D held-out", sites: SITES }, null, 1) + "\n");
