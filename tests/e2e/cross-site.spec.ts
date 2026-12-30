import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import {
  Coordinator,
  GENERIC_INTENTS,
  assessCartTarget,
  createCaseRunner,
  deriveIntentFrom,
  freshPageRunner,
  parseMoney,
  planTests,
  proposalRequestFor,
  readCatalogue,
  validateProposal,
  type Requirement,
  type TestCase,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

/**
 * The cross-site matrix. Every page here is a local fixture served from
 * `tests/fixtures`, and none of them was written to match the engine: they were
 * written the way other sites are written, which is why they are worth running
 * against. Site A is the INR benchmark shop that the rest of the suite uses.
 *
 * B `/usd`        a table-based dollar shop with lowercase names
 * C `/eur`        euro prices with decimal commas, discounts, other labels
 * D `/js`         nothing in the HTML; the catalogue arrives later
 * E `/info`       a library: no prices, only navigation, search and a form
 * F `/ambiguous`  figures but nothing to act on, where unchecked is the answer
 */
const SITES = "http://127.0.0.1:4326";
const USD = `${SITES}/usd`;
const EUR = `${SITES}/eur`;
const JS = `${SITES}/js`;
const INFO = `${SITES}/info`;
const AMBIGUOUS = `${SITES}/ambiguous`;

const ACTIONS = [
  "observe",
  "search_catalogue",
  "add_to_cart",
  "apply_coupon",
  "fill_field",
  "measure_layout",
  "capture_evidence",
];

function adapterFor(page: Page, origin: string): PlaywrightAdapter {
  const adapter = new PlaywrightAdapter({ approvedOrigin: origin, allowedActions: ACTIONS });
  adapter.attach(page);
  return adapter;
}

function requirement(
  over: Partial<Requirement> & Pick<Requirement, "id" | "text" | "expected">,
): Requirement {
  return {
    sourceSpans: [{ page: 1, sourceId: "s", text: `${over.text}. ${over.expected}` }],
    feature: "Site",
    category: "business_rules",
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

function caseFor(requirementId: string, title: string, over: Partial<TestCase> = {}): TestCase {
  return {
    id: `TC-${requirementId}`,
    requirementIds: [requirementId],
    title,
    type: "positive",
    category: "business_rules",
    viewport: "desktop",
    preconditions: [],
    allowedSteps: [],
    expectedOutcome: title,
    selected: true,
    source: "approved",
    ...over,
  };
}

// ---------------------------------------------------------------------------
// B — a dollar shop whose markup shares nothing with the benchmark
// ---------------------------------------------------------------------------

test("B: products are read from a table with lowercase names and bare dollar prices", async ({
  page,
}) => {
  const adapter = adapterFor(page, USD);
  await adapter.open(USD, "desktop");
  const reading = readCatalogue(await adapter.observe());

  const names = reading.products.map((product) => product.name);
  expect(names).toContain("deck brush");
  expect(names).toContain("storm lantern");
  const brush = reading.products.find((product) => product.name === "deck brush");
  expect(brush?.price).toEqual({ amount: 1250, currency: "USD" });
  // Nothing was invented: every product read has a control a person can press.
  expect(reading.products.every((product) => product.price !== null)).toBe(true);
});

test("B: a dollar sign is reported as ambiguous, and nothing is converted", async ({ page }) => {
  const adapter = adapterFor(page, USD);
  await adapter.open(USD, "desktop");
  const reading = readCatalogue(await adapter.observe());

  // "$" is the dollar of several currencies, and the reading says so instead
  // of quietly choosing one.
  expect(reading.currencyAmbiguous).toEqual(["USD", "CAD", "AUD"]);
  expect(reading.notes.join(" ")).toMatch(/mark shared by USD, CAD, AUD/i);
  // A target in rupees cannot be met by a catalogue priced in dollars, and the
  // answer is "not known", never a conversion.
  const feasibility = assessCartTarget(reading.products, { amount: 100_000, currency: "INR" });
  expect(feasibility.status).toBe("insufficient_information");
  expect(feasibility.explanation).toContain("never converts");
});

test("B: shipping, tax and the order total are not mistaken for products", async ({ page }) => {
  const adapter = adapterFor(page, USD);
  await adapter.open(USD, "desktop");
  await page.getByRole("button", { name: "add" }).first().click();
  const reading = readCatalogue(await adapter.observe());

  const names = reading.products.map((product) => product.name.toLowerCase());
  for (const ledger of ["shipping", "tax", "order total", "goods"]) {
    expect(names).not.toContain(ledger);
  }
});

// ---------------------------------------------------------------------------
// C — euro prices, decimal commas, discounts
// ---------------------------------------------------------------------------

test("C: euro prices with decimal commas and a struck original price are read correctly", async ({
  page,
}) => {
  const adapter = adapterFor(page, EUR);
  await adapter.open(EUR, "desktop");
  const reading = readCatalogue(await adapter.observe());

  const lamp = reading.products.find((product) => product.name.includes("Nordlys"));
  expect(lamp?.price).toEqual({ amount: 99_900, currency: "EUR" });
  expect(reading.currency).toBe("EUR");
  // 19,99 € is nineteen euros and ninety-nine cents, not 1,999 euros.
  const tray = reading.products.find((product) => product.name.includes("Skrivbord"));
  expect(tray?.price).toEqual({ amount: 1999, currency: "EUR" });
  // A discounted item keeps both figures, and the selling price is the lower.
  const candles = reading.products.find((product) => product.name.includes("Kerze"));
  expect(candles?.price?.amount).toBe(1200);
  expect(candles?.originalPrice?.amount).toBe(2400);
});

test("C: a category filter narrows the page through the generic filter capability", async ({
  page,
}) => {
  const adapter = adapterFor(page, EUR);
  await adapter.open(EUR, "desktop");
  const before = readCatalogue(await adapter.observe()).products.length;

  const derived = deriveIntentFrom(
    requirement({
      id: "R90",
      text: "Filter the catalogue by the lighting category",
      expected: "Choosing lighting shows only the lighting products.",
    }),
    caseFor("R90", "Filter by lighting"),
    "Filter the catalogue by the lighting category",
  );
  // A category filter on a shop is still the commerce capability: the generic
  // one is what a site without a catalogue gets. Either way it is a filter.
  expect(derived.intent).toMatch(/filter/);

  await adapter.selectOption({ role: "combobox", name: "Kategorie / category" }, "lighting");
  const after = readCatalogue(await adapter.observe()).products.length;
  expect(after).toBeLessThan(before);
  expect(after).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------
// D — a catalogue that arrives late
// ---------------------------------------------------------------------------

test("D: a page still loading is not reported as an empty catalogue", async ({ page }) => {
  const adapter = adapterFor(page, JS);
  // Opening already waits for readiness, so this is what an attempt really sees.
  await adapter.open(`${JS}?delay=1200`, "desktop");
  const reading = readCatalogue(await adapter.observe(), "INR");

  expect(reading.products.length).toBe(3);
  expect(reading.products.map((product) => product.name)).toContain("Ridge Pack");
  // The structured data the page added matches what a person can see, so it is
  // believed rather than dropped.
  expect(reading.provenance).toBe("jsonld");
});

test("D: readiness is bounded and reports a page that is still working", async ({ page }) => {
  const adapter = adapterFor(page, JS);
  await page.goto(`${JS}?delay=4000`, { waitUntil: "domcontentloaded" });

  // Far less time than the page needs: the report says it did not settle, and
  // the wait is bounded by what it was given rather than by the page.
  const started = Date.now();
  const report = await adapter.settle({ timeoutMs: 600, expect: "content" });
  expect(report.settled).toBe(false);
  expect(Date.now() - started).toBeLessThan(2_000);
  expect(["busy", "changing", "document_loading", "timeout"]).toContain(report.reason);

  // Given enough time, the same call settles and the products are there.
  const second = await adapter.settle({ timeoutMs: 8_000, expect: "content" });
  expect(second.settled).toBe(true);
  expect(readCatalogue(await adapter.observe(), "INR").products.length).toBe(3);
});

// ---------------------------------------------------------------------------
// E — a site that sells nothing
// ---------------------------------------------------------------------------

test("E: a non-commerce workflow runs through the generic capabilities", async ({ page }) => {
  const ranker = await createRanker({ modelPath: "models" });
  const search = requirement({
    id: "R91",
    text: "Searching the catalogue for “bridges” shows only the matching items",
    expected: "After searching for “bridges”, only the matching catalogue entries remain.",
    category: "functional",
    feature: "Catalogue",
  });
  const runner = createCaseRunner({
    adapter: adapterFor(page, INFO),
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: INFO, allowedActions: ACTIONS },
    requirements: [search],
    origin: INFO,
    evidenceTrust: "trusted",
  });
  await adapterFor(page, INFO).open(INFO, "desktop");

  const result = await runner.attempt(
    caseFor("R91", "Search the catalogue for bridges", { category: "functional" }),
    0,
    Date.now() + 40_000,
  );
  expect(result.kind, "reason" in result ? result.reason : "").toBe("match");
  await ranker.dispose();
});

test("E: navigation and filtering work on a site with no prices at all", async ({ page }) => {
  const adapter = adapterFor(page, INFO);
  await adapter.open(INFO, "desktop");

  // Nothing on this page is a product, and nothing is invented to make one.
  expect(readCatalogue(await adapter.observe()).products).toEqual([]);

  await adapter.click({ role: "link", name: "Events" });
  expect((await adapter.observe()).origin).toContain("#events");

  await adapter.selectOption({ role: "combobox", name: "Format" }, "Audiobooks");
  const after = await adapter.observe();
  expect(after.visibleText).toContain("2 items");
  expect(after.visibleText).not.toContain("The Riverside Year");
});

test("E: a form states its own validation message, and the page says so", async ({ page }) => {
  const adapter = adapterFor(page, INFO);
  await adapter.open(INFO, "desktop");

  await adapter.fill({ role: "textbox", name: "Email address" }, "not-an-address");
  await adapter.click({ role: "button", name: "Request a card" });
  const after = await adapter.observe();

  expect(after.messages ?? []).toContain("Enter a valid email address.");
  expect(after.visibleText).toContain("Enter a valid email address.");
});

test("E: the state of a control is observed, not assumed", async ({ page }) => {
  const adapter = adapterFor(page, INFO);
  await adapter.open(INFO, "desktop");
  const before = await adapter.observe();
  expect(before.disabledControls ?? []).toContain("Reserve selected");

  await page.getByRole("checkbox", { name: "Letters from Westfield" }).check();
  const after = await adapter.observe();
  expect(after.disabledControls ?? []).not.toContain("Reserve selected");
});

// ---------------------------------------------------------------------------
// F — a page where unchecked is the only honest answer
// ---------------------------------------------------------------------------

test("F: a commerce requirement on a page with nothing to buy comes back unchecked", async ({
  page,
}) => {
  const ranker = await createRanker({ modelPath: "models" });
  const rule = requirement({
    id: "R92",
    text: "Free delivery from ₹999",
    expected: "Delivery is free when the subtotal is ₹999 or more, and costs ₹99 below ₹999.",
  });
  const runner = createCaseRunner({
    adapter: adapterFor(page, AMBIGUOUS),
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: AMBIGUOUS, allowedActions: ACTIONS },
    requirements: [rule],
    origin: AMBIGUOUS,
    evidenceTrust: "trusted",
  });
  await adapterFor(page, AMBIGUOUS).open(AMBIGUOUS, "desktop");

  const result = await runner.attempt(caseFor("R92", "Free delivery on ₹999"), 0, Date.now() + 30_000);
  expect(result.kind === "blocked" || result.kind === "interaction_failed").toBe(true);
  const reason = "reason" in result ? result.reason : "";
  // It says what it could not do. It does not report a pass, a failure, or a
  // product that is not there.
  expect(reason.length).toBeGreaterThan(20);
  expect(readCatalogue(await adapterFor(page, AMBIGUOUS).observe()).products).toEqual([]);
  await ranker.dispose();
});

test("F: the accounts on the page are not read as a catalogue of products", async ({ page }) => {
  const adapter = adapterFor(page, AMBIGUOUS);
  await adapter.open(AMBIGUOUS, "desktop");
  const observation = await adapter.observe();

  // The figures are there in the text; none of them becomes a product, because
  // every one of them is a ledger line.
  expect(observation.visibleText).toContain("Turnover");
  expect(readCatalogue(observation).products).toEqual([]);
  expect(parseMoney("1,284,000")).toBeNull();
});

// ---------------------------------------------------------------------------
// A model may suggest; it never decides
// ---------------------------------------------------------------------------

test("a structured proposal is validated against the real page before it is used", async ({
  page,
}) => {
  const adapter = adapterFor(page, INFO);
  await adapter.open(INFO, "desktop");
  const observation = await adapter.observe();
  const ask = requirement({
    id: "R93",
    text: "Visitors can look for a title in the catalogue",
    expected: "A visitor can look for a title and see what matched.",
  });
  const request = proposalRequestFor(ask, observation, GENERIC_INTENTS);
  // Only names and headings travel: no markup, no values, no page text.
  expect(request.controls).toContain("Search the catalogue");
  expect(JSON.stringify(request)).not.toContain("<");

  const context = {
    observation,
    policy: { approvedOrigin: INFO, allowedActions: ACTIONS },
    permitted: GENERIC_INTENTS,
    objective:
      "Visitors can look for a title in the catalogue. A visitor can look for a title and see what matched, including bridges.",
    actionsLeft: 12,
    timeLeftMs: 30_000,
  };
  const good = validateProposal(
    { intent: "search_content", controls: ["Search the catalogue"], subject: "bridges" },
    context,
  );
  expect(good.accepted).toBe(true);

  // A control nobody can see is refused, however confident the answer sounded.
  const invented = validateProposal(
    { intent: "search_content", controls: ["Buy it now"] },
    context,
  );
  expect(invented.accepted).toBe(false);
  expect("reason" in invented ? invented.reason : "").toContain("not on the page");

  // So is a capability outside the permitted set, and so is a verdict.
  expect(validateProposal({ intent: "coupon_cap" }, context).accepted).toBe(false);
  expect(validateProposal({ verdict: "pass" }, context).accepted).toBe(false);
});

// ---------------------------------------------------------------------------
// Recovery and early termination, measured on a real browser
// ---------------------------------------------------------------------------

test("a failed first strategy is followed by a different one that succeeds", async ({ page }) => {
  const ranker = await createRanker({ modelPath: "models" });
  const find = requirement({
    id: "R94",
    text: "The catalogue shows the “Ridge Pack”",
    expected: "The “Ridge Pack” is listed in the catalogue.",
    category: "functional",
    feature: "Catalogue",
  });
  const adapter = adapterFor(page, JS);
  const runner = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: JS, allowedActions: ACTIONS },
    requirements: [find],
    origin: JS,
    evidenceTrust: "trusted",
  });
  // Longer than a freshly opened page is given, so the first pass genuinely
  // sees nothing. Nothing about the page is made to fail on purpose.
  await adapter.open(`${JS}?delay=17500`, "desktop");

  const testCase = caseFor("R94", "Find the Ridge Pack", { category: "functional" });
  const first = await runner.attempt(testCase, 0, Date.now() + 20_000);
  // The first pass neither finds the product nor reports it missing: the page
  // had not finished arriving, and that is what it says.
  expect(first.kind).toBe("interaction_failed");
  const firstStrategy = "diagnostics" in first ? (first.diagnostics?.strategy ?? "") : "";
  expect(firstStrategy).toMatch(/First pass/);
  expect("diagnostics" in first ? first.diagnostics?.code : undefined).toBe("PAGE_LOAD_TIMEOUT");

  const second = await runner.attempt(testCase, 1, Date.now() + 40_000);
  // A recovery that repeats the first attempt is no recovery: the second pass
  // waited for the page instead of reading it again at once, and that is what
  // succeeded. The wait is recorded in the case's own actions.
  expect(second.kind, "reason" in second ? second.reason : "").toBe("match");
  const actions = ("actions" in second ? second.actions : []) ?? [];
  expect(actions.join(" ")).toMatch(/Waited \d+ms for the page/);
  await ranker.dispose();
});

