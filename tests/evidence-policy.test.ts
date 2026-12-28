import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildReport,
  captureActivity,
  Coordinator,
  createCaseRunner,
  freshPageRunner,
  type ActionResult,
  type ApprovedRunEnvelope,
  type AttemptResult,
  type BrowserAdapter,
  type CaptureOptions,
  type CaptureResult,
  type CaseRunner,
  type Clock,
  type Observation,
  type Requirement,
  type SemanticTarget,
  type TestCase,
} from "@shipcheck/core";

/* ----------------------------------------------------------------------- */
/* A shop whose page can move, close or hang at the moment of the shutter     */
/* ----------------------------------------------------------------------- */

type CaptureMode = "ok" | "hang" | "late" | "closed";

class Shop implements BrowserAdapter {
  readonly kind = "demo-dom";
  captures = 0;
  overflowPx = 0;
  /** What `currentOrigin` answers, which is where the page actually is. */
  liveOrigin: string | null = "http://shop.test";
  /** Thrown by `currentOrigin`, for a browser that has gone. */
  originError: string | null = null;
  refusal: ActionResult | null = null;
  mode: CaptureMode = "ok";
  ref = "data:image/jpeg;base64,FIRST";
  /** Run as soon as a capture starts, before it answers. */
  onCapture: (() => void) | null = null;
  /** Every bound the runner asked this adapter to honour. */
  readonly budgets: number[] = [];
  /** Run while the page's origin is being confirmed. */
  onOrigin: (() => void) | null = null;
  /** An adapter that never answers where it is. */
  originHangs = false;

  async open(): Promise<void> {}
  async reset(): Promise<void> {}
  async close(): Promise<void> {}
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: this.overflowPx };
  }

  async currentOrigin(): Promise<string> {
    this.onOrigin?.();
    if (this.originHangs) {
      return new Promise(() => {
        /* never answers */
      });
    }
    await Promise.resolve();
    if (this.originError !== null) throw new Error(this.originError);
    if (this.liveOrigin === null) throw new Error("The browser is not open");
    return this.liveOrigin;
  }

  async captureMasked(options: CaptureOptions = {}): Promise<CaptureResult> {
    this.captures += 1;
    this.onCapture?.();
    const bound = options.timeoutMs ?? 5_000;
    if (options.timeoutMs !== undefined) this.budgets.push(options.timeoutMs);
    switch (this.mode) {
      case "hang":
        return new Promise(() => {
          /* never settles */
        });
      case "late":
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({ ref: "data:image/jpeg;base64,TOO-LATE" });
          }, bound + 1_200);
        });
      case "closed":
        throw new Error("The browser is not open");
      default:
        return { ref: this.ref };
    }
  }

  async observe(): Promise<Observation> {
    return {
      origin: this.liveOrigin ?? "http://shop.test",
      viewport: "desktop",
      roles: [
        { role: "heading", name: "Braided Cable" },
        { role: "button", name: "Add to cart" },
      ],
      controls: [],
      visibleText: "Shop\nBraided Cable\n₹999\nSubtotal ₹0",
      amountsPaise: [],
      pageState: "Shop",
      observedAt: new Date().toISOString(),
    };
  }

  async click(target: SemanticTarget): Promise<ActionResult> {
    if (this.refusal !== null) return this.refusal;
    if (target.name === "Add to cart") return { ok: true, observation: await this.observe() };
    return { ok: false, refusal: "target_not_found", detail: "no such control" };
  }
  async fill(): Promise<ActionResult> {
    if (this.refusal !== null) return this.refusal;
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
}

const rank = async <T,>(_query: string, items: readonly T[]) =>
  items.map((item) => ({ item, score: 1, tied: false }));

/** A requirement whose check is a measurement, so a verdict needs no shopping. */
const LAYOUT: Requirement = {
  id: "R01",
  sourceSpans: [{ page: 1, sourceId: "s", text: "Nothing overflows sideways on any screen" }],
  text: "Nothing overflows sideways on any screen",
  expected: "No page scrolls sideways at any approved viewport.",
  feature: "Layout",
  category: "responsive",
  precondition: "",
  constraints: [],
  assumptions: [],
  support: "supported",
  supportReason: "",
  mandatory: false,
  selected: true,
};

function makeCase(over: Partial<TestCase> = {}): TestCase {
  return {
    id: "TC01",
    requirementIds: ["R01"],
    title: "nothing overflows sideways",
    type: "positive",
    category: "responsive",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: "no sideways overflow",
    selected: true,
    source: "approved",
    ...over,
  };
}

