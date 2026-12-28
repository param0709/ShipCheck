import { describe, expect, it } from "vitest";

import { PROPOSAL_INSTRUCTION, buildIntentPrompt, parseIntentRequest } from "../api/intent.js";

/**
 * The endpoint the browser asks for an intent proposal. The key never leaves
 * the server, and what the browser may send is bounded here rather than
 * trusted: a page cannot push a thousand control names, a private value or a
 * capability that is not a capability at all through this door.
 */
describe("the intent endpoint's own door", () => {
  const good = {
    requirement: "The format choice must take effect on the listing",
    expected: "Choosing Audiobooks leaves fewer entries than before",
    controls: ["Format", "Search"],
    headings: ["Catalogue"],
    permitted: ["filter_content", "search_content"],
  };

  it("accepts a well-formed request", () => {
    const parsed = parseIntentRequest(good);
    expect(parsed).not.toBeNull();
    expect(parsed?.controls).toEqual(["Format", "Search"]);
    expect(parsed?.permitted).toEqual(["filter_content", "search_content"]);
  });

  it("refuses anything that is not a request at all", () => {
    expect(parseIntentRequest(null)).toBeNull();
    expect(parseIntentRequest("filter it")).toBeNull();
    expect(parseIntentRequest({ requirement: 1 })).toBeNull();
    expect(parseIntentRequest({ ...good, requirement: "" })).toBeNull();
  });

  it("bounds what a page can send", () => {
    const parsed = parseIntentRequest({
      ...good,
      requirement: "x".repeat(2_000),
      controls: Array.from({ length: 200 }, (_, index) => `Control ${String(index)}`),
      headings: Array.from({ length: 50 }, (_, index) => `Heading ${String(index)}`),
    });
    expect(parsed?.requirement.length).toBe(400);
    expect(parsed?.controls.length).toBe(25);
    expect(parsed?.headings.length).toBe(10);
  });

  it("drops a capability that is not one", () => {
    const parsed = parseIntentRequest({ ...good, permitted: ["filter_content", "drop_database"] });
    expect(parsed?.permitted).toEqual(["filter_content"]);
  });

  it("asks for a structure and forbids a verdict", () => {
    expect(PROPOSAL_INSTRUCTION).toMatch(/one JSON object/i);
    expect(PROPOSAL_INSTRUCTION).toMatch(/never answer with a verdict|never.*verdict/i);
    const prompt = buildIntentPrompt(good);
    expect(prompt).toContain("Format");
    expect(prompt).toContain("filter_content");
    // The prompt is the bounded request and nothing else: no markup, no page
    // text beyond names and headings, no address.
    expect(prompt).not.toContain("<");
    expect(prompt).not.toMatch(/http/i);
  });
});
