import { readPortablePlan, type PlanImport } from "@shipcheck/core";

/** Reads a plan file the person chose, with every check before any of it is used. */
export async function readPlanFile(file: File): Promise<PlanImport> {
  if (file.size > 4_000_000) {
    return { ok: false, remedy: "That file is far larger than any plan. Check you picked the right one." };
  }
  let text: string;
  try {
    text = await file.text();
  } catch {
    return { ok: false, remedy: "That file could not be read." };
  }
  return readPortablePlan(text);
}