test("an objective this catalogue cannot reach is ended before anything is pressed", async ({
  page,
}) => {
  const ranker = await createRanker({ modelPath: "models" });
  const rule = requirement({
    id: "R95",
    text: "Free delivery from ₹500",
    expected: "Delivery is free when the subtotal is ₹500 or more, and costs ₹49 below ₹500.",
  });
  const plan = planTests({ requirements: [rule], categories: ["business_rules"], viewports: ["desktop"] });
  const exact = plan.cases.find((entry) => entry.target?.amountPaise === 50_000);
  expect(exact, "no case at exactly ₹500 was planned").toBeDefined();
  if (exact === undefined) return;

  const adapter = adapterFor(page, JS);
  const runner = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: JS, allowedActions: ACTIONS },
    requirements: [rule],
    origin: JS,
    evidenceTrust: "trusted",
  });
  await adapter.open(JS, "desktop");

  const result = await runner.attempt(exact, 0, Date.now() + 30_000);
  // ₹450, ₹1,250 and ₹4,800 cannot be combined into ₹500. That is settled by a
  // bounded search, said plainly, and the case stops there.
  expect(result.kind).toBe("blocked");
  expect("diagnostics" in result ? result.diagnostics?.code : undefined).toBe("CART_TARGET_UNREACHABLE");
  const reason = "reason" in result ? result.reason : "";
  expect(reason).toContain("No combination of the products on sale reaches exactly ₹500");
  expect(reason).toContain("nearest any cart can make");
  // Nothing was added, so no cart was built at the wrong figure.
  expect((await adapter.observe()).visibleText).toContain("Subtotal: ₹0");
  await ranker.dispose();
});

