import type { ReportSnapshot } from "@shipcheck/core";

import { Empty } from "./ui.js";

export function UncheckedTab({
  report,
  onOpenCase,
}: {
  readonly report: ReportSnapshot;
  readonly onOpenCase: (caseId: string) => void;
}): JSX.Element {
  if (report.unchecked.length === 0) {
    return (
      <Empty>
        Every approved test reached a result in this run, so nothing is unchecked. An unchecked entry
        would appear here with the reason it could not be completed.
      </Empty>
    );
  }

  return (
    <ul className="space-y-4">
      {report.unchecked.map((entry) => (
        <li key={entry.caseId} className="rounded-card border border-hairline p-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-xs text-muted">{entry.caseId}</span>
            <button
              type="button"
              onClick={() => {
                onOpenCase(entry.caseId);
              }}
              className="font-medium text-action underline"
            >
              {entry.title}
            </button>
            <span className="text-xs text-muted">
              {entry.viewport === "mobile" ? "Mobile" : "Desktop"} ·{" "}
              {entry.requirementIds.join(", ")}
            </span>
          </div>
          <p className="mt-2 text-sm">
            <span className="font-semibold">Why it is unchecked: </span>
            {entry.reason}
          </p>
          <p className="mt-1 text-sm text-muted">
            Recovery attempts: {entry.recoveryAttempts}.{" "}
            {entry.recoveryAttempts === 0
              ? "The check did not reach a point where a recovery was possible."
              : "Recovery ended without a stable observation, so nothing is reported as a defect."}
          </p>
          {entry.dependencies.length === 0 ? null : (
            <p className="mt-1 text-sm text-muted">
              Depends on {entry.dependencies.join(", ")}, which already has a confirmed failure.
            </p>
          )}
          <p className="mt-1 text-sm text-muted">
            {entry.lastEvidenceRef === null
              ? "No screenshot was captured before the check stopped."
              : "The last safe evidence is kept with the test details."}
          </p>
        </li>
      ))}
    </ul>
  );
}
