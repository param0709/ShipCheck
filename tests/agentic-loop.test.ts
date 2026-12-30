import { describe, expect, it } from "vitest";

import {
  GENERIC_INTENTS,
  INTENTS,
  createCaseRunner,
  deriveIntentFrom,
  proposalRequestFor,
  readCatalogue,
  subjectOf,
  validateProposal,
  type ActionResult,
  type AttemptResult,
  type BrowserAdapter,
  type Observation,
  type Requirement,
  type SettleOptions,
  type SettleReport,
  type TestCase,
} from "@shipcheck/core";

/* ----------------------------------------------------------------------- */
/* A page that can be made to arrive late, or not at all                    */
/* ----------------------------------------------------------------------- */

interface PageShape {
  /** Lines of visible text, in order. */
  readonly lines: readonly string[];
  readonly roles?: readonly { readonly role: string; readonly name: string }[];
  readonly controls?: readonly { readonly role: string; readonly name: string }[];
  /** How many observations happen before the content appears. */
  readonly arrivesAfter?: number;
  readonly busyUntilSettled?: boolean;
}

class Page implements BrowserAdapter {
  readonly kind = "demo-dom";
  observations = 0;
  settles = 0;
  #settled = false;
  readonly #shape: PageShape;

  constructor(shape: PageShape) {
    this.#shape = shape;
  }

  async open(): Promise<void> {}
  async close(): Promise<void> {}
  async reset(): Promise<void> {}
  async measureOverflow(): Promise<{ horizontalOverflowPx: number }> {
    return { horizontalOverflowPx: 0 };
  }
  async captureMasked(): Promise<{ unavailableReason: string }> {
    return { unavailableReason: "Screenshot unavailable in this fixture" };
  }

  async settle(options: SettleOptions = {}): Promise<SettleReport> {
    this.settles += 1;
    this.#settled = true;
    return { settled: true, waitedMs: Math.min(50, options.timeoutMs ?? 50), reason: "stable" };
  }