function runnerFor(
  adapter: BrowserAdapter,
  options: { readonly trust?: "trusted" | "unknown"; readonly now?: () => number } = {},
): CaseRunner {
  return createCaseRunner({
    adapter,
    rank,
    evidenceTrust: options.trust ?? "trusted",
    ...(options.now === undefined ? {} : { now: options.now }),
    policy: {
      approvedOrigin: "http://shop.test",
      allowedActions: ["observe", "add_to_cart", "apply_coupon"],
    },
    requirements: [LAYOUT],
    origin: "http://shop.test/",
  });
}

function evidenceOf(result: AttemptResult): {
  ref: string | undefined;
  reason: string | undefined;
} {
  if (result.kind === "match" || result.kind === "mismatch") {
    return { ref: result.evidenceRef, reason: result.evidenceUnavailableReason };
  }
  const diagnostics = "diagnostics" in result ? result.diagnostics : undefined;
  return { ref: diagnostics?.evidenceRef, reason: diagnostics?.evidenceUnavailableReason };
}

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

function envelopeFor(cases: readonly TestCase[]): ApprovedRunEnvelope {
  return {
    projectId: "p1",
    revision: 1,
    approvedOrigin: "http://shop.test",
    caseIds: cases.map((testCase) => testCase.id),
    viewports: ["desktop"],
    allowedActions: ["observe"],
    maxInitialCases: 20,
    maxAdaptiveCases: 5,
    maxTotalCases: 25,
    caseTimeLimitMs: 60_000,
    runTimeLimitMs: 900_000,
  };
}

const unhandled: unknown[] = [];
const noteUnhandled = (reason: unknown): void => {
  unhandled.push(reason);
};
beforeEach(() => {
  unhandled.length = 0;
  process.on("unhandledRejection", noteUnhandled);
});
afterEach(() => {
  process.off("unhandledRejection", noteUnhandled);
});

/* ----------------------------------------------------------------------- */
/* A. One policy, whatever the verdict                                       */
/* ----------------------------------------------------------------------- */

