import { describe, expect, it } from "vitest";
import {
  applicable,
  chooseStrategy,
  diagnose,
  givesNothing,
  guardAdapter,
  isIrreversible,
  planRecovery,
  readAssertion,
  validateRecoveryChoice,
  type BrowserAdapter,
  type CaseMemory,
  type Observation,
  type RecoveryRequest,
} from "@shipcheck/core";

const view = { disclosures: 0, places: 0, proposer: false, catalogue: false };

describe("recovery is reasoned from the cause the last pass met", () => {
  it("diagnoses causes from codes and reasons", () => {
    expect(diagnose("TEST_DATA_UNAVAILABLE", "nothing that names X was found")).toBe("content_absent");
    expect(diagnose("TEST_DATA_UNAVAILABLE", "The form did not take the sample entry in “Email”")).toBe("data_unusable");
    expect(diagnose("CONTROL_NOT_FOUND", "")).toBe("control_absent");
    expect(diagnose("AMBIGUOUS_CONTROL", "")).toBe("ambiguous");
    expect(diagnose("PAGE_LOAD_TIMEOUT", "")).toBe("not_settled");
    expect(diagnose("UNKNOWN_EXECUTION_ERROR", "Element is not attached to the DOM")).toBe("stale");
    expect(diagnose(null, "No subtotal was visible.")).toBe("content_absent");
    expect(diagnose(null, "something odd")).toBe("unknown");
  });

  it("offers only moves the page gives something to work with", () => {
    expect(applicable("reveal_hidden", view)).toBe(false);
    expect(applicable("reveal_hidden", { ...view, disclosures: 2 })).toBe(true);
    expect(applicable("relocate", { ...view, places: 3 })).toBe(true);
    expect(applicable("model_proposal", { ...view, places: 3 })).toBe(false);
    expect(applicable("model_proposal", { ...view, places: 3, proposer: true })).toBe(true);
  });

  it("orders moves by cause, waits first on a page that was still loading, and never repeats one", () => {
    const rich = { ...view, disclosures: 1, places: 4 };
    expect(planRecovery("content_absent", rich, new Set())[0]).toBe("reveal_hidden");
    expect(planRecovery("content_absent", { ...rich, catalogue: true }, new Set())[0]).toBe("relocate");
    expect(planRecovery("content_absent", { ...rich, busy: true }, new Set())[0]).toBe("wait_for_content");
    expect(planRecovery("content_absent", rich, new Set(["reveal_hidden"]))[0]).toBe("relocate");
    expect(planRecovery("not_settled", view, new Set(["wait_for_content", "reacquire"]))).toEqual([]);
  });

  it("chooses from the case's own memory and stops when nothing different is left", () => {
    const memory: CaseMemory = { tried: ["First pass: observe the page, act on it, observe again and compare."], progress: [], signature: "s", lastCode: "EMPTY_CATALOGUE", view: { ...view, places: 2 } };
    const first = chooseStrategy(memory, 1);
    expect(first.kind).toBe("relocate");
    expect(first.cause).toBe("content_absent");
    memory.tried.push(first.label);
    const second = chooseStrategy(memory, 2);
    expect(second.kind).toBe("wait_for_content");
    memory.tried.push(second.label);
    memory.tried.push(chooseStrategy(memory, 3).label);
    expect(chooseStrategy(memory, 4).kind).toBe("exhausted");
  });

  it("confirms a mismatch a recovery reached by walking the same path again, never by searching anew", () => {
    const relocated = { kind: "relocate" as const, label: "went elsewhere", cause: "content_absent" as const, move: "relocate" as const };
    const memory: CaseMemory = { tried: ["went elsewhere"], progress: [], signature: "s", lastCode: null, lastOutcome: "mismatch", verdictPath: { strategy: relocated, via: { role: "link", name: "Shop" } } };
    const replay = chooseStrategy(memory, 2);
    expect(replay.kind).toBe("relocate");
    expect(replay.replay).toBe(true);
    // A mismatch the first pass reached is confirmed the way it always was.
    const direct: CaseMemory = { ...memory, verdictPath: { strategy: { kind: "direct", label: "First pass" }, via: null } };
    expect(chooseStrategy(direct, 1).replay).toBeUndefined();
  });
});

