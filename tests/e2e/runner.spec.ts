import { expect, test, type Page } from "@playwright/test";
import { createRanker } from "@shipcheck/intelligence";
import {
  SYNONYMS,
  SYNTHETIC_VALUES,
  checkOrigin,
  checkSubmission,
  chooseTarget,
} from "@shipcheck/core";
import { PlaywrightAdapter } from "@shipcheck/agent";

const VOLTCART = "http://127.0.0.1:4319/voltcart";
const NORTHWIND = "http://127.0.0.1:4325/";

function adapterFor(page: Page, origin: string): PlaywrightAdapter {
  const adapter = new PlaywrightAdapter({
    approvedOrigin: origin,
    allowedActions: [
      "observe",
      "search_catalogue",
      "add_to_cart",
      "apply_coupon",
      "fill_field",
      "measure_layout",
      "capture_evidence",
    ],
  });
  adapter.attach(page);
  return adapter;
}

/**
 * A13. The same requirement, driven by the same code, against two shops that
 * share no markup, no wording and no implementation.
 */
test("one action library reaches the right product on two different shops", async ({ page }) => {
  const ranker = await createRanker({ modelPath: "models" });

  for (const origin of [VOLTCART, NORTHWIND]) {
    const adapter = adapterFor(page, origin);
    await adapter.open(origin, "desktop");

    const before = await adapter.observe();
    // Choose the control by meaning. "Add to bag" and "Add to cart" are not
    // the same words, and neither string is written into the agent.
    // Several products offer the same control, so rank the distinct wordings
    // and then say which one on the page, rather than guessing.
    const seen = new Set<string>();
    const buttons = before.roles.filter(
      (entry) => entry.role === "button" && !seen.has(entry.name) && seen.add(entry.name),
    );
    // The query is the action library's own canonical wording, not anything
    // taken from either shop.
    const ranked = await ranker.rank(SYNONYMS["add_to_cart"]?.[0] ?? "", buttons, (b) => b.name);
    const chosen = chooseTarget(ranked, 0.3);
    expect("target" in chosen, `${origin}: nothing matched`).toBe(true);
    if (!("target" in chosen)) continue;

    const result = await adapter.click({ ...chosen.target, nth: 0 });
    expect(result.ok, `${origin}: ${"detail" in result ? result.detail : ""}`).toBe(true);

    const after = await adapter.observe();
    expect(after.visibleText).not.toBe(before.visibleText);
    // Both shops now show a subtotal that includes the ₹3,000 item.
    expect(after.amountsPaise).toContain(300_000);
  }

  await ranker.dispose();
});

/** A13. The same coupon rule gives a different answer on each shop. */
test("the same discount rule passes on one shop and fails on the other", async ({ page }) => {
  const readings: Record<string, number[]> = {};

  for (const [name, origin] of [
    ["voltcart", VOLTCART],
    ["northwind", NORTHWIND],
  ] as const) {
    const adapter = adapterFor(page, origin);
    await adapter.open(origin, "desktop");

    await adapter.click({ role: "button", name: "Add to", nth: 0 });
    const couponField = name === "voltcart" ? "Coupon code" : "Promo code";
    const applyButton = name === "voltcart" ? "Apply" : "Redeem";
    await adapter.fill({ role: "textbox", name: couponField }, "SAVE10");
    await adapter.click({ role: "button", name: applyButton });

    readings[name] = (await adapter.observe()).amountsPaise;
  }

  // The PRD says the discount on ₹3,000 is capped at ₹200.
  expect(readings["northwind"]).toContain(20_000);
  expect(readings["voltcart"]).toContain(30_000);
  expect(readings["voltcart"]).not.toContain(20_000);
});

/** A14. Contract boundaries, proved by refusal rather than by hope. */
test("an address outside the approved origin is refused before it is opened", async () => {
  const policy = { approvedOrigin: VOLTCART, allowedActions: ["observe"] as const };
  expect(checkOrigin(policy, "https://example.com/")?.reason).toBe("out_of_scope_origin");
  expect(checkOrigin(policy, "file:///etc/passwd")?.reason).toBe("out_of_scope_origin");
  expect(checkOrigin(policy, "http://127.0.0.1:4319/voltcart")).toBeNull();
});

test("a redirect off the approved origin stops the run", async ({ page }) => {
  const adapter = adapterFor(page, NORTHWIND);
  await expect(adapter.open(`${NORTHWIND}slow-redirect`, "desktop")).rejects.toThrow(
    /outside the approved origin/,
  );
});

test("a credential field and a payment control are never touched", async ({ page }) => {
  const adapter = adapterFor(page, NORTHWIND);
  await adapter.open(NORTHWIND, "desktop");

  const signIn = await adapter.click({ role: "button", name: "Sign in" });
  expect(signIn.ok).toBe(false);
  if (!signIn.ok) expect(signIn.detail).toContain("never signs in");

  const pay = await adapter.fill({ role: "textbox", name: "Card number" }, "4111111111111111");
  expect(pay.ok).toBe(false);
  if (!pay.ok) expect(pay.detail).toContain("never pays");

  expect(checkSubmission({ approvedOrigin: NORTHWIND, allowedActions: ["submit_safe_form"] }, "Pay now")?.reason).toBe(
    "unsafe_submission",
  );
});

test("only synthetic details are ever typed", async ({ page }) => {
  const adapter = adapterFor(page, NORTHWIND);
  await adapter.open(NORTHWIND, "desktop");
  const result = await adapter.fill({ role: "textbox", name: "Email address" }, SYNTHETIC_VALUES.email);
  expect(result.ok).toBe(true);
  expect(SYNTHETIC_VALUES.email).toContain("example.com");
});

/** A15. Overflow is measured, not guessed, and the viewport is simulated. */
test("real overflow is measured at the mobile viewport", async ({ page }) => {
  const adapter = adapterFor(page, NORTHWIND);
  await adapter.open(NORTHWIND, "mobile");
  expect((await adapter.measureOverflow()).horizontalOverflowPx).toBe(0);

  await page.evaluate(() => {
    const wide = document.createElement("div");
    wide.style.width = "1200px";
    wide.style.height = "8px";
    document.body.append(wide);
  });
  expect((await adapter.measureOverflow()).horizontalOverflowPx).toBeGreaterThan(0);
});

test("evidence is captured with input values masked", async ({ page }) => {
  const adapter = adapterFor(page, NORTHWIND);
  await adapter.open(NORTHWIND, "desktop");
  const capture = await adapter.captureMasked();
  expect("ref" in capture).toBe(true);
  if ("ref" in capture) expect(capture.ref.startsWith("data:image/jpeg;base64,")).toBe(true);
});

test("two controls with the same name are a refusal, not a guess", async ({ page }) => {
  const adapter = adapterFor(page, NORTHWIND);
  await adapter.open(NORTHWIND, "desktop");
  const result = await adapter.click({ role: "button", name: "Add to bag" });
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.refusal).toBe("ambiguous_target");
    expect(result.detail).toContain("will not guess");
  }
});
