import { useCallback, useEffect, useState } from "react";

import { cloudRunHistory, cloudRunPlan, type CloudRunView } from "../run/run-session.js";
import { useSession } from "./session.js";

const ACTIVE = new Set(["created", "queued", "dispatching", "running", "cancellation_requested"]);

/** How many runs the list shows before the rest are behind "Show all". */
const FIRST_PAGE = 5;

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function when(iso: string | undefined): string {
  if (iso === undefined) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleString();
}

/**
 * The runs this person has in the cloud. A run does not belong to a tab: it
 * belongs to the person, carries on when the page is closed, and is picked up
 * again from here. Nothing is shown that the service did not report.
 *
 * Two earlier faults are fixed here. A failed read was shown as no runs at
 * all, so a service that could not be reached looked like a person who had
 * never run anything; and only the five newest runs could ever be reached,
 * with no way to see the rest.
 */
export function CloudRuns(): JSX.Element | null {
  const session = useSession();
  const [runs, setRuns] = useState<readonly CloudRunView[] | null>(null);
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback((): void => {
    setLoading(true);
    void cloudRunHistory()
      .then((history) => {
        setLoading(false);
        if (history.ok) {
          setRuns(history.runs);
          setUnavailable(null);
          return;
        }
        setRuns(null);
        setUnavailable(history.reason);
      })
      .catch(() => {
        setLoading(false);
        setRuns(null);
        setUnavailable("Your earlier runs could not be read just now.");
      });
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const resume = (runId: string): void => {
    setProblem(null);
    void cloudRunPlan(runId)
      .then((plan) => {
        if (plan === null) {
          setProblem(
            "That run's plan could not be read, so it cannot be followed here. Nothing about the run itself has changed.",
          );
          return;
        }
        session.resumeCloudRun({ runId, ...plan });
      })
      .catch(() => {
        setProblem("That run's plan could not be read just now. Try again in a moment.");
      });
  };

  // A read that failed is not an empty history, and it says so.
  if (unavailable !== null) {
    return (
      <section className="mt-8 rounded-card border border-hairline p-4" aria-label="Your runs">
        <h2 className="text-sm font-semibold">Your runs</h2>
        <p className="mt-2 text-sm text-[#B54708]">{unavailable}</p>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="mt-3 rounded-card border border-hairline px-3 py-1 text-sm font-medium disabled:opacity-40"
        >
          {loading ? "Trying…" : "Try again"}
        </button>
      </section>
    );
  }

  if (runs === null || runs.length === 0) return null;

  const shown = showAll ? runs : runs.slice(0, FIRST_PAGE);

  return (
    <section className="mt-8 rounded-card border border-hairline p-4" aria-label="Your runs">
      <h2 className="text-sm font-semibold">
        Your runs <span className="font-normal text-muted">({runs.length})</span>
      </h2>
      <ul className="mt-3 space-y-2 text-sm">
        {shown.map((run) => (
          <li key={run.runId} className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-muted">
              {hostOf(run.origin)} · {run.stateDetail}
              {when(run.createdAt) === "" ? "" : ` · ${when(run.createdAt)}`}
            </span>
            {ACTIVE.has(run.state) || run.hasReport ? (
              <button
                type="button"
                onClick={() => {
                  resume(run.runId);
                }}
                className="rounded-card border border-hairline px-3 py-1 text-sm font-medium"
              >
                {ACTIVE.has(run.state) ? "Follow this run" : "Open the report"}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {runs.length > FIRST_PAGE ? (
        <button
          type="button"
          onClick={() => {
            setShowAll((open) => !open);
          }}
          className="mt-3 text-sm font-medium text-action underline"
        >
          {showAll ? `Show the ${String(FIRST_PAGE)} newest` : `Show all ${String(runs.length)}`}
        </button>
      ) : null}
      {problem === null ? null : (
        <p role="alert" className="mt-3 text-sm text-[#B42318]">
          {problem}
        </p>
      )}
    </section>
  );
}
