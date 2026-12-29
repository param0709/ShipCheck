import { describe, expect, it } from "vitest";

import { Discovery, capabilitiesOf, structuredItemsOf, type Observation } from "@shipcheck/core";

/**
 * §12B — bounded website discovery.
 *
 * Discovery is fed synthetic observations drawn from several unrelated kinds of
 * site (a jobs board, a help centre, a courses catalogue, an events listing).
 * No production code and no assertion here names a benchmark fixture: these are
 * hand-built page shapes, exercised through the public discovery API.
 */

let clock = 1_000;
const now = (): number => clock;

function observation(partial: Partial<Observation>): Observation {
  return {
    origin: "https://example.test/",
    viewport: "desktop",
    roles: [],
    controls: [],
    visibleText: "",
    amountsPaise: [],
    pageState: "ready",
    observedAt: new Date(clock).toISOString(),
    ...partial,
  } as Observation;
}

const control = (role: string, name: string, extra: Partial<Observation["controls"][number]> = {}) => ({
  role,
  name,
  value: "",
  options: [],
  ...extra,
});

describe("capability detection from a single observation", () => {
  it("finds controls a run had never been told about", () => {
    // A jobs board: a search box, a city filter, a sort control, pagination.
    const caps = capabilitiesOf(
      observation({
        pageState: "jobs-list",
        visibleText: "Open roles",
        headings: ["Open roles"],
        controls: [
          control("searchbox", "Search roles"),
          control("combobox", "City", { options: ["All cities", "London", "Berlin", "Remote"] }),
          control("combobox", "Sort by", { options: ["Relevance", "Newest first", "Oldest first"] }),
          control("button", "Next page"),
          control("link", "Engineering"),
        ],
      }),
    ).map((entry) => `${entry.cap.kind}:${entry.cap.label}`);

    expect(caps).toContain("search:Search roles");
    expect(caps).toContain("filter:City");
    expect(caps).toContain("sort:Sort by");
    expect(caps).toContain("pagination:Next page");
    expect(caps).toContain("navigation:Engineering");
  });

  it("reads form fields with their constraints, for safe input", () => {
    const readings = capabilitiesOf(
      observation({
        pageState: "contact",
        controls: [
          control("textbox", "Email address", { value: "you@example.com" }),
          control("spinbutton", "Quantity"),
        ],
        disabledControls: ["Submit"],
      }),
    );
    const email = readings.find((r) => r.cap.label === "Email address");
    expect(email?.cap.kind).toBe("form_field");
    expect(email?.cap.constraints?.role).toBe("textbox");
    expect(email?.cap.constraints?.placeholder).toBe("you@example.com");
  });

  it("identifies repeated non-commerce items with their attributes", () => {
    // A courses catalogue: no prices, dates and locations instead.
    const items = structuredItemsOf(
      observation({
        pageState: "courses",
        repeatedGroups: [
          ["Intro to Statistics", "Starts 2026-02-01", "Remote", "Enrolling"],
          ["Advanced Calculus", "Starts 2026-03-15", "London", "Waitlist"],
        ],
      }),
    );
    expect(items).toHaveLength(2);
    expect(items[0]?.title).toBe("Intro to Statistics");
    expect(items[0]?.date).toBe("Starts 2026-02-01");
    expect(items[0]?.location).toBe("Remote");
    expect(items[0]?.availability).toMatch(/enrolling/i);
    // Nothing invented: no price appears because the page listed none.
    expect(items[0]?.price).toBeUndefined();
  });

  it("prefers structured card data when the page publishes it", () => {
    const items = structuredItemsOf(
      observation({
        pageState: "shop",
        cards: [
          { name: "Desk lamp", priceText: "₹1,299", availability: "in_stock", source: "jsonld" },
        ],
      }),
    );
    expect(items[0]?.provenance).toBe("structure");
    expect(items[0]?.price).toBe("₹1,299");
    expect(items[0]?.confidence).toBeGreaterThanOrEqual(0.9);
  });
});

describe("the run-scoped site map", () => {
  it("keeps relevant navigation and ignores the irrelevant", () => {
    const discovery = new Discovery({ now });
    discovery.observe(
      observation({
        pageState: "home",
        headings: ["Welcome"],
        roles: [
          { role: "link", name: "Events" },
          { role: "link", name: "Privacy policy" },
          { role: "link", name: "Cookie preferences" },
        ],
      }),
      { depth: 0 },
    );
    // A requirement about events keeps the Events link and drops the rest.
    const relevant = discovery.relevantTo("Visitors can reach the events area", { kind: "navigation" }).map((c) => c.label);
    expect(relevant).toContain("Events");
    expect(relevant).not.toContain("Privacy policy");
    expect(relevant).not.toContain("Cookie preferences");
  });

  it("merges equivalent states and will not loop on them", () => {
    const discovery = new Discovery({ now, limits: { maxPages: 8, maxDepth: 3, maxStoredObservations: 32, maxRepeatObservations: 2, maxDurationMs: 120_000 } });
    const page = observation({ pageState: "list", visibleText: "same", controls: [control("searchbox", "Search")] });
    const first = discovery.observe(page);
    expect(first.novel).toBe(true);
    const second = discovery.observe(page);
    expect(second.novel).toBe(false);
    expect(discovery.saturated(page)).toBe(true);
    // The map still has exactly one page, not three.
    expect(discovery.siteMap()).toHaveLength(1);
    expect(discovery.siteMap()[0]?.observations).toBe(2);
  });

  it("terminates within configured limits", () => {
    const discovery = new Discovery({
      now,
      limits: { maxPages: 2, maxDepth: 3, maxStoredObservations: 4, maxRepeatObservations: 2, maxDurationMs: 120_000 },
    });
    // Feed many distinct states; storage stops at maxPages, work at maxStored.
    for (let i = 0; i < 20; i += 1) {
      discovery.observe(observation({ pageState: `p${String(i)}`, visibleText: `body ${String(i)}` }));
    }
    expect(discovery.siteMap().length).toBeLessThanOrEqual(2);
    expect(discovery.exhausted()).toBe(true);
    expect(discovery.stats().stopReason).toMatch(/observation limit/i);
  });

  it("stops discovery when its own time budget is spent, inside the run deadline", () => {
    clock = 1_000;
    const discovery = new Discovery({
      now,
      limits: { maxPages: 8, maxDepth: 3, maxStoredObservations: 100, maxRepeatObservations: 2, maxDurationMs: 5_000 },
    });
    discovery.observe(observation({ pageState: "a" }));
    expect(discovery.exhausted()).toBe(false);
    clock += 6_000;
    expect(discovery.exhausted()).toBe(true);
    expect(discovery.stats().stopReason).toMatch(/time limit/i);
  });

  it("does not follow navigation past the configured depth", () => {
    const discovery = new Discovery({ now });
    const deep = discovery.observe(observation({ pageState: "deep" }), { depth: 9 });
    expect(deep.bounded).toBe(true);
    expect(discovery.siteMap()).toHaveLength(0);
  });
});