test("a provider that fails or answers nonsense changes nothing", async ({ page }) => {
  const ranker = await createRanker({ modelPath: "models" });
  const ask = requirement({
    id: "R96",
    text: "Searching the catalogue for “bridges” shows only the matching items",
    expected: "After searching for “bridges”, only the matching catalogue entries remain.",
    category: "functional",
    feature: "Catalogue",
  });
  const adapter = adapterFor(page, INFO);
  const runner = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: INFO, allowedActions: ACTIONS },
    requirements: [ask],
    origin: INFO,
    evidenceTrust: "trusted",
    proposer: {
      propose: async () => {
        throw new Error("the provider is unavailable");
      },
    },
  });
  await adapter.open(INFO, "desktop");

  const result = await runner.attempt(
    caseFor("R96", "Search the catalogue for bridges", { category: "functional" }),
    0,
    Date.now() + 40_000,
  );
  // The deterministic reading of the requirement stands on its own.
  expect(result.kind, "reason" in result ? result.reason : "").toBe("match");
  await ranker.dispose();
});

// ---------------------------------------------------------------------------
// G — the same rule, one shop, four currencies, through the production path
//     (requirement → planner → approved input → case runner → real Chrome)
// ---------------------------------------------------------------------------

const SHOP = `${SITES}/shop`;