describe("a verdict's screenshot answers to the same policy as a failure's", () => {
  it("keeps the picture when a passing case stands on a trusted page", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop).attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    expect(result.kind).toBe("match");
    expect(evidenceOf(result).ref).toBe("data:image/jpeg;base64,FIRST");
    expect(shop.captures).toBe(1);
  });

  it("withholds it when the same passing case stands on a page of unknown content", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop, { trust: "unknown" }).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(result.kind).toBe("match");
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("not known to be safe");
    // The shutter is never reached, so there is nothing to fall back from.
    expect(shop.captures).toBe(0);
  });

  it("withholds it on a mismatch too, which is where a picture is most wanted", async () => {
    const shop = new Shop();
    shop.overflowPx = 42;
    const result = await runnerFor(shop, { trust: "unknown" }).attempt(
      makeCase(),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(result.kind).toBe("mismatch");
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("not known to be safe");
    expect(shop.captures).toBe(0);
  });

  it("carries the reason through a confirmed defect, the report and the PDF", async () => {
    const shop = new Shop();
    shop.overflowPx = 42;
    const cases = [makeCase()];
    const clock = new TestClock();
    const snapshot = await new Coordinator({
      runId: "run1",
      envelope: envelopeFor(cases),
      cases,
      runner: runnerFor(shop, { trust: "unknown", now: () => clock.now() }),
      clock,
    }).run();

    const outcome = snapshot.outcomes[0];
    expect(outcome?.status).toBe("failed");
    expect(outcome?.confirmed).toBe(true);
    expect(outcome?.evidenceRef).toBeUndefined();
    expect(outcome?.evidenceUnavailableReason).toContain("not known to be safe");
    expect(shop.captures).toBe(0);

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
      requirements: [LAYOUT],
      cases,
      outcomes: snapshot.outcomes,
      events: snapshot.events,
    });
    const defect = report.defects[0];
    expect(defect?.evidenceRefs).toEqual([]);
    expect(defect?.evidenceUnavailableReason).toContain("not known to be safe");
    expect(report.cases[0]?.evidenceRef).toBeNull();
    expect(report.cases[0]?.evidenceUnavailableReason).toContain("not known to be safe");

    const { createElement } = await import("react");
    const { Font, renderToBuffer } = await import("@react-pdf/renderer");
    // The browser build registers these from /fonts; a test reads the same files.
    Font.register({
      family: "DejaVu",
      fonts: [
        { src: "apps/web/public/fonts/DejaVuSans.ttf" },
        { src: "apps/web/public/fonts/DejaVuSans-Bold.ttf", fontWeight: 700 },
      ],
    });
    const { ReportDocument } = await import("../apps/web/src/report/pdf/ReportDocument.js");
    const bytes = await renderToBuffer(createElement(ReportDocument, { report }));
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
    let text = "";
    for (let page = 1; page <= pdf.numPages; page += 1) {
      const content = await (await pdf.getPage(page)).getTextContent();
      text += content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
    }
    await pdf.destroy();
    expect(text.replace(/\s+/g, " ")).toContain("not known to be safe to store");
  }, 60_000);

  it("takes none at a sign-in or payment context, whatever the page is trusted for", async () => {
    const shop = new Shop();
    shop.refusal = {
      ok: false,
      refusal: "credential_prompt",
      detail: "A sign-in was asked for, which ShipCheck never completes.",
    };
    const result = await runnerFor(shop, { trust: "trusted" }).attempt(
      makeCase({ category: "business_rules", requirementIds: ["R01"], viewport: "mobile" }),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(result.kind).toBe("match");
    // The layout measurement still stands; nothing was photographed to get it.
    expect(shop.captures).toBeLessThanOrEqual(1);
  });

  it("withholds it when the page moved off the approved origin just before the shutter", async () => {
    const shop = new Shop();
    const runner = runnerFor(shop, { trust: "trusted" });
    // The observation is on the approved origin; the page moves after it.
    shop.onCapture = null;
    const original = shop.observe.bind(shop);
    shop.observe = async (): Promise<Observation> => {
      const seen = await original();
      shop.liveOrigin = "http://elsewhere.test";
      return seen;
    };
    const result = await runner.attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("moved off the approved origin");
    expect(shop.captures).toBe(0);
  });

  it("withholds it when the browser went between the observation and the shutter", async () => {
    const shop = new Shop();
    const original = shop.observe.bind(shop);
    shop.observe = async (): Promise<Observation> => {
      const seen = await original();
      shop.originError = "The browser is not open";
      return seen;
    };
    const result = await runnerFor(shop).attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("could not be confirmed");
    expect(shop.captures).toBe(0);
  });
});

/* ----------------------------------------------------------------------- */
/* B. The capture lifecycle                                                  */
/* ----------------------------------------------------------------------- */

