import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { Font, renderToBuffer } from "@react-pdf/renderer";

import {
  buildReport,
  Coordinator,
  isSecretKey,
  redact,
  redactStructured,
  type ApprovedRunEnvelope,
  type CaseRunner,
  type Clock,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";

import { ReportDocument } from "../apps/web/src/report/pdf/ReportDocument.js";

/** Two synthetic secrets, used everywhere a credential is simulated. */
const SECRET = "example123";
const SECOND_SECRET = "anotherSecret";

/* ----------------------------------------------------------------------- */
/* The table                                                                 */
/* ----------------------------------------------------------------------- */

interface Row {
  readonly name: string;
  readonly input: string;
  /** Text that must not survive. */
  readonly gone?: readonly string[];
  /** Text that must survive, because a report is useless without it. */
  readonly kept?: readonly string[];
}

const ROWS: readonly Row[] = [
  { name: "a quoted JSON key", input: `{"token":"${SECRET}"}`, gone: [SECRET] },
  { name: "a quoted key with spaces", input: `{ "access_token" : "${SECRET}" }`, gone: [SECRET] },
  { name: "single quotes", input: `{'sessionId': '${SECRET}'}`, gone: [SECRET] },
  { name: "a plain pair", input: `token=${SECRET}`, gone: [SECRET] },
  { name: "a spaced pair", input: `api_key = ${SECRET}`, gone: [SECRET] },
  { name: "mixed casing", input: `{"ApiKey":"${SECRET}","PASSWORD":"${SECOND_SECRET}"}`, gone: [SECRET, SECOND_SECRET] },
  {
    name: "a nested object",
    input: `{"outer":{"inner":{"refresh_token":"${SECRET}"}}}`,
    gone: [SECRET],
  },
  {
    name: "an array of credentials",
    input: `{"tokens":["${SECRET}","${SECOND_SECRET}"]}`,
    gone: [SECRET, SECOND_SECRET],
  },
  {
    name: "several cookies in one header",
    input: `Cookie: sid=${SECRET}; second=${SECOND_SECRET}`,
    gone: [SECRET, SECOND_SECRET],
  },
  {
    name: "a set-cookie reply",
    input: `Set-Cookie: session=${SECRET}; HttpOnly; Path=/`,
    gone: [SECRET],
  },
  {
    name: "an authorization header",
    input: `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.${SECRET}.signature`,
    gone: [SECRET, "eyJhbGci"],
  },
  { name: "a bare bearer credential", input: `Bearer ${SECRET}4567`, gone: [SECRET] },
  { name: "an api key header", input: `x-api-key: ${SECRET}`, gone: [SECRET] },
  { name: "an otp", input: `otp=${SECRET}`, gone: [SECRET] },
  { name: "a capability token in a query", input: `http://shop.test/cart?cap=${SECRET}`, gone: [SECRET] },
  { name: "a fragment", input: `http://shop.test/cart#token=${SECRET}`, gone: [SECRET] },
  { name: "credentials in an error", input: `Request failed: {"password":"${SECRET}"} at line 3`, gone: [SECRET], kept: ["Request failed"] },
  {
    name: "a long opaque run",
    input: "the reply carried 9f8e7d6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1908",
    gone: ["9f8e7d6c5b4a"],
  },
  // Negative rows: a report has to stay readable.
  {
    name: "the document's own cap",
    input: "Cap the SAVE10 discount at ₹200 for every cart",
    kept: ["SAVE10", "₹200", "Cap the"],
  },
  {
    name: "prices and thresholds",
    input: "Expected ₹1,299 after the discount; observed ₹1,399 at the ₹999 threshold",
    kept: ["₹1,299", "₹1,399", "₹999"],
  },
  {
    name: "an ordinary requirement",
    input: "Charge ₹49 delivery below ₹1,000 and nothing above it",
    kept: ["₹49", "₹1,000"],
  },
  {
    name: "a step a reader repeats",
    input: "Applied the coupon SAVE10 and read the subtotal",
    kept: ["SAVE10", "subtotal"],
  },
  {
    name: "a diagnostic code",
    input: "CONTROL_NOT_FOUND at the cart page",
    kept: ["CONTROL_NOT_FOUND"],
  },
];

describe("credential removal, example by example", () => {
  for (const row of ROWS) {
    it(`handles ${row.name}`, () => {
      const safe = redact(row.input, 600);
      for (const secret of row.gone ?? []) expect(safe).not.toContain(secret);
      for (const keep of row.kept ?? []) expect(safe).toContain(keep);
    });
  }

  it("names a credential key wherever it is spelled, and leaves ours alone", () => {
    for (const key of ["token", "Api_Key", "refreshToken", "SESSION", "cookie", "x-auth-token"]) {
      expect(isSecretKey(key), key).toBe(true);
    }
    for (const key of ["code", "evidenceRef", "ref", "expected", "observed", "price", "caseId"]) {
      expect(isSecretKey(key), key).toBe(false);
    }
  });

  it("redacts a credential key's whole value, whatever shape it has", () => {
    const input = {
      tokens: [SECRET, SECOND_SECRET],
      credentials: { value: SECRET },
      session: { data: [SECOND_SECRET] },
      refresh_token: 12345678901234,
      cookie: { pairs: [{ sid: SECRET }] },
    };
    const serialised = JSON.stringify(redactStructured(input));
    expect(serialised).not.toContain(SECRET);
    expect(serialised).not.toContain(SECOND_SECRET);
    expect(serialised).not.toContain("12345678901234");
  });

  it("takes a quoted value whole, through escaped quotes inside it", () => {
    const safe = redact(`{"token":"ab\\"${SECRET}\\"cd","price":"₹999"}`, 600);
    expect(safe).not.toContain(SECRET);
    expect(safe).toContain("₹999");
  });

  it("sweeps structured data without flattening it or touching our evidence", () => {
    const evidence = `data:image/jpeg;base64,${"A".repeat(80)}`;
    const safe = redactStructured({
      caseId: "TC01",
      code: "CONTROL_NOT_FOUND",
      explanation: `the reply was {"token":"${SECRET}"}`,
      actions: [`Applied the coupon SAVE10`, `sent Cookie: sid=${SECRET}`],
      nested: { deep: { authorization: `Bearer ${SECRET}`, price: "₹999" } },
      evidenceRef: evidence,
      attempts: [{ attempt: 0, kind: "initial", explanation: `password=${SECOND_SECRET}` }],
    });
    const serialised = JSON.stringify(safe);
    expect(serialised).not.toContain(SECRET);
    expect(serialised).not.toContain(SECOND_SECRET);
    expect(safe.caseId).toBe("TC01");
    expect(safe.code).toBe("CONTROL_NOT_FOUND");
    expect(safe.evidenceRef).toBe(evidence);
    expect(serialised).toContain("SAVE10");
    expect(serialised).toContain("₹999");
    expect(safe.attempts[0]?.kind).toBe("initial");
  });
});

/* ----------------------------------------------------------------------- */
/* Everything a run publishes                                               */
/* ----------------------------------------------------------------------- */

const requirement: Requirement = {
  id: "R01",
  sourceSpans: [{ page: 1, sourceId: "s", text: "Apply the coupon SAVE10 for 10 percent off" }],
  text: "Apply the coupon SAVE10 for 10 percent off",
  expected: "The coupon SAVE10 takes 10 percent off a cart of ₹999 or more.",
  feature: "Cart",
  category: "business_rules",
  precondition: "",
  constraints: [],
  assumptions: [],
  support: "supported",
  supportReason: "",
  mandatory: false,
  selected: true,
};

const testCase: TestCase = {
  id: "TC01",
  requirementIds: ["R01"],
  title: "the coupon takes 10 percent off",
  type: "positive",
  category: "business_rules",
  viewport: "desktop",
  preconditions: ["The cart holds one Braided Cable at ₹999"],
  allowedSteps: [],
  expectedOutcome: "the subtotal falls by ₹99",
  selected: true,
  source: "approved",
};

class TestClock implements Clock {
  #t = 1_700_000_000_000;
  now(): number {
    return this.#t;
  }
  advance(ms: number): void {
    this.#t += ms;
  }
  async sleep(ms: number): Promise<void> {
    this.#t += ms;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

const envelope: ApprovedRunEnvelope = {
  projectId: "p1",
  revision: 1,
  approvedOrigin: "http://shop.test",
  caseIds: ["TC01"],
  viewports: ["desktop"],
  allowedActions: ["observe"],
  maxInitialCases: 20,
  maxAdaptiveCases: 5,
  maxTotalCases: 25,
  caseTimeLimitMs: 60_000,
  runTimeLimitMs: 900_000,
};

Font.register({
  family: "DejaVu",
  fonts: [
    { src: "apps/web/public/fonts/DejaVuSans.ttf" },
    { src: "apps/web/public/fonts/DejaVuSans-Bold.ttf", fontWeight: 700 },
  ],
});

/** The text of every page of a rendered PDF, as a reader would see it. */
async function pdfTextOf(report: Parameters<typeof ReportDocument>[0]["report"]): Promise<string> {
  const bytes = await renderToBuffer(createElement(ReportDocument, { report }));
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let number = 1; number <= pdf.numPages; number += 1) {
    const content = await (await pdf.getPage(number)).getTextContent();
    pages.push(content.items.map((item) => ("str" in item ? item.str : "")).join(" "));
  }
  await pdf.destroy();
  return pages.join(" ").replace(/\s+/g, " ");
}

describe("nothing a run publishes carries a credential", () => {
  it("keeps a poisoned observation out of the activity log as well as the outcome", async () => {
    const clock = new TestClock();
    // What the page "showed" carries a credential, and the activity log quotes
    // the observation word for word, so both paths are exercised at once.
    const mismatching: CaseRunner = {
      async attempt() {
        clock.advance(500);
        await Promise.resolve();
        return {
          kind: "mismatch",
          expected: "the subtotal falls by ₹99",
          observed: `the page replied {"session":"${SECRET}"} and nothing changed`,
        };
      },
      async reset() {
        await Promise.resolve();
      },
    };
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope,
      cases: [testCase],
      runner: mismatching,
      clock,
    }).run();

    expect(JSON.stringify(snapshot.events)).not.toContain(SECRET);
    expect(JSON.stringify(snapshot.outcomes)).not.toContain(SECRET);
    // The figure a reader needs is still there.
    expect(JSON.stringify(snapshot.outcomes)).toContain("₹99");
  });


  it("keeps both synthetic secrets out of the snapshot, the report and the PDF", async () => {
    const clock = new TestClock();
    // A runner whose every published field has been poisoned.
    const leaky: CaseRunner = {
      async attempt() {
        clock.advance(500);
        await Promise.resolve();
        return {
          kind: "interaction_failed",
          reason: `the control never appeared, reply {"token":"${SECRET}"}`,
          actions: [
            "Applied the coupon SAVE10",
            `Sent Cookie: sid=${SECRET}; second=${SECOND_SECRET}`,
          ],
          diagnostics: {
            code: "CONTROL_NOT_FOUND",
            stage: "interaction",
            intendedAction: "apply_coupon",
            evidenceUnavailableReason: `Screenshot unavailable at http://shop.test/cart?cap=${SECRET}`,
          },
        };
      },
      async reset() {
        await Promise.resolve();
      },
    };

    const snapshot = await new Coordinator({
      runId: "run1",
      envelope,
      cases: [testCase],
      runner: leaky,
      clock,
    }).run();

    const serialisedRun = JSON.stringify(snapshot);
    expect(serialisedRun).not.toContain(SECRET);
    expect(serialisedRun).not.toContain(SECOND_SECRET);
    // The product information around them is untouched.
    expect(serialisedRun).toContain("SAVE10");
    expect(serialisedRun).toContain("CONTROL_NOT_FOUND");

    const report = buildReport({
      runId: "run1",
      runNumber: 1,
      projectName: "Shop",
      mode: "external",
      origin: "http://shop.test",
      state: "finished",
      startedAt: snapshot.startedAt,
      finishedAt: snapshot.finishedAt,
      durationMs: snapshot.activeMs,
      requirements: [requirement],
      cases: [testCase],
      outcomes: snapshot.outcomes,
      events: snapshot.events,
    });
    const serialisedReport = JSON.stringify(report);
    expect(serialisedReport).not.toContain(SECRET);
    expect(serialisedReport).not.toContain(SECOND_SECRET);
    expect(serialisedReport).toContain("SAVE10");

    const text = await pdfTextOf(report);
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(SECOND_SECRET);
    // The PDF still says what happened, in the words a reader needs.
    expect(text).toContain("CONTROL_NOT_FOUND");
    expect(text).toContain("SAVE10");
  }, 60_000);
});
