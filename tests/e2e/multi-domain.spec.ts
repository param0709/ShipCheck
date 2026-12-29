import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import {
  BUDGET,
  Coordinator,
  buildReport,
  createCaseRunner,
  extractRequirements,
  freshPageRunner,
  planTests,
  scoreRequirement,
  type Outcome,
  type PageText,
  type Requirement,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

import { DOMAIN_GOLD, type GoldSite, type GoldStatus } from "../qa/domain-gold.js";
import { writeDomainPrds } from "../fixtures/make-domain-prds.js";

/**
 * Three sites that sell nothing, each driven from a real requirement document
 * through the whole production pipeline: the PDF parser, the extractor, the
 * planner, the case runner, the coordinator and the report builder.
 *
 * Nothing here hands the engine a requirement object, names a selector or takes
 * a path the product does not take. The only thing this file knows that the
 * run does not is what the fixtures were seeded with, and that is compared
 * with the report only after the run has finished.
 */

const SITES = "http://127.0.0.1:4326";

const ACTIONS = [
  "observe",
  "search_catalogue",
  "add_to_cart",
  "apply_coupon",
  "fill_field",
  // What the product itself approves for a run. Sending a form now asks for it.
  "submit_safe_form",
  "measure_layout",
  "capture_evidence",
];

/** The browser's own PDF path, which is what a person's upload goes through. */
async function readPrd(name: string): Promise<PageText[]> {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const bytes = new Uint8Array(await readFile(`tests/fixtures/prd/${name}.pdf`));
  const document = await getDocument({ data: bytes, useSystemFonts: false }).promise;
  const pages: PageText[] = [];
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number);
    const content = await page.getTextContent();
    pages.push({
      page: number,
      text: content.items.map((item) => ("str" in item ? item.str : "")).join("\n"),
    });
  }
  await document.destroy();
  return pages;
}

interface RunResult {
  readonly requirements: readonly Requirement[];
  readonly outcomes: readonly Outcome[];
  readonly report: ReturnType<typeof buildReport>;
  readonly status: ReadonlyMap<string, GoldStatus>;
}

/** The whole product, from the document to the report, against one fixture. */
async function runSite(page: Page, site: GoldSite): Promise<RunResult> {
  const origin = `${SITES}/${site.page}`;
  const extraction = extractRequirements(await readPrd(site.prd));

  // Every category the document produced, and both screen sizes, so a layout
  // requirement is measured where it applies.
  const categories = [...new Set(extraction.requirements.map((item) => item.category))];
  const planned = planTests({
    requirements: extraction.requirements,
    categories,
    viewports: ["desktop", "mobile"],
  });

  const ranker = await createRanker({ modelPath: "models" });
  const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ACTIONS });
  adapter.attach(page);
  const agent = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: origin, allowedActions: ACTIONS },
    requirements: extraction.requirements,
    origin,
    evidenceTrust: "trusted",
  });
  const runner = freshPageRunner({ inner: agent, adapter, origin });

  const started = new Date();
  const snapshot = await new Coordinator({
    runId: `run-${site.page}`,
    envelope: {
      projectId: `proj-${site.page}`,
      revision: 1,
      approvedOrigin: origin,
      caseIds: planned.cases.map((testCase) => testCase.id),
      viewports: ["desktop", "mobile"],
      allowedActions: ACTIONS,
      maxInitialCases: BUDGET.maxInitialCases,
      maxAdaptiveCases: BUDGET.maxAdaptiveCases,
      maxTotalCases: BUDGET.maxTotalCases,
      caseTimeLimitMs: 60_000,
      runTimeLimitMs: 900_000,
    },
    cases: planned.cases,
    runner,
  }).run();
  await ranker.dispose();
  await adapter.close();

  const report = buildReport({
    runId: snapshot.runId,
    runNumber: 1,
    projectName: site.page,
    mode: "external",
    origin,
    state: snapshot.state,
    startedAt: started.toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: snapshot.activeMs,
    requirements: extraction.requirements,
    cases: snapshot.cases,
    outcomes: snapshot.outcomes,
    events: snapshot.events,
    documentCoverage: {
      total: extraction.documentTotal,
      unplanned: extraction.overflow.length,
    },
  });

  // What the run says about each requirement, in the gold list's own words.
  const byCase = new Map(snapshot.outcomes.map((outcome) => [outcome.caseId, outcome]));
  const status = new Map<string, GoldStatus>();
  for (const requirement of extraction.requirements) {
    const score = scoreRequirement(requirement, snapshot.cases, byCase);
    status.set(
      requirement.id,
      score.status === "failed"
        ? "defect"
        : score.status === "satisfied"
          ? "satisfied"
          : score.status === "excluded"
            ? "excluded"
            : "unchecked",
    );
  }
  return { requirements: extraction.requirements, outcomes: snapshot.outcomes, report, status };
}