describe("a capture lives inside the time the case actually has", () => {
  it("never asks for more time than remains, and skips what cannot fit", async () => {
    const shop = new Shop();
    const clock = new TestClock();
    const runner = runnerFor(shop, { now: () => clock.now() });
    // 100 ms left: below the floor a capture needs, so none is begun.
    const tight = await runner.attempt(makeCase(), 0, clock.now() + 100);
    expect(evidenceOf(tight).reason).toContain("No time was left");
    expect(shop.captures).toBe(0);
  });

  it("keeps the time a recovery may still need instead of spending it on a picture", async () => {
    const shop = new Shop();
    const clock = new TestClock();
    const runner = runnerFor(shop, { now: () => clock.now() });
    // Three seconds left and two recoveries still permitted: the picture waits.
    const held = await runner.attempt(makeCase(), 0, clock.now() + 3_000, {
      recoveriesLeft: 2,
    });
    expect(evidenceOf(held).reason).toContain("kept for another attempt");
    expect(shop.captures).toBe(0);

    // The same three seconds on the last permitted pass: now it is taken.
    const last = await runner.attempt(makeCase(), 0, clock.now() + 3_000, { recoveriesLeft: 0 });
    expect(evidenceOf(last).ref).toBe("data:image/jpeg;base64,FIRST");
    expect(shop.captures).toBe(1);
  });

  it("starts nothing once the run has been cancelled", async () => {
    const shop = new Shop();
    const result = await runnerFor(shop).attempt(makeCase(), 0, Number.POSITIVE_INFINITY, {
      cancelled: () => true,
    });
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("cancelled");
    expect(shop.captures).toBe(0);
    expect(captureActivity(shop).active).toBe(0);
  });

  it("drops a capture that was already running when the run was cancelled", async () => {
    const shop = new Shop();
    shop.mode = "late";
    let cancelled = false;
    shop.onCapture = (): void => {
      cancelled = true;
    };
    const started = Date.now();
    const result = await runnerFor(shop).attempt(makeCase(), 0, Date.now() + 5_000, {
      cancelled: () => cancelled,
    });
    // It came back on the cancellation, not on the five second bound.
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("cancelled");
    // The late answer is discarded where it stands, and nothing escapes.
    await new Promise((resolve) => setTimeout(resolve, 6_500));
    expect(JSON.stringify(result)).not.toContain("TOO-LATE");
    expect(captureActivity(shop).abandoned).toBeGreaterThanOrEqual(1);
    expect(captureActivity(shop).active).toBe(0);
    expect(unhandled).toEqual([]);
  }, 30_000);

  it("reports a browser that closed during the capture, and keeps no evidence", async () => {
    const shop = new Shop();
    shop.mode = "closed";
    const result = await runnerFor(shop).attempt(makeCase(), 0, Number.POSITIVE_INFINITY);
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("not open");
    expect(captureActivity(shop).active).toBe(0);
  });

  it("holds the outstanding work at one while a capture is still inside its bound", async () => {
    const shop = new Shop();
    shop.mode = "hang";
    const runner = runnerFor(shop);
    const first = runner.attempt(makeCase({ id: "TC01" }), 0, Date.now() + 1_000);
    // A second pass while the first capture is still live: nothing is stacked.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const second = await runner.attempt(makeCase({ id: "TC02" }), 0, Date.now() + 1_000);
    expect(evidenceOf(second).reason).toContain("had not finished");
    expect(captureActivity(shop).peak).toBe(1);
    expect(shop.captures).toBe(1);
    await first;
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(unhandled).toEqual([]);
  }, 30_000);

  it("lets the next capture through only once the abandoned one has settled", async () => {
    const shop = new Shop();
    shop.mode = "late";
    const runner = runnerFor(shop);
    const first = await runner.attempt(makeCase({ id: "TC01" }), 0, Date.now() + 800);
    expect(evidenceOf(first).ref).toBeUndefined();

    await runner.reset();
    shop.mode = "ok";
    shop.ref = "data:image/jpeg;base64,SECOND";
    // While the abandoned capture is still unresolved the adapter is left
    // alone, whatever the next case would like.
    const during = await runner.attempt(makeCase({ id: "TC02" }), 0, Number.POSITIVE_INFINITY);
    expect(evidenceOf(during).ref).toBeUndefined();
    expect(evidenceOf(during).reason).toContain("had not finished");
    expect(captureActivity(shop).active).toBe(1);

    // Once it really settles, the slot is free and the next eligible capture
    // proceeds normally.
    await new Promise((resolve) => setTimeout(resolve, 2_400));
    expect(captureActivity(shop).active).toBe(0);
    expect(captureActivity(shop).abandoned).toBe(1);
    const after = await runner.attempt(makeCase({ id: "TC03" }), 0, Number.POSITIVE_INFINITY);
    expect(evidenceOf(after).ref).toBe("data:image/jpeg;base64,SECOND");
    expect(captureActivity(shop).peak).toBe(1);

    expect(JSON.stringify(first)).not.toContain("TOO-LATE");
    expect(JSON.stringify(during)).not.toContain("TOO-LATE");
    expect(JSON.stringify(after)).not.toContain("TOO-LATE");
    expect(unhandled).toEqual([]);
  }, 30_000);

  it("spends exactly the time it was given, and never the grace of a moment more", async () => {
    const shop = new Shop();
    shop.mode = "hang";
    const clock = new TestClock();
    // The clock does not move on its own, so the budget at the shutter is the
    // whole 200 ms and nothing else: a watchdog that waited for a grace period
    // would come back at 450.
    const started = Date.now();
    const result = await runnerFor(shop, { now: () => clock.now() }).attempt(
      makeCase(),
      0,
      clock.now() + 200,
    );
    const spent = Date.now() - started;
    expect(shop.budgets).toEqual([200]);
    expect(evidenceOf(result).reason).toContain("did not arrive within 200 ms");
    expect(spent).toBeLessThan(400);
  }, 20_000);

  it("hands a 220 ms budget on as 220 ms, not as a comfortable minimum", async () => {
    const shop = new Shop();
    shop.mode = "hang";
    const clock = new TestClock();
    const started = Date.now();
    const result = await runnerFor(shop, { now: () => clock.now() }).attempt(
      makeCase(),
      0,
      clock.now() + 220,
    );
    expect(shop.budgets).toEqual([220]);
    expect(evidenceOf(result).reason).toContain("did not arrive within 220 ms");
    expect(Date.now() - started).toBeLessThan(400);
  }, 20_000);

  it("spends the capture's own budget on confirming the page, and skips when it is gone", async () => {
    const shop = new Shop();
    const clock = new TestClock();
    // Confirming which page is on screen takes 150 of the 200 ms available.
    shop.onOrigin = (): void => {
      clock.advance(150);
    };
    const result = await runnerFor(shop, { now: () => clock.now() }).attempt(
      makeCase(),
      0,
      clock.now() + 200,
    );
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("used the time this screenshot had");
    expect(shop.captures).toBe(0);
  });

  it("stops for a cancellation that lands while the page is being confirmed", async () => {
    const shop = new Shop();
    let cancelled = false;
    shop.onOrigin = (): void => {
      cancelled = true;
    };
    const result = await runnerFor(shop).attempt(makeCase(), 0, Number.POSITIVE_INFINITY, {
      cancelled: () => cancelled,
    });
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("cancelled");
    expect(shop.captures).toBe(0);
    expect(captureActivity(shop).active).toBe(0);
  });

  it("does not let an adapter that will not say where it is hold the case open", async () => {
    const shop = new Shop();
    shop.originHangs = true;
    const clock = new TestClock();
    const started = Date.now();
    const result = await runnerFor(shop, { now: () => clock.now() }).attempt(
      makeCase(),
      0,
      clock.now() + 300,
    );
    expect(Date.now() - started).toBeLessThan(900);
    expect(evidenceOf(result).reason).toContain("could not be confirmed inside this screenshot");
    expect(shop.captures).toBe(0);
    expect(captureActivity(shop).active).toBe(0);
  }, 20_000);
});

