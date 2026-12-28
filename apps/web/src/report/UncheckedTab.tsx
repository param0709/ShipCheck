import {
  attemptCounts,
  CODE_NEXT_STEPS,
  CODE_SUMMARIES,
  STAGE_LABELS,
  type AttemptDiagnostic,
  type Diagnostics,
  type ReportSnapshot,
  type UncheckedEntry,
} from "@shipcheck/core";

import { Evidence } from "./EvidencePanel.js";
import { Empty } from "./ui.js";

/** One attempt, named by what it was and what it actually did. */
function AttemptLine({ attempt }: { readonly attempt: AttemptDiagnostic }): JSX.Element {
  const label =
    attempt.kind === "initial"
      ? "First attempt"
      : attempt.kind === "confirmation"
        ? "Confirmation repeat"
        : `Recovery attempt ${String(attempt.attempt)}`;
  return (
    <li>
      <span className="font-semibold">{label}</span>
      {attempt.code === undefined ? null : (
        <span className="ml-2 font-mono text-xs text-muted">{attempt.code}</span>
      )}
      {attempt.durationMs === undefined ? null : (
        <span className="ml-2 text-xs text-muted">{(attempt.durationMs / 1000).toFixed(1)}s</span>
      )}
      <p className="text-muted">{attempt.strategy}</p>
      {attempt.explanation === undefined ? null : <p className="text-muted">{attempt.explanation}</p>}
    </li>
  );
}

/** Counts only, and only the ones that were actually collected. */
function PageFacts({ diagnostics }: { readonly diagnostics: Diagnostics }): JSX.Element | null {
  const page = diagnostics.page;
  if (page === undefined) {
    return (
      <p className="text-muted">
        Nothing was read from a page for this check, so there are no page details to show.
      </p>
    );
  }
  const counts: readonly { readonly label: string; readonly value: number | undefined }[] = [
    { label: "Interactive elements", value: page.interactiveElements },
    { label: "Products read", value: page.products },
    { label: "Input fields", value: page.inputFields },
    { label: "Buttons", value: page.buttons },
  ];
  return (
    <div className="space-y-1">
      {page.url === undefined ? null : (
        <p className="font-mono text-xs text-muted">{page.url}</p>
      )}
      {page.pageTitle === undefined || page.pageTitle === "" ? null : (
        <p className="text-muted">Page title: {page.pageTitle}</p>
      )}
      <ul className="text-muted">
        {counts.map((count) => (
          <li key={count.label}>
            {count.label}:{" "}
            {count.value === undefined ? (
              <span className="italic">not collected</span>
            ) : (
              String(count.value)
            )}
          </li>
        ))}
        {page.documentState === undefined ? null : <li>Document state: {page.documentState}</li>}
      </ul>
      {page.candidates === undefined ? null : (
        <div>
          <p className="mt-2 font-semibold">Controls that were weighed</p>
          <ul className="text-muted">
            {page.candidates.map((candidate) => (
              <li key={`${candidate.role}-${candidate.name}`}>
                {candidate.role} “{candidate.name}”
                {candidate.score === undefined ? "" : ` · score ${candidate.score.toFixed(3)}`}
                {candidate.tied === true ? " · tied" : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/**
 * One sentence that always adds up: the total, then the split between the
 * first attempt, the recoveries and a confirmation repeat if there was one.
 */
function describeAttempts(entry: UncheckedEntry): string {
  if (entry.totalAttempts === 0) return "No attempt was started for this check.";
  const confirmations = Math.max(0, entry.totalAttempts - 1 - entry.recoveryAttempts);
  const parts = [
    "1 initial",
    `${String(entry.recoveryAttempts)} recovery`,
    ...(confirmations === 0 ? [] : [`${String(confirmations)} confirmation`]),
  ];
  const tail =
    entry.recoveryAttempts === 0
      ? "The check did not reach a point where a recovery was possible."
      : "Each recovery reloaded the page and repeated the same steps; none reached a stable observation.";
  return `${String(entry.totalAttempts)} attempt${
    entry.totalAttempts === 1 ? "" : "s"
  } in total: ${parts.join(", ")}. ${tail}`;
}

function Details({ entry }: { readonly entry: UncheckedEntry }): JSX.Element | null {
  const diagnostics = entry.diagnostics;
  if (diagnostics === null) return null;
  const counts = attemptCounts(diagnostics.attempts);
  return (
    <details className="mt-3 rounded-card border border-hairline p-3">
      <summary className="cursor-pointer text-sm font-semibold">Technical details</summary>
      <div className="mt-3 space-y-3 text-sm">
        <p>
          <span className="font-semibold">Code: </span>
          <span className="font-mono text-xs">{diagnostics.code}</span>
          <span className="ml-2 text-muted">{CODE_SUMMARIES[diagnostics.code]}</span>
        </p>
        <p className="text-muted">
          Stopped {STAGE_LABELS[diagnostics.stage]} after {(diagnostics.durationMs / 1000).toFixed(1)}{" "}
          seconds
          {diagnostics.intendedAction === undefined
            ? ""
            : `, while trying to ${diagnostics.intendedAction.replace(/_/g, " ")}`}
          .
        </p>
        <PageFacts diagnostics={diagnostics} />
        <div>
          <p className="font-semibold">
            Attempts ({counts.total} in total · {counts.initial} initial ·{" "}
            {counts.recoveries} recovery · {counts.confirmations} confirmation)
          </p>
          <ul className="mt-1 space-y-2">
            {diagnostics.attempts.map((attempt) => (
              <AttemptLine key={`${attempt.kind}-${String(attempt.attempt)}`} attempt={attempt} />
            ))}
          </ul>
        </div>
      </div>
    </details>
  );
}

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
      {report.unchecked.map((entry) => {
        const diagnostics = entry.diagnostics;
        const evidenceRef = diagnostics?.evidenceRef ?? entry.lastEvidenceRef;
        const evidenceReason = diagnostics?.evidenceUnavailableReason ?? null;
        return (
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
            {diagnostics?.intendedAction === undefined ? null : (
              <p className="mt-2 text-sm">
                <span className="font-semibold">What ShipCheck attempted: </span>
                {diagnostics.intendedAction.replace(/_/g, " ")}
              </p>
            )}
            {diagnostics === null || diagnostics === undefined ? null : (
              <p className="mt-1 text-sm">
                <span className="font-semibold">Where it stopped: </span>
                {STAGE_LABELS[diagnostics.stage]}.
              </p>
            )}
            <p className="mt-1 text-sm">
              <span className="font-semibold">Why it is unchecked: </span>
              {entry.reason}
            </p>
            <p className="mt-1 text-sm text-muted">
              {describeAttempts(entry)}
            </p>
            {entry.dependencies.length === 0 ? null : (
              <p className="mt-1 text-sm text-muted">
                Depends on {entry.dependencies.join(", ")}, which already has a confirmed failure.
              </p>
            )}
            {diagnostics === null || diagnostics === undefined ? null : (
              <p className="mt-1 text-sm">
                <span className="font-semibold">What you can do next: </span>
                {CODE_NEXT_STEPS[diagnostics.code]}
              </p>
            )}
            <div className="mt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">Evidence</p>
              <div className="mt-1">
                <Evidence
                  src={evidenceRef}
                  reason={
                    evidenceReason ?? "No screenshot was captured before the check stopped."
                  }
                  title={entry.title}
                />
              </div>
            </div>
            <Details entry={entry} />
          </li>
        );
      })}
    </ul>
  );
}