/** The whole production path for one monetary rule on one shop. */
async function runMonetaryRule(
  page: Page,
  url: string,
  rule: Requirement,
  figure: number,
): Promise<{ readonly kind: string; readonly detail: string; readonly title: string }> {
  const plan = planTests({
    requirements: [rule],
    categories: ["business_rules"],
    viewports: ["desktop"],
  });
  const exact = plan.cases.find((entry) => entry.target?.amountPaise === figure);
  expect(exact, `no case at exactly ${String(figure)} was planned`).toBeDefined();
  if (exact === undefined) throw new Error("unreachable");

  const ranker = await createRanker({ modelPath: "models" });
  const adapter = adapterFor(page, url);
  const runner = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: url, allowedActions: [...ACTIONS, "set_quantity", "check_delivery"] },
    requirements: [rule],
    origin: url,
    evidenceTrust: "trusted",
  });
  await adapter.open(url, "desktop");
  const result = await runner.attempt(exact, 0, Date.now() + 50_000);
  await ranker.dispose();
  return {
    kind: result.kind,
    detail:
      "reason" in result
        ? result.reason
        : `${"expected" in result ? result.expected : ""} / ${"observed" in result ? result.observed : ""}`,
    title: exact.title,
  };
}

const deliveryRule = (id: string, written: string): Requirement =>
  requirement({
    id,
    text: `Free delivery on orders of ${written} or more`,
    expected: `An order whose goods reach ${written} is delivered free, and delivery costs the stated charge below that.`,
    category: "business_rules",
    feature: "Delivery",
    constraints: [`Delivery otherwise costs ${written.startsWith("₹") ? "₹4.95" : written.includes("€") ? "4,95 €" : "US$4.95"}.`],
  });