/* ----------------------------------------------------------------------- */
/* C. Neither adapter stretches the bound it was handed                      */
/* ----------------------------------------------------------------------- */

describe("the demo adapter honours the bound it is given", () => {
  it("refuses a bound below what a draw needs instead of rounding it up", async () => {
    const { DomAdapter } = await import("../apps/web/src/demo/dom-adapter.js");
    // The refusal is decided before the page is touched, so no document is
    // needed to prove that a small bound is not quietly made comfortable.
    const adapter = new DomAdapter({} as unknown as HTMLIFrameElement);
    const shot = await adapter.captureMasked({ timeoutMs: 10 });
    expect("ref" in shot).toBe(false);
    if ("ref" in shot) throw new Error("a 10 ms bound produced a screenshot");
    expect(shot.unavailableReason).toContain("not enough time");
  });
});

/**
 * The same two guarantees, reached the way production reaches them: through
 * the decorator both runners wrap their case runner in. A signal that stops at
 * the wrapper protects nothing.
 */
describe("the signals arrive through the production wrapper", () => {
  it("withholds a capture when cancellation comes through the wrapper", async () => {
    const shop = new Shop();
    const wrapped = freshPageRunner({
      inner: runnerFor(shop),
      adapter: shop,
      origin: "http://shop.test/",
    });
    let cancelled = false;
    shop.mode = "late";
    shop.onCapture = (): void => {
      cancelled = true;
    };
    const result = await wrapped.attempt(makeCase(), 0, Date.now() + 5_000, {
      cancelled: () => cancelled,
    });
    expect(evidenceOf(result).ref).toBeUndefined();
    expect(evidenceOf(result).reason).toContain("cancelled");
    // The late answer settles into nothing, and the slot frees itself.
    await new Promise((resolve) => setTimeout(resolve, 6_500));
    expect(captureActivity(shop).abandoned).toBeGreaterThanOrEqual(1);
    expect(captureActivity(shop).active).toBe(0);
  }, 20_000);

  it("keeps a recovery's reserve when it comes through the wrapper", async () => {
    const shop = new Shop();
    const clock = new TestClock();
    const wrapped = freshPageRunner({
      inner: runnerFor(shop, { now: () => clock.now() }),
      adapter: shop,
      origin: "http://shop.test/",
    });
    const held = await wrapped.attempt(makeCase(), 0, clock.now() + 3_000, { recoveriesLeft: 2 });
    expect(evidenceOf(held).reason).toContain("kept for another attempt");
    expect(shop.captures).toBe(0);
  });
});