for (const site of DOMAIN_GOLD) {
  test(`${site.page}: ${site.what} is tested from its own document, and reported honestly`, async ({
    page,
  }) => {
    test.setTimeout(600_000);
    const result = await runSite(page, site);

    // Every requirement the document held was read.
    expect(result.requirements.map((item) => item.id)).toEqual(
      site.requirements.map((item) => item.id),
    );

    const wrong: string[] = [];
    for (const expectation of site.requirements) {
      const actual = result.status.get(expectation.id);
      if (actual === expectation.status) continue;
      const outcomes = result.outcomes.filter((outcome) =>
        result.report.cases.some(
          (reported) =>
            reported.id === outcome.caseId && reported.requirementIds.includes(expectation.id),
        ),
      );
      wrong.push(
        `${expectation.id} (${expectation.asks}) expected ${expectation.status}, got ${
          actual ?? "nothing"
        } — ${expectation.because}. Observed: ${
          outcomes.map((outcome) => `${outcome.status}: ${outcome.observed}`).join(" | ") || "no outcome"
        }`,
      );
    }
    expect(wrong.join("\n")).toBe("");

    // A suite where nothing was checked proves nothing, however green it looks.
    const checked = [...result.status.values()].filter(
      (status) => status === "defect" || status === "satisfied",
    );
    expect(checked.length).toBeGreaterThan(0);

    // The document's own total is the denominator, whatever was planned.
    expect(result.report.scores.documentTotal).toBe(site.requirements.length);

    // And a requirement that could not be settled says why, rather than
    // passing quietly.
    for (const expectation of site.requirements.filter((item) => item.status === "unchecked")) {
      const reported = result.report.requirements.find((item) => item.id === expectation.id);
      expect(reported?.status, expectation.id).toBe("unchecked");
    }
  });
}

test.beforeAll(async () => {
  // The PDFs are gitignored, so they are built from their source before the
  // proofs read them. A fresh checkout then needs nothing prepared by hand.
  await writeDomainPrds();
});

test("no fixture-specific branch exists in the engine", async () => {
  // The fixtures are new sites, not new code paths: nothing in the production
  // packages may name one of them.
  const { readdir } = await import("node:fs/promises");
  const roots = ["packages/core/src", "packages/intelligence/src", "apps/agent/src", "apps/web/src"];
  const offenders: string[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path);
        continue;
      }
      if (!/\.tsx?$/u.test(entry.name)) continue;
      const text = await readFile(path, "utf8");
      // The fixture origin and the fixtures' own names. A comment that happens
      // to mention a /careers path is not a branch; a production file that
      // knows where these fixtures are served, or what they are called, is.
      for (const name of ["127.0.0.1:4326", "Northwind Careers", "Northwind Learning", "Northwind Help"]) {
        if (text.includes(name)) offenders.push(`${path} names ${name}`);
      }
    }
  };
  for (const root of roots) await walk(root);
  expect(offenders.join("\n")).toBe("");
});