test("G: a dollar rule is planned, built and judged in dollars on a dollar shop", async ({
  page,
}) => {
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd`,
    deliveryRule("R200", "US$25.00"),
    2500,
  );
  // The case was written, and named, in the document's own currency.
  expect(outcome.title).toContain("$25");
  expect(outcome.kind, outcome.detail).toBe("match");
  expect(outcome.detail).toContain("$25");
  // Nothing rupee-shaped travelled with it.
  expect(outcome.detail).not.toContain("₹");
});

test("G: the same rule in euros, with decimal commas and a suffix mark", async ({ page }) => {
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=eur`,
    requirement({
      id: "R201",
      text: "Free delivery on orders of 25,00 € or more",
      expected:
        "An order whose goods reach 25,00 € is delivered free, and delivery costs the stated charge below that.",
      category: "business_rules",
      feature: "Delivery",
      constraints: ["Delivery otherwise costs 4,95 €."],
    }),
    2500,
  );
  expect(outcome.title).toContain("25 €");
  expect(outcome.kind, outcome.detail).toBe("match");
  expect(outcome.detail).toContain("25 €");
});

test("G: a shop that charges above its own threshold is caught in dollars", async ({ page }) => {
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd&broken=1`,
    deliveryRule("R202", "US$25.00"),
    2500,
  );
  expect(outcome.kind, outcome.detail).toBe("mismatch");
  expect(outcome.detail).toContain("free delivery");
  expect(outcome.detail).toContain("$4.95");
});

test("G: a bare dollar sign on both sides is compared as written, never converted", async ({ page }) => {
  // Task 7E.2, by Param's decision of 30 Dec 2026. This test used to require
  // "interaction_failed" (nothing judged). The document and the shop now both
  // write "$" and the shop uses no other mark, so the figures are compared as
  // written. Nothing is converted: the expected and observed figures are the
  // document's own "$25" and the shop's own "$" prices. A shop in a different
  // currency is still never judged (the rupee test below), and neither is a
  // shop that prices in more than one.
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=bare`,
    deliveryRule("R203", "$25.00"),
    2500,
  );
  expect(outcome.kind, outcome.detail).toBe("match");
  expect(outcome.detail).toContain("$25");
  expect(outcome.detail).not.toMatch(/US\$|CA\$|A\$|USD|CAD|AUD/);
});