  async observe(): Promise<Observation> {
    this.observations += 1;
    const arrived = this.#settled || this.observations > (this.#shape.arrivesAfter ?? 0);
    const busy = this.#shape.busyUntilSettled === true ? !this.#settled : false;
    return {
      origin: "http://fixture.test/",
      viewport: "desktop",
      roles: arrived ? [...(this.#shape.roles ?? [])] : [],
      controls: (this.#shape.controls ?? []).map((control) => ({ ...control, value: "", options: [] })),
      visibleText: arrived ? this.#shape.lines.join("\n") : "Loading…",
      amountsPaise: [],
      pageState: "Fixture",
      observedAt: new Date().toISOString(),
      busy,
      documentState: busy ? "interactive" : "complete",
      headings: arrived ? ["Fixture"] : [],
      messages: [],
      disabledControls: [],
      cards: [],
      currencyMarks: ["₹"],
    };
  }

  async click(target: { readonly name: string }): Promise<ActionResult> {
    const known = (this.#shape.roles ?? []).some((entry) => entry.name === target.name);
    return known
      ? { ok: true, observation: await this.observe() }
      : { ok: false, refusal: "target_not_found", detail: `No control named “${target.name}”` };
  }
  async fill(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
  async selectOption(): Promise<ActionResult> {
    return { ok: true, observation: await this.observe() };
  }
}

const rank = async <T,>(query: string, items: readonly T[], key: (item: T) => string) =>
  items.map((item) => ({
    item,
    score: key(item).toLowerCase().includes(query.toLowerCase().split(" ")[0] ?? "") ? 0.9 : 0.1,
  }));

function requirement(
  over: Partial<Requirement> & Pick<Requirement, "id" | "text" | "expected">,
): Requirement {
  return {
    sourceSpans: [{ page: 1, sourceId: "s", text: `${over.text}. ${over.expected}` }],
    feature: "Page",
    category: "functional",
    precondition: "",
    constraints: [],
    assumptions: [],
    support: "supported",
    supportReason: "",
    mandatory: false,
    selected: true,
    ...over,
  };
}

function testCase(requirementId: string, title: string): TestCase {
  return {
    id: `TC-${requirementId}`,
    requirementIds: [requirementId],
    title,
    type: "positive",
    category: "functional",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: title,
    selected: true,
    source: "approved",
  };
}

function runnerFor(
  adapter: BrowserAdapter,
  requirements: readonly Requirement[],
  extra: Partial<Parameters<typeof createCaseRunner>[0]> = {},
) {
  return createCaseRunner({
    adapter,
    rank,
    policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe", "fill_field", "add_to_cart"] },
    requirements,
    origin: "http://fixture.test/",
    evidenceTrust: "trusted",
    ...extra,
  });
}

/* ----------------------------------------------------------------------- */

describe("a requirement becomes one of the capabilities ShipCheck has", () => {
  it("still reads the commerce rules exactly as before", () => {
    const rows: readonly (readonly [string, string])[] = [
      ["Cap the SAVE10 discount at ₹250", "coupon_cap"],
      ["If an applied coupon's condition stops being met, the discount is removed", "coupon_drop"],
      ["Delivery is free when the subtotal is ₹999 or more", "delivery_charge"],
      ["Searching for a product finds it whatever the capitalisation", "catalogue_search"],
      ["Sorting by price lists the cheapest first", "sort_results"],
      ["Filtering by category lists only products in that category", "filter_category"],
      ["The cart will not accept a quantity below one", "cart_quantity"],
      ["Adding the same product twice keeps one line", "duplicate_line"],
      ["An invalid email address is refused with a message", "field_validation"],
    ];
    for (const [text, expected] of rows) {
      const rule = requirement({ id: "R01", text, expected: text });
      expect(deriveIntentFrom(rule, testCase("R01", text), text).intent, text).toBe(expected);
    }
    // The commerce capabilities are about a shop, so they need a shop. The
    // same sentence with no product, catalogue, cart or price in it narrows a
    // list like any other list, and reading it as a catalogue check sent the
    // engine looking for products on a jobs board.
    const generic: readonly (readonly [string, string])[] = [
      ["Filtering by category lists only that category", "filter_content"],
      ["Searching by title finds the matching entry", "search_content"],
      ["Sorting by date lists the newest first", "sort_content"],
    ];
    for (const [text, expected] of generic) {
      const rule = requirement({ id: "R01", text, expected: text });
      expect(deriveIntentFrom(rule, testCase("R01", text), text).intent, text).toBe(expected);
    }

    // Layout is measured at a viewport, so it is read from the requirement's
    // own category.
    const layout = requirement({
      id: "R01",
      text: "The cart page does not scroll sideways on a phone",
      expected: "No horizontal scrolling at 390px.",
      category: "responsive",
    });
    expect(
      deriveIntentFrom(layout, { ...testCase("R01", "Layout"), viewport: "mobile" }, layout.text).intent,
    ).toBe("responsive_layout");
  });

  it("runs a functional requirement on a phone instead of measuring the layout", () => {
    // A search requirement checked at a phone's width is still a search
    // requirement. Reading the viewport as the intent meant a mobile search
    // case never searched: it measured the page and reported on scrolling.
    const search = requirement({
      id: "R01",
      text: "The search box returns roles matching the typed title",
      expected: "Matching roles are listed.",
      category: "functional",
    });
    for (const viewport of ["desktop", "mobile"] as const) {
      const derived = deriveIntentFrom(
        search,
        { ...testCase("R01", "Search"), viewport },
        search.text,
      );
      expect(derived.intent, viewport).toBe("search_content");
    }
  });

  it("reads the generic capabilities from wording that has nothing to do with shops", () => {
    const rows: readonly (readonly [string, string])[] = [
      ["Opening the Events page shows that page", "navigate"],
      ["The “Reading group” notice is visible on the page", "locate_content"],
      ["Searching the help centre for “refunds” shows the matching articles", "search_content"],
      ["Filtering the results by format shows only that format", "filter_content"],
      ["Submitting the form with a missing entry shows an error message", "verify_validation_message"],
      ["The “Reserve” button stays disabled until something is selected", "verify_control_state"],
    ];
    for (const [text, expected] of rows) {
      const rule = requirement({ id: "R02", text, expected: text });
      const derived = deriveIntentFrom(rule, testCase("R02", text), text);
      expect(derived.intent, text).toBe(expected);
      expect(GENERIC_INTENTS).toContain(derived.intent);
    }
  });

  it("names the thing the requirement is about", () => {
    expect(subjectOf('The “Reading group” notice is visible')).toBe("Reading group");
    expect(subjectOf("Opening the Events page shows that page")).toBe("Events");
    expect(subjectOf("Nothing in particular")).toBe(null);
  });

  it("covers every intent with a capability sentence", () => {
    expect(INTENTS.length).toBeGreaterThan(GENERIC_INTENTS.length);
  });
});

describe("a model may suggest a capability, and never a verdict", () => {
  const observation: Observation = {
    origin: "http://fixture.test/",
    viewport: "desktop",
    roles: [{ role: "button", name: "Search the catalogue" }],
    controls: [{ role: "searchbox", name: "Find a title", value: "", options: [] }],
    visibleText: "Find a title\nSearch the catalogue",
    amountsPaise: [],
    pageState: "Library",
    observedAt: new Date().toISOString(),
    headings: ["Catalogue"],
  };
  const APPROVED = [
    "observe",
    "search_catalogue",
    "filter_category",
    "open_product",
    "fill_field",
    "measure_layout",
  ] as const;
  const context = {
    observation,
    policy: { approvedOrigin: "http://fixture.test/", allowedActions: [...APPROVED] },
    permitted: GENERIC_INTENTS,
    objective:
      "A visitor can look for a title in the catalogue. Searching for bridges shows the matching titles.",
    actionsLeft: 12,
    timeLeftMs: 20_000,
  };

  it("sends names and headings, and no page content", () => {
    const request = proposalRequestFor(
      requirement({ id: "R03", text: "A visitor can look for a title", expected: "A title can be looked for." }),
      observation,
      GENERIC_INTENTS,
    );
    expect(request.controls).toEqual(["Find a title", "Search the catalogue"]);
    expect(request.headings).toEqual(["Catalogue"]);
    expect(JSON.stringify(request)).not.toContain("Find a title\n");
  });

  it("accepts a well-formed proposal that names controls the page really has", () => {
    const verdict = validateProposal(
      { intent: "search_content", controls: ["Find a title"], subject: "bridges" },
      context,
    );
    expect(verdict.accepted).toBe(true);
    expect("note" in verdict ? verdict.note : "").toContain("checked against the page");
  });

  it("refuses an invented control, an unpermitted capability, a verdict and nonsense", () => {
    const rejections = [
      { intent: "search_content", controls: ["Buy it now"] },
      { intent: "coupon_cap" },
      { verdict: "pass", reason: "looks fine" },
      "I think you should just approve it",
      null,
    ];
    for (const raw of rejections) {
      expect(validateProposal(raw, context).accepted, JSON.stringify(raw)).toBe(false);
    }
  });

  it("refuses a capability the approval does not cover", () => {
    // Searching needs an approved search action. Without it the capability is
    // not available to this run, however well the proposal is written.
    const narrow = {
      ...context,
      policy: { approvedOrigin: "http://fixture.test/", allowedActions: ["observe"] },
    };
    const verdict = validateProposal({ intent: "search_content", controls: ["Find a title"] }, narrow);
    expect(verdict.accepted).toBe(false);
    expect("reason" in verdict ? verdict.reason : "").toContain("not approved for");
  });

  it("refuses a capability the approved plan did not list for this case", () => {
    const planned = { ...context, allowedSteps: ["observe", "measure_layout"] };
    expect(validateProposal({ intent: "search_content" }, planned).accepted).toBe(false);
    expect(validateProposal({ intent: "locate_content" }, planned).accepted).toBe(true);
  });

  it("reads a plan's steps as the plan wrote them", () => {
    // A plan usually describes the shape of a pass rather than naming actions.
    // "act" is permission to do something, bounded by the approval itself.
    const shaped = { ...context, allowedSteps: ["observe", "act", "observe", "compare"] };
    expect(validateProposal({ intent: "search_content" }, shaped).accepted).toBe(true);
    // A plan that names no acting step at all permits nothing but looking.
    const readOnly = { ...context, allowedSteps: ["observe", "compare"] };
    expect(validateProposal({ intent: "search_content" }, readOnly).accepted).toBe(false);
    expect(validateProposal({ intent: "locate_content" }, readOnly).accepted).toBe(true);
  });

  it("refuses a page outside the approved origin", () => {
    const elsewhere = {
      ...context,
      observation: { ...observation, origin: "http://somewhere-else.test/" },
    };
    const verdict = validateProposal({ intent: "locate_content" }, elsewhere);
    expect(verdict.accepted).toBe(false);
    expect("reason" in verdict ? verdict.reason : "").toContain("outside the approved origin");
  });

  it("refuses an easier objective the model found on the page", () => {
    // “Opening hours” is on the page and is not what the approver asked about.
    const verdict = validateProposal(
      { intent: "locate_content", subject: "Opening hours" },
      context,
    );
    expect(verdict.accepted).toBe(false);
    expect("reason" in verdict ? verdict.reason : "").toContain("does not mention");
    // The approved subject is accepted.
    expect(validateProposal({ intent: "locate_content", subject: "bridges" }, context).accepted).toBe(
      true,
    );
  });

  it("refuses a control that is disabled or that ShipCheck never touches", () => {
    const guarded = {
      ...context,
      observation: {
        ...observation,
        roles: [
          ...observation.roles,
          { role: "button", name: "Reserve selected" },
          { role: "textbox", name: "Password" },
        ],
        disabledControls: ["Reserve selected"],
      },
    };
    expect(
      validateProposal({ intent: "locate_content", controls: ["Reserve selected"] }, guarded).accepted,
    ).toBe(false);
    expect(
      validateProposal({ intent: "locate_content", controls: ["Password"] }, guarded).accepted,
    ).toBe(false);
  });

  it("refuses a control of the wrong kind for the capability", () => {
    // "Find a title" is a real, enabled, safe search box, and the subject is
    // exactly the one the requirement names. It is still not a filter: a page
    // may well filter with a button or a chip, but never with a search box.
    const wrongKind = validateProposal(
      { intent: "filter_content", controls: ["Find a title"], subject: "bridges" },
      context,
    );
    expect(wrongKind.accepted).toBe(false);
    expect("reason" in wrongKind ? wrongKind.reason : "").toMatch(/needs combobox/i);

    // A capability that presses nothing has no business naming a control.
    const pressesNothing = validateProposal(
      { intent: "locate_content", controls: ["Find a title"], subject: "bridges" },
      context,
    );
    expect(pressesNothing.accepted).toBe(false);
    expect("reason" in pressesNothing ? pressesNothing.reason : "").toMatch(/presses nothing/i);
  });

  it("refuses a short subject the requirement never mentions, and allows one it does", () => {
    // A subject with no word long enough to weigh used to be waved through as
    // relevant to anything at all.
    const unrelated = validateProposal(
      { intent: "search_content", controls: ["Find a title"], subject: "XL" },
      context,
    );
    expect(unrelated.accepted).toBe(false);
    expect("reason" in unrelated ? unrelated.reason : "").toMatch(/does not mention/i);

    const sized = {
      ...context,
      objective: "A visitor can look for a title in size XL. Searching for XL shows the XL titles.",
    };
    expect(
      validateProposal({ intent: "search_content", controls: ["Find a title"], subject: "XL" }, sized)
        .accepted,
    ).toBe(true);
    // A subject that is a fragment of a word in the requirement is not that word.
    expect(
      validateProposal({ intent: "search_content", controls: ["Find a title"], subject: "cat" }, context)
        .accepted,
    ).toBe(false);
  });

  it("refuses any proposal once the budget is gone", () => {
    const spent = { ...context, actionsLeft: 0 };
    expect(validateProposal({ intent: "search_content" }, spent).accepted).toBe(false);
    const late = { ...context, timeLeftMs: 0 };
    expect(validateProposal({ intent: "search_content" }, late).accepted).toBe(false);
  });
});

describe("the agent proposes, validates, then acts", () => {
  const unclear = requirement({
    id: "R10",
    // Nothing here matches a deterministic rule: no shop words, no search, no
    // navigation verb, no validation. This is where a model is worth asking.
    text: "The notice board makes the Thursday arrangement plain to a visitor",
    expected: "A visitor can tell from the page that the reading group meets on Thursdays.",
  });
  const page = (): Page =>
    new Page({
      lines: ["Fixture", "Reading group meets on Thursdays"],
      roles: [{ role: "heading", name: "Reading group meets on Thursdays" }],
      controls: [{ role: "searchbox", name: "Search" }],
    });

  it("is unchecked when nothing can turn the requirement into an action", async () => {
    const result = await runnerFor(page(), [unclear]).attempt(
      testCase("R10", "The Thursday arrangement is plain"),
      0,
      Number.POSITIVE_INFINITY,
    );
    expect(result.kind).toBe("blocked");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe("UNSUPPORTED_INTENT");
  });

  it("acts on a validated proposal, and records that it was checked first", async () => {
    const asked: unknown[] = [];
    const result: AttemptResult = await runnerFor(page(), [unclear], {
      proposer: {
        propose: async (request) => {
          asked.push(request);
          return {
            intent: "locate_content",
            controls: [],
            subject: "Reading group meets on Thursdays",
            rationale: "the page states the arrangement in a heading",
          };
        },
      },
    }).attempt(testCase("R10", "The Thursday arrangement is plain"), 0, Date.now() + 30_000);

    expect(asked).toHaveLength(1);
    expect(result.kind).toBe("match");
    const actions = ("actions" in result ? result.actions : []) ?? [];
    expect(actions.join(" ")).toContain("A model proposed locate content");
    // The model's own words are not kept: only the typed proposal and the note.
    expect(actions.join(" ")).not.toContain("rationale");
    expect(actions.join(" ")).not.toContain("the page states the arrangement");
  });

  it("falls back to the deterministic answer when the provider fails", async () => {
    for (const propose of [
      async (): Promise<unknown> => {
        throw new Error("provider unavailable");
      },
      async (): Promise<unknown> => "not json at all",
      async (): Promise<unknown> => ({ intent: "locate_content", controls: ["A button nobody has"] }),
      async (): Promise<unknown> => ({ intent: "coupon_cap" }),
    ]) {
      const result = await runnerFor(page(), [unclear], { proposer: { propose } }).attempt(
        testCase("R10", "The Thursday arrangement is plain"),
        0,
        Date.now() + 30_000,
      );
      expect(result.kind).toBe("blocked");
      expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe("UNSUPPORTED_INTENT");
    }
  });
});

describe("a page that has not arrived is never judged", () => {
  const rule = requirement({
    id: "R11",
    text: "The “Ridge Pack” is visible in the catalogue",
    expected: "The “Ridge Pack” is listed on the page.",
  });

  it("waits for a busy page before saying something is missing", async () => {
    const page = new Page({
      lines: ["Fixture", "Ridge Pack", "₹4,800"],
      roles: [{ role: "heading", name: "Ridge Pack" }],
      arrivesAfter: 99,
      busyUntilSettled: true,
    });
    const result = await runnerFor(page, [rule]).attempt(
      testCase("R11", "The Ridge Pack is visible"),
      0,
      Date.now() + 20_000,
    );
    // The wait is what made the difference, and it is recorded.
    expect(page.settles).toBeGreaterThan(0);
    expect(result.kind).toBe("match");
    const actions = ("actions" in result ? result.actions : []) ?? [];
    expect(actions.join(" ")).toMatch(/Waited \d+ms for the page/);
  });

  it("reports a page that never arrived as unchecked, not as a defect", async () => {
    const stuck = new (class extends Page {
      override async settle(): Promise<SettleReport> {
        this.settles += 1;
        return { settled: false, waitedMs: 10, reason: "busy" };
      }
    })({ lines: ["Fixture", "Ridge Pack"], arrivesAfter: 99, busyUntilSettled: true });

    const result = await stuck.observe().then(async () =>
      runnerFor(stuck, [rule]).attempt(testCase("R11", "The Ridge Pack is visible"), 0, Date.now() + 20_000),
    );
    expect(result.kind).toBe("interaction_failed");
    expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe("PAGE_LOAD_TIMEOUT");
    expect("reason" in result ? result.reason : "").toContain("still loading");
  }, 20_000);

  it("does not call a loading page an empty catalogue", async () => {
    const page = new Page({
      lines: ["Fixture", "Trail Flask", "₹450"],
      roles: [{ role: "heading", name: "Trail Flask" }],
      arrivesAfter: 99,
      busyUntilSettled: true,
    });
    const first = await page.observe();
    expect(readCatalogue(first, "INR").products).toEqual([]);
    expect(first.busy).toBe(true);
    await page.settle({ timeoutMs: 500 });
    expect(readCatalogue(await page.observe(), "INR").products).toHaveLength(1);
  });
});

describe("a recovery is only worth making when it can be made differently", () => {
  const rule = requirement({
    id: "R12",
    text: "The “Nothing Here” notice is visible on the page",
    expected: "The notice is on the page.",
  });
  const blank = (): Page => new Page({ lines: ["Fixture", "An unrelated page"], roles: [] });

  it("stops once every approach has been tried on an unchanged page", async () => {
    const page = blank();
    const runner = runnerFor(page, [rule]);
    const subject = testCase("R12", "The notice is visible");

    const results: AttemptResult[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      results.push(await runner.attempt(subject, attempt, Date.now() + 20_000));
    }
    const last = results[results.length - 1];
    expect(last?.kind).toBe("blocked");
    expect("reason" in (last ?? {}) ? (last as { reason: string }).reason : "").toContain(
      "has been tried on this page",
    );
    // Each pass said what it did, and no two said the same thing. (Task 7E.2:
    // a pass that would only repeat an earlier one is no longer run at all, so
    // the case stops sooner; the stop itself, repeated when the harness calls
    // again, is not an approach and is left out of the comparison.)
    const strategies = results
      .map((result) => ("diagnostics" in result ? result.diagnostics?.strategy : undefined))
      .filter((label): label is string => label !== undefined && !label.startsWith("Every approach"));
    expect(new Set(strategies).size).toBe(strategies.length);
    // Task 7E.2: the repeat that confirms a mismatch gives missing evidence
    // time to arrive before it is believed, so this case takes longer than
    // the default five seconds.
  }, 30_000);
});
