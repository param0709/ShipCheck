import { describe, expect, it, vi } from "vitest";

import { cloudRunHistory, cloudRunPlan, startCloudRun, watchCloudRun } from "../apps/web/src/run/run-session.js";

/**
 * What the page does with a run it did not start. Progress is read by cursor,
 * each event is counted once, a gap is reported rather than hidden, and the
 * report is fetched only when the service says there is one.
 */

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const RUN = {
  runId: "run_1",
  origin: "https://shop.example",
  createdAt: "2026-12-29T00:00:00.000Z",
  state: "running",
  stateDetail: "Running",
  progress: {
    processed: 1,
    scheduled: 3,
    passed: 1,
    failed: 0,
    unchecked: 0,
    state: "running",
    currentCaseId: "TC01",
    currentAction: "Reading the page",
    activeMs: 1_200,
  },
  failureReason: null,
  rankerMode: "semantic",
  hasReport: false,
};


describe("AI consent on the hosted run request", () => {
  it("only requests page-context sharing when the separate agreement is provided", async () => {
    const requests: Array<Record<string, unknown>> = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as { run: Record<string, unknown> };
      requests.push(body.run);
      return answer({ run: RUN });
    }));
    const input = { mode: "external", frame: null, origin: RUN.origin, envelope: {}, cases: [], requirements: [], allowModelPlanning: true } as unknown as Parameters<typeof startCloudRun>[0];
    await startCloudRun(input);
    await startCloudRun({ ...input, allowModelPlanning: false, pageContextConsent: "2026-12-31.1" });
    expect(requests[0]).toMatchObject({ allowModelPlanning: true });
    expect(requests[0]).not.toHaveProperty("allowPageContext");
    expect(requests[1]).toMatchObject({ allowModelPlanning: true, allowPageContext: true, pageContextConsent: "2026-12-31.1" });
    vi.unstubAllGlobals();
  });
});

describe("following a cloud run from the page", () => {
  it("asks for the events after the last one it saw and counts each once", async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("since=-1")) {
        return answer({ run: RUN, events: [{ sequence: 0, at: "t", kind: "state", detail: "a" }], gap: false });
      }
      return answer({ run: RUN, events: [{ sequence: 1, at: "t", kind: "state", detail: "b" }], gap: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const session = watchCloudRun("run_1");
    expect(session.kind).toBe("cloud");
    const first = await session.read();
    expect(first.events).toHaveLength(1);
    expect(first.progress.passed).toBe(1);
    const second = await session.read();
    expect(second.events.map((event) => event.sequence)).toEqual([0, 1]);
    expect(calls[1]).toContain("since=0");
    expect(second.snapshot).toBeNull();
    vi.unstubAllGlobals();
  });

  it("fetches the report once, and only when there is one", async () => {
    const snapshot = { runId: "r", cases: [], outcomes: [], startedAt: "t", finishedAt: "t" };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/report")) return answer({ snapshot });
      return answer({ run: { ...RUN, state: "completed", hasReport: true }, events: [], gap: false });
    });
    vi.stubGlobal("fetch", fetchMock);

    const session = watchCloudRun("run_1");
    const reading = await session.read();
    expect(reading.snapshot).not.toBeNull();
    const again = await session.read();
    expect(again.snapshot).not.toBeNull();
    const reports = fetchMock.mock.calls.filter(([url]) => String(url).includes("/report"));
    expect(reports).toHaveLength(1);
    vi.unstubAllGlobals();
  });

  it("says so when the service reports a gap rather than pretending the events are whole", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer({ run: RUN, events: [{ sequence: 7, at: "t", kind: "state", detail: "x" }], gap: true })),
    );
    const reading = await watchCloudRun("run_1").read();
    expect(reading.gap).toBe(true);
    vi.unstubAllGlobals();
  });

  it("reads the history and the plan a resumed run needs", async () => {
    const plan = {
      origin: "https://shop.example",
      envelope: { projectId: "p", revision: 1 },
      cases: [{ id: "TC01" }],
      requirements: [{ id: "R1" }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        String(input).includes("/plan") ? answer({ plan }) : answer({ runs: [RUN] }),
      ),
    );
    const history = await cloudRunHistory();
    expect(history.ok).toBe(true);
    if (!history.ok) throw new Error(history.reason);
    expect(history.runs[0]?.runId).toBe("run_1");
    const read = await cloudRunPlan("run_1");
    expect(read?.origin).toBe("https://shop.example");
    vi.unstubAllGlobals();
  });

  it("says a history could not be read rather than showing it as empty", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    // An empty list meant "you have never run anything", which is a different
    // statement from "your runs could not be read", and the second one was
    // being told as the first.
    const history = await cloudRunHistory();
    expect(history.ok).toBe(false);
    if (history.ok) throw new Error("expected a failure");
    expect(history.reason).toContain("Sign in");
    expect(await cloudRunPlan("run_1")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("says so when the service cannot be reached at all", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("network down"))),
    );
    const history = await cloudRunHistory();
    expect(history.ok).toBe(false);
    if (history.ok) throw new Error("expected a failure");
    expect(history.reason).toContain("could not be reached");
    vi.unstubAllGlobals();
  });
});

describe("a control that did not take effect says so", () => {
  it("refuses to pretend a cloud run can be paused", async () => {
    const session = watchCloudRun("run_1");
    expect(session.controls.pause).toBe(false);
    expect(session.controls.cancel).toBe(true);
    await expect(session.control("pause")).rejects.toThrow(/cannot be paused/u);
  });

  it("reports a cancel the service refused instead of passing in silence", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer({ error: "already_finished" }, 409)),
    );
    const session = watchCloudRun("run_1");
    await expect(session.control("cancel")).rejects.toThrow(/already finished/u);
    vi.unstubAllGlobals();
  });

  it("reports a cancel that failed for any other reason", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    const session = watchCloudRun("run_1");
    await expect(session.control("cancel")).rejects.toThrow(/still going/u);
    vi.unstubAllGlobals();
  });

  it("accepts a cancel the service accepted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer({ ok: true })));
    const session = watchCloudRun("run_1");
    await expect(session.control("cancel")).resolves.toBeUndefined();
    vi.unstubAllGlobals();
  });
});

describe("a report that could not be fetched is not a lost run", () => {
  it("says the result is stored and can be fetched again", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.includes("/events")) {
          return answer({
            run: { ...RUN, state: "completed", stateDetail: "finished", hasReport: true },
            events: [],
            nextSequence: 0,
          });
        }
        // The report itself is momentarily unavailable.
        return new Response("", { status: 503 });
      }),
    );
    const session = watchCloudRun("run_1");
    const reading = await session.read();
    expect(reading.ended).toBe(true);
    expect(reading.snapshot).toBeNull();
    expect(reading.reportUnavailable).toContain("can be tried again");
    // And nothing suggests the run should be repeated.
    expect(reading.reportUnavailable).not.toContain("run it again");
    expect(calls.some((url) => url.includes("/report"))).toBe(true);
    vi.unstubAllGlobals();
  });
});
