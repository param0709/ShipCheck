import { useEffect, useRef, useState } from "react";
import { categoryLabel, VIEWPORT_SIZES, type ReportCase, type ReportDefect } from "@shipcheck/core";

import { Field, SeverityChip, StatusChip } from "./ui.js";

function Lightbox({
  src,
  title,
  onClose,
}: {
  readonly src: string;
  readonly title: string;
  readonly onClose: () => void;
}): JSX.Element {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    close.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Evidence for ${title}`}
      className="fixed inset-0 z-30 grid place-items-center bg-black/70 p-6"
    >
      <div className="max-h-full w-full max-w-4xl overflow-auto rounded-card bg-white p-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button ref={close} type="button" onClick={onClose} className="text-sm text-muted underline">
            Close
          </button>
        </div>
        <img src={src} alt={`Masked screenshot taken during ${title}`} className="mt-3 w-full" />
      </div>
    </div>
  );
}

export function Evidence({
  src,
  reason,
  title,
}: {
  readonly src: string | null;
  readonly reason: string | null;
  readonly title: string;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  if (src === null) {
    return (
      <p className="rounded-card border border-hairline bg-[#F9FAFB] px-4 py-3 text-sm text-muted">
        {reason ??
          "No screenshot was captured for this check, so the expected and observed values above are the evidence."}
      </p>
    );
  }
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
        }}
        className="block w-full overflow-hidden rounded-card border border-hairline"
      >
        <img
          src={src}
          alt={`Masked screenshot taken during ${title}. Select to enlarge.`}
          className="max-h-64 w-full object-cover object-top"
        />
      </button>
      {open ? (
        <Lightbox
          src={src}
          title={title}
          onClose={() => {
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

export function DefectDetail({
  defect,
  cases,
  onOpenCase,
}: {
  readonly defect: ReportDefect;
  readonly cases: readonly ReportCase[];
  readonly onOpenCase: (caseId: string) => void;
}): JSX.Element {
  const size = VIEWPORT_SIZES[defect.viewports[0] ?? "desktop"];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-card bg-[#F2F4F7] px-2 py-1 font-mono text-xs">{defect.id}</span>
        <SeverityChip severity={defect.severity} />
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {defect.requirementIds.map((id) => (
          <span key={id} className="rounded-card border border-hairline px-2 py-1 font-mono text-xs">
            {id}
          </span>
        ))}
        {defect.caseIds.map((id) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              onOpenCase(id);
            }}
            className="rounded-card border border-hairline px-2 py-1 font-mono text-xs text-action underline"
          >
            {id}
          </button>
        ))}
        <span className="text-xs text-muted">
          {defect.viewports.map((item) => (item === "mobile" ? "Mobile" : "Desktop")).join(", ")} ·{" "}
          {size.width} × {size.height}
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-card border border-hairline p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Expected</p>
          <p className="mt-1 text-lg font-semibold">{defect.expected}</p>
        </div>
        <div className="rounded-card border border-[#FDA29B] bg-[#FFFBFA] p-3">
          <p className="text-xs uppercase tracking-wide text-muted">Observed</p>
          <p className="mt-1 text-lg font-semibold text-[#B42318]">{defect.observed}</p>
        </div>
      </div>

      <div>
        <h4 className="font-semibold">Steps to reproduce</h4>
        <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">
          {defect.reproductionSteps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </div>

      <div>
        <h4 className="font-semibold">Evidence</h4>
        <p className="mb-2 mt-1 text-xs text-muted">
          First seen {defect.firstSeenAt === "" ? "during this run" : new Date(defect.firstSeenAt).toLocaleTimeString()}{" "}
          · {defect.severityJustification}
        </p>
        <Evidence
          src={defect.evidenceRefs[0] ?? null}
          reason={defect.evidenceUnavailableReason}
          title={defect.title}
        />
      </div>

      <p className="flex items-center gap-2 text-sm text-[#027A48]">
        <span aria-hidden="true">✓✓</span>
        {defect.confirmed
          ? "Confirmed by repeating the check from a clean session."
          : "Reported from a single observation."}
      </p>
      <p className="text-xs text-muted">
        Affected tests: {defect.caseIds.length} of {cases.length} in this run. ShipCheck reports what it
        observed and suggests no cause or fix.
      </p>
    </div>
  );
}

export function CaseDetail({ item }: { readonly item: ReportCase }): JSX.Element {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-card bg-[#F2F4F7] px-2 py-1 font-mono text-xs">{item.id}</span>
        <StatusChip status={item.status} />
      </div>
      <dl className="divide-y divide-hairline">
        <Field label="Requirement">{item.requirementIds.join(", ")}</Field>
        <Field label="Category">{categoryLabel(item.category)}</Field>
        <Field label="Type">{item.type.replace(/_/gu, " ")}</Field>
        <Field label="Viewport">
          {item.viewport === "mobile" ? "Mobile" : "Desktop"} · {VIEWPORT_SIZES[item.viewport].width} ×{" "}
          {VIEWPORT_SIZES[item.viewport].height}
        </Field>
        <Field label="Expected result">{item.expected}</Field>
        <Field label="Actual result">{item.actual === "" ? "Nothing was observed." : item.actual}</Field>
        <Field label="Duration">{(item.durationMs / 1000).toFixed(1)}s</Field>
        <Field label="Recovery attempts">{item.recoveryAttempts}</Field>
        <Field label="Steps">
          <ol className="list-decimal space-y-1 pl-5">
            {item.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </Field>
        <Field label="Images">
          <Evidence src={item.evidenceRef} reason={item.evidenceUnavailableReason} title={item.title} />
        </Field>
        <Field label="Defects">{item.defectIds.length === 0 ? "None" : item.defectIds.join(", ")}</Field>
        <Field label="Execution log">
          <ul className="max-h-56 space-y-1 overflow-y-auto font-mono text-xs text-muted">
            {item.log.map((event) => (
              <li key={event.sequence}>
                {new Date(event.at).toLocaleTimeString()} · {event.action}
              </li>
            ))}
          </ul>
        </Field>
      </dl>
      {item.stale ? (
        <p className="rounded-card bg-[#F2F4F7] px-3 py-2 text-sm text-muted">
          This result was carried over from an earlier run. It was not tested again, so it is not
          counted as freshly measured.
        </p>
      ) : null}
    </div>
  );
}
