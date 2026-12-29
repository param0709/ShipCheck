import { describe, expect, it, vi } from "vitest";

import { cloudRunHistory, cloudRunPlan, watchCloudRun } from "../apps/web/src/run/run-session.js";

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
    expect(history[0]?.runId).toBe("run_1");
    const read = await cloudRunPlan("run_1");
    expect(read?.origin).toBe("https://shop.example");
    vi.unstubAllGlobals();
  });

  it("gives nothing back when the person is not signed in", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 401 })));
    expect(await cloudRunHistory()).toEqual([]);
    expect(await cloudRunPlan("run_1")).toBeNull();
    vi.unstubAllGlobals();
  });
});