describe("one safety gate in front of every press", () => {
  it("knows a commitment by its own name, for any role", () => {
    for (const name of ["Place order", "Confirm booking", "Pay £20.00", "Delete account", "Cancel subscription", "Donate now", "Unsubscribe"]) expect(isIrreversible({ role: "button", name }), name).toBe(true);
    for (const name of ["Book now", "Sign up", "Subscribe", "Buy", "Apply now", "Submit order", "Submit payment"]) expect(isIrreversible({ role: "button", name }), name).toBe(true);
    for (const name of ["Apply", "Apply code", "Add to basket", "Remove", "Continue", "Search", "Send enquiry", "Submit application", "Submit request", "Pay monthly", "Show more", "Cancel"]) expect(isIrreversible({ role: "button", name }), name).toBe(false);
    // A link of these words usually opens a page; only the strong words count there.
    expect(isIrreversible({ role: "link", name: "Book a table" })).toBe(false);
    expect(isIrreversible({ role: "link", name: "Sign up" })).toBe(false);
    expect(isIrreversible({ role: "link", name: "Delete my account" })).toBe(true);
  });

  const fake = (): BrowserAdapter & { pressed: string[]; entered: string[] } => {
    const observation = {
      origin: "http://shop.test/", viewport: "desktop", roles: [], controls: [], visibleText: "", amountsPaise: [], pageState: "Shop", observedAt: new Date().toISOString(),
      facts: { items: [], fields: [], statements: [], tables: [], inputs: [{ name: "Search", type: "search", form: 0, value: "", required: false, disabled: false, complaint: "", options: [], checked: false, described: "" }], buttons: [{ name: "Pay now", nth: 0, form: 0, submits: true, action: "", after: "", afterRole: "", afterNth: 0, disabled: false }], menu: [], titles: [] },
    } as unknown as Observation;
    const adapter = {
      kind: "playwright" as const,
      pressed: [] as string[],
      entered: [] as string[],
      open: async () => undefined,
      observe: async () => observation,
      click: async (target: { name: string }) => { adapter.pressed.push(target.name); return { ok: true as const, observation }; },
      enter: async (target: { name: string }) => { adapter.entered.push(target.name); return { ok: true as const, observation }; },
      fill: async () => ({ ok: true as const, observation }),
      selectOption: async () => ({ ok: true as const, observation }),
      measureOverflow: async () => ({ horizontalOverflowPx: 0 }),
      captureMasked: async () => ({ ok: false as const, reason: "none" }),
      reset: async () => undefined,
      close: async () => undefined,
    };
    return adapter as unknown as BrowserAdapter & { pressed: string[]; entered: string[] };
  };

  it("refuses the press and the Enter that would commit, and lets the rest through", async () => {
    const inner = fake();
    const guarded = guardAdapter(inner);
    expect((await guarded.click({ role: "button", name: "Place order" })).ok).toBe(false);
    expect((await guarded.click({ role: "button", name: "Add to basket" })).ok).toBe(true);
    expect((await guarded.enter?.({ role: "searchbox", name: "Search" }))?.ok).toBe(false);
    expect(inner.pressed).toEqual(["Add to basket"]);
    expect(inner.entered).toEqual([]);
    // Wrapping twice adds nothing, and the adapter's own fields still read through.
    expect(guardAdapter(guarded)).toBe(guarded);
    expect(guarded.kind).toBe("playwright");
  });
});

describe("a model's recovery answer is only ever one of the engine's own moves", () => {
  const request: RecoveryRequest = {
    requirement: "The hours page says we open at 9am.", expected: "", stoppedBecause: "not found", headings: [],
    options: [{ id: "link-1", move: "open_link", name: "Opening hours", role: "link" }, { id: "wait", move: "wait", name: "", role: "" }],
  };
  it("accepts an offered id", () => {
    const verdict = validateRecoveryChoice({ choice: "link-1", why: "it names the hours" }, request);
    expect(verdict.accepted).toBe(true);
  });
  it("refuses anything else: an invented id, a control name, prose, a verdict", () => {
    for (const answer of [{ choice: "link-9" }, { choice: "Delete account" }, "open the hours page", null, { verdict: "pass" }]) {
      expect(validateRecoveryChoice(answer, request).accepted).toBe(false);
    }
    const unsafe = { ...request, options: [{ id: "link-1", move: "open_link" as const, name: "Place order", role: "button" }] };
    expect(validateRecoveryChoice({ choice: "link-1" }, unsafe).accepted).toBe(false);
  });
});

describe("requirement reading that holds across sites", () => {
  const first = (text: string) => readAssertion(text, "").claims[0];
  it("reads a possessive as the thing and its attribute", () => {
    expect(first("The Flex tariff's standing charge is 53p per day.")).toMatchObject({ kind: "attribute", entity: "Flex tariff", attribute: "standing charge" });
  });
  it("reads a price stated from a figure as that thing's price", () => {
    expect(first("The fleet page lists the Compact class from £34 per day.")).toMatchObject({ entity: "Compact class", attribute: "price" });
  });
  it("reads a count stated with a verb", () => {
    expect(first("The Estate seats 5 people.")).toMatchObject({ kind: "attribute", entity: "Estate", attribute: "seats", expected: { value: 5 } });
  });
  it("asks for the director, not the name, in “the name of its director”", () => {
    expect(first("Opening a film shows the name of its director.")).toMatchObject({ attribute: "director" });
  });
  it("names the button, not the form it sits on", () => {
    expect(first("The Continue button on the driver details form stays disabled until the rental terms are accepted.")).toMatchObject({ kind: "state", control: "Continue" });
  });
  it("reads refusals said of a tool other than a form", () => {
    expect(first("The cost calculator refuses an annual usage of 0 with a message.")).toMatchObject({ kind: "refusal", field: "annual usage" });
    expect(first("The cost calculator turns away a usage figure that contains letters.")).toMatchObject({ kind: "refusal", field: "usage figure" });
    expect(first("The contact form will not send an empty message and says why.")).toMatchObject({ kind: "refusal", field: "message" });
  });
  it("reads what a listing is named by", () => {
    expect(first("The power cuts page lists the current power cut in Hexham.")).toMatchObject({ attribute: "Hexham" });
  });
  it("treats a field that gives nothing as giving no value", () => {
    for (const value of ["Ask in store", "Call for price", "To be confirmed", "—", "N/A", "Coming soon"]) expect(givesNothing(value), value).toBe(true);
    for (const value of ["2.5 m", "Full sun", "Ask Me Anything (book)"]) expect(givesNothing(value), value).toBe(false);
  });
});