test("G: a bare dollar sign on both sides still catches a shop that breaks its rule", async ({ page }) => {
  // The other half of the same decision: comparing as written must also be
  // able to fail, not only to pass.
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=bare&broken=1`,
    deliveryRule("R204", "$25.00"),
    2500,
  );
  expect(outcome.kind, outcome.detail).toBe("mismatch");
  expect(outcome.detail).toContain("free delivery");
});

test("G: an ambiguous document figure is settled by what the shop itself publishes", async ({
  page,
}) => {
  // The document says "$25.00"; the shop writes "US$25.00". The shop's own
  // evidence settles the mark, and the rule is then judged in that currency.
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd`,
    deliveryRule("R204", "$25.00"),
    2500,
  );
  expect(outcome.kind, outcome.detail).toBe("match");
});

test("G: a rupee rule is never judged against a dollar shop", async ({ page }) => {
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd`,
    deliveryRule("R205", "₹999"),
    99_900,
  );
  expect(outcome.kind, outcome.detail).toBe("interaction_failed");
  expect(outcome.detail).toMatch(/never converts|not known/);
});

test("G: the rupee shop still behaves exactly as the benchmark expects", async ({ page }) => {
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=inr`,
    deliveryRule("R206", "₹2,500.00"),
    250_000,
  );
  expect(outcome.title).toContain("₹2,500");
  expect(outcome.kind, outcome.detail).toBe("match");
  expect(outcome.detail).toContain("₹2,500");
});

// ---------------------------------------------------------------------------
// J — what part of a catalogue can prove, driven through the production path

