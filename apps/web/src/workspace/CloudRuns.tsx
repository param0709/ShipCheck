import { useEffect, useState } from "react";

import { cloudRunHistory, cloudRunPlan, type CloudRunView } from "../run/run-session.js";
import { useSession } from "./session.js";

const ACTIVE = new Set(["created", "queued", "dispatching", "running", "cancellation_requested"]);

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * The runs this person has in the cloud. A run does not belong to a tab: it
 * belongs to the person, carries on when the page is closed, and is picked up
 * again from here. Nothing is shown that the service did not report.
 */
export function CloudRuns(): JSX.Element | null {
  const session = useSession();
  const [runs, setRuns] = useState<readonly CloudRunView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void cloudRunHistory()
      .then((history) => {
        if (current) setRuns(history);
      })
      .catch(() => {
        if (current) setProblem("Your earlier runs could not be read just now.");
      });
    return () => {
      current = false;
    };
  }, []);

  if (runs === null || runs.length === 0) return problem === null ? null : <p className="text-sm text-muted">{problem}</p>;

  const resume = (runId: string): void => {
    void cloudRunPlan(runId).then((plan) => {
      if (plan === null) {
        setProblem("That run is no longer available.");
        return;
      }
      session.resumeCloudRun({ runId, ...plan });
    });
  };

  return (
    <section className="mt-8 rounded-card border border-hairline p-4" aria-label="Your runs">
      <h2 className="text-sm font-semibold">Your runs</h2>
      <ul className="mt-3 space-y-2 text-sm">
        {runs.slice(0, 5).map((run) => (
          <li key={run.runId} className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-muted">
              {hostOf(run.origin)} · {run.stateDetail}
            </span>
            {ACTIVE.has(run.state) || run.hasReport ? (
              <button
                type="button"
                onClick={() => resume(run.runId)}
                className="rounded-card border border-hairline px-3 py-1 text-sm font-medium"
              >
                {ACTIVE.has(run.state) ? "Follow this run" : "Open the report"}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
      {problem === null ? null : <p className="mt-3 text-sm text-muted">{problem}</p>}
    </section>
  );
}
