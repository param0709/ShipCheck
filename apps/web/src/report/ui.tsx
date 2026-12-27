import type { ReportCase, ReportDefect, RequirementStatus } from "@shipcheck/core";

export function StatusChip({
  status,
}: {
  readonly status: ReportCase["status"] | RequirementStatus;
}): JSX.Element {
  const tone: Record<string, string> = {
    passed: "bg-[#ECFDF3] text-[#027A48]",
    satisfied: "bg-[#ECFDF3] text-[#027A48]",
    failed: "bg-[#FEF3F2] text-[#B42318]",
    unchecked: "bg-[#FFFAEB] text-[#B54708]",
    excluded: "bg-[#F2F4F7] text-muted",
    not_run: "bg-[#F2F4F7] text-muted",
  };
  const label: Record<string, string> = {
    passed: "Passed",
    satisfied: "Satisfied",
    failed: "Failed",
    unchecked: "Unchecked",
    excluded: "Excluded",
    not_run: "Not in scope",
  };
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone[status] ?? ""}`}>
      {label[status] ?? status}
    </span>
  );
}

export function SeverityChip({ severity }: { readonly severity: ReportDefect["severity"] }): JSX.Element {
  const tone =
    severity === "high"
      ? "bg-[#FEF3F2] text-[#B42318]"
      : severity === "medium"
        ? "bg-[#FFFAEB] text-[#B54708]"
        : "bg-[#F2F4F7] text-muted";
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>
      {severity.charAt(0).toUpperCase() + severity.slice(1)}
    </span>
  );
}

export function StaleChip(): JSX.Element {
  return (
    <span
      className="rounded-full bg-[#F2F4F7] px-2 py-0.5 text-xs font-medium text-muted"
      title="Carried over from an earlier run. It was not tested again."
    >
      Stale
    </span>
  );
}

export function Empty({ children }: { readonly children: string }): JSX.Element {
  return (
    <p role="status" className="rounded-card border border-hairline bg-[#F9FAFB] px-4 py-6 text-sm text-muted">
      {children}
    </p>
  );
}

export function Field({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}): JSX.Element {
  return (
    <div className="py-2">
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-1 text-sm">{children}</dd>
    </div>
  );
}