test("J1: a figure only the next page can reach is not called impossible", async ({ page }) => {
  // The shop shows two of its four products and offers "Next page". US$62.00
  // is reachable only with a product on the second page.
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd&pages=1&free=6200`,
    deliveryRule("R210", "US$62.00"),
    6200,
  );
  expect(outcome.kind, outcome.detail).toBe("interaction_failed");
  expect(outcome.detail).toContain("not read in full");
  expect(outcome.detail).toContain("Next page");
  // No claim about what the shop can or cannot do.
  expect(outcome.detail).not.toContain("No combination of the products on sale");
  expect(outcome.detail).not.toContain("the nearest any cart can make");
});

test("J2: a complete catalogue still proves a figure impossible", async ({ page }) => {
  // The whole catalogue is on the page, nothing offers more, and US$7.00 is
  // below the cheapest product.
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd&free=700`,
    deliveryRule("R211", "US$7.00"),
    700,
  );
  expect(outcome.kind, outcome.detail).toBe("blocked");
  expect(outcome.detail).toContain("No combination of the products on sale");
  expect(outcome.detail).toContain("the nearest any cart can make");
});

test("J3: a cart the visible part can reach is still built and judged", async ({ page }) => {
  // Part of a catalogue is enough to answer a figure that part can reach.
  const outcome = await runMonetaryRule(
    page,
    `${SHOP}?cur=usd&pages=1&free=3750`,
    deliveryRule("R212", "US$37.50"),
    3750,
  );
  expect(outcome.kind, outcome.detail).toBe("match");
  expect(outcome.detail).toContain("$37.50");
});

// ---------------------------------------------------------------------------
// K — a real recovery, run by the coordinator, that succeeds by doing
//     something different

test("K: the coordinator's own recovery finds another way, and the case passes", async ({
  page,
}) => {
  const ranker = await createRanker({ modelPath: "models" });
  const find = requirement({
    id: "R96",
    text: "The catalogue shows the “Ridge Pack”",
    expected: "The “Ridge Pack” is listed in the catalogue.",
    category: "functional",
    feature: "Catalogue",
  });
  const adapter = adapterFor(page, JS);
  const agent = createCaseRunner({
    adapter,
    rank: ranker.rank.bind(ranker),
    policy: { approvedOrigin: JS, allowedActions: ACTIONS },
    requirements: [find],
    origin: JS,
    evidenceTrust: "trusted",
  });
  // The production decorator, exactly as both runners build it: every attempt
  // starts from a freshly opened page and every signal is handed on.
  const runner = freshPageRunner({ inner: agent, adapter, origin: `${JS}?delay=17500` });

  const testCase = caseFor("R96", "Find the Ridge Pack", { category: "functional" });
  const snapshot = await new Coordinator({
    runId: "run-recovery",
    envelope: {
      projectId: "proj-recovery",
      revision: 1,
      approvedOrigin: JS,
      caseIds: [testCase.id],
      viewports: ["desktop"],
      allowedActions: ACTIONS,
      maxInitialCases: 20,
      maxAdaptiveCases: 5,
      maxTotalCases: 25,
      caseTimeLimitMs: 60_000,
      runTimeLimitMs: 900_000,
    },
    cases: [testCase],
    runner,
  }).run();

  const outcome = snapshot.outcomes[0];
  expect(outcome?.status, outcome?.explanation).toBe("passed");

  // The first pass genuinely failed on a page that had not arrived, and the
  // recovery that followed did something else.
  const attempts = outcome?.diagnostics?.attempts ?? outcome?.attempts ?? [];
  expect(attempts.length).toBeGreaterThanOrEqual(2);
  expect(attempts[0]?.outcome).toBe("interaction_failed");
  expect(attempts[0]?.code).toBe("PAGE_LOAD_TIMEOUT");
  expect(attempts[attempts.length - 1]?.outcome).toBe("match");
  // Both approaches are named in what the report publishes, and they differ.
  const strategies = attempts.map((entry) => entry.strategy);
  expect(new Set(strategies).size).toBeGreaterThanOrEqual(2);
  expect(strategies[0]).toMatch(/First pass/);
  expect(strategies[strategies.length - 1]).toMatch(/wait|load/i);

  // One case, one budget: every pass fitted inside the single case limit.
  const spent = attempts.reduce((sum, entry) => sum + entry.durationMs, 0);
  expect(spent).toBeLessThanOrEqual(60_000);
  expect(outcome?.durationMs ?? 0).toBeLessThanOrEqual(60_000);

  await ranker.dispose();
});
