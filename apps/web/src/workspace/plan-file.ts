import { buildPortablePlan, readPortablePlan, type PlanImport } from "@shipcheck/core";

import type { SessionState } from "./session.js";

/** A file name a person can recognise a week later. */
export function planFileName(projectName: string, now: Date = new Date()): string {
  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/gu, "-")
      .replace(/^-|-$/gu, "")
      .slice(0, 40) || "shipcheck";
  const day = now.toISOString().slice(0, 10);
  return `${slug}-plan-${day}.shipcheck.json`;
}

/** The reviewed plan as a file the person keeps. */
export function planDocument(session: SessionState, now: Date = new Date()): string {
  const plan = buildPortablePlan({
    projectName: session.projectName === "" ? "This site" : session.projectName,
    url: session.url,
    description: session.description,
    domain: session.domain,
    fileName: session.file?.name ?? "",
    pageCount: session.file?.pageCount ?? 0,
    documentTotal: session.extraction?.documentTotal ?? session.requirements.length,
    unplanned: session.extraction?.overflow.length ?? 0,
    requirements: session.requirements,
    cases: session.cases,
    categories: session.categories,
    viewports: session.viewports,
    producedBy: "shipcheck-web",
    createdAt: now,
  });
  return `${JSON.stringify(plan, null, 2)}\n`;
}

/**
 * Hands the plan to the person as a download. Nothing is uploaded anywhere:
 * the file is built in this tab and saved by the browser.
 */
export function downloadPlan(session: SessionState): void {
  const text = planDocument(session);
  const blob = new Blob([text], { type: "application/json" });
  const href = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = href;
  link.download = planFileName(session.projectName);
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
}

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
