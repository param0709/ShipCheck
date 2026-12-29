import { categoryLabel, formatDuration, formatPercent, type ReportSnapshot } from "@shipcheck/core";

import { Bar, Donut, Ring } from "./Charts.js";

function Card({
  label,
  value,
  mark,
  tone,
}: {
  readonly label: string;
  readonly value: string | number;
  readonly mark: string;
  readonly tone: string;
}): JSX.Element {
  return (
    <div className="flex items-center gap-3 rounded-card border border-hairline px-4 py-3">
      <span aria-hidden="true" className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${tone}`}>
        {mark}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm text-muted">{label}</span>
        <span className="block text-2xl font-bold">{value}</span>
      </span>
    </div>
  );
}

function Legend({
  items,
}: {
  readonly items: readonly { readonly mark: string; readonly text: string; readonly tone: string }[];
}): JSX.Element {
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={item.text} className="flex items-center gap-3 text-sm">
          <span aria-hidden="true" className={`grid h-6 w-6 place-items-center rounded-full text-xs ${item.tone}`}>
            {item.mark}
          </span>
          {item.text}
        </li>
      ))}
    </ul>
  );
}

export function OverviewTab({ report }: { readonly report: ReportSnapshot }): JSX.Element {
  const { scores } = report;
  const comparison = report.comparison;
  const categoryTotal = Math.max(1, ...report.categories.map((item) => item.total));

  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card label="Requirements" value={scores.approvedCount} mark="▤" tone="bg-[#F2F4F7] text-muted" />
        <Card label="Satisfied" value={scores.satisfied} mark="✓" tone="bg-[#ECFDF3] text-[#027A48]" />
        <Card label="Failed" value={scores.failed} mark="✕" tone="bg-[#FEF3F2] text-[#B42318]" />
        <Card
          label="Unchecked"
          value={scores.uncheckedRequirements}
          mark="–"
          tone="bg-[#FFFAEB] text-[#B54708]"
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-card border border-hairline p-5">
          <h3 className="text-lg font-bold">Requirement fulfilment</h3>
          <div className="mt-4 flex items-center gap-6">
            <Ring value={scores.approvedScope} label="Approved scope fulfilment" />
            <Legend
              items={[
                { mark: "✓", text: `${String(scores.satisfied)} Satisfied`, tone: "bg-[#ECFDF3] text-[#027A48]" },
                { mark: "✕", text: `${String(scores.failed)} Failed`, tone: "bg-[#FEF3F2] text-[#B42318]" },
                {
                  mark: "–",
                  text: `${String(scores.uncheckedRequirements)} Unchecked`,
                  tone: "bg-[#FFFAEB] text-[#B54708]",
                },
              ]}
            />
          </div>
          <p className="mt-4 border-t border-hairline pt-3 text-sm text-muted">
            Approved scope {formatPercent(scores.approvedScope)} · Document{" "}
            {formatPercent(scores.prdFulfilment)} ({String(scores.satisfiedOriginals)} of{" "}
            {String(scores.documentTotal)} requirements in the document)
            {scores.excludedCount > 0
              ? ` · ${String(scores.excludedCount)} excluded from the scope and counted in neither`
              : ""}
          </p>
          {scores.documentUnaddressed > 0 ? (
            <p className="mt-2 text-sm text-[#B54708]">
              {String(scores.documentUnaddressed)}{" "}
              {scores.documentUnaddressed === 1 ? "requirement" : "requirements"} from the document{" "}
              {scores.documentUnaddressed === 1 ? "is" : "are"} not in this plan at all, so the
              document cannot be fully satisfied by this run.
            </p>
          ) : null}
        </section>

        <section className="rounded-card border border-hairline p-5">
          <h3 className="text-lg font-bold">Test outcomes</h3>
          <div className="mt-4 flex items-center gap-6">
            <Donut
              total={scores.scheduledCases}
              caption="Test outcomes"
              slices={[
                { label: "passed", value: scores.passedCases, colour: "#12B76A" },
                { label: "failed", value: scores.failedCases, colour: "#F04438" },
                { label: "unchecked", value: scores.uncheckedCases, colour: "#F79009" },
              ]}
            />
            <Legend
              items={[
                { mark: "✓", text: `${String(scores.passedCases)} Passed`, tone: "bg-[#ECFDF3] text-[#027A48]" },
                { mark: "✕", text: `${String(scores.failedCases)} Failed`, tone: "bg-[#FEF3F2] text-[#B42318]" },
                {
                  mark: "–",
                  text: `${String(scores.uncheckedCases)} Unchecked`,
                  tone: "bg-[#FFFAEB] text-[#B54708]",
                },
              ]}
            />
          </div>
          <p className="mt-4 border-t border-hairline pt-3 text-sm text-muted">
            Verified pass rate {formatPercent(scores.verifiedPassRate, 2)} · Verification coverage{" "}
            {formatPercent(scores.verificationCoverage)} ·{" "}
            {formatPercent(scores.shareOfScheduledPassed)} of all tests passed
          </p>
        </section>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card label="Unique defects" value={report.defects.length} mark="!" tone="bg-[#FEF3F2] text-[#B42318]" />
        <Card
          label="Execution duration"
          value={formatDuration(report.durationMs)}
          mark="⏱"
          tone="bg-[#F2F4F7] text-muted"
        />
        <Card
          label={comparison === null ? "Change since the previous run" : `Change since run ${String(comparison.previousRunNumber)}`}
          value={
            comparison === null
              ? "First run"
              : `${comparison.improved.length > 0 ? `+${String(comparison.improved.length)}` : "0"} / −${String(comparison.regressed.length)}`
          }
          mark="↻"
          tone="bg-[#EFF4FF] text-action"
        />
      </div>

      <section>
        <h3 className="flex items-center gap-2 text-xl font-bold">
          <span aria-hidden="true" className="text-action">
            ✦
          </span>
          Executive summary
        </h3>
        <p className="mt-2 max-w-3xl text-sm leading-6">{report.summary}</p>
        <p className="mt-2 text-xs text-muted">
          Measured from this run only. ShipCheck reports what it observed and gives no release
          recommendation.
        </p>
      </section>

      <section className="rounded-card border border-hairline p-5">
        <h3 className="text-lg font-bold">Requirement coverage</h3>
        <p className="mt-1 text-xs text-muted">
          Three separate questions, each over all {String(report.coverage.documentTotal)} requirements
          the document holds. A requirement is conclusive only when every one of its cases reached a
          verdict.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div className="rounded-card bg-[#F2F4F7] p-3">
            <div className="text-2xl font-bold">{formatPercent(report.coverage.interpretationCoverage)}</div>
            <div className="text-xs text-muted">
              Interpreted ({String(report.coverage.interpreted)} of {String(report.coverage.documentTotal)})
            </div>
          </div>
          <div className="rounded-card bg-[#F2F4F7] p-3">
            <div className="text-2xl font-bold">{formatPercent(report.coverage.executionCoverage)}</div>
            <div className="text-xs text-muted">
              Executed ({String(report.coverage.executed)} of {String(report.coverage.documentTotal)})
            </div>
          </div>
          <div className="rounded-card bg-[#F2F4F7] p-3">
            <div className="text-2xl font-bold">{formatPercent(report.coverage.conclusiveCoverage)}</div>
            <div className="text-xs text-muted">
              Conclusively verified ({String(report.coverage.conclusive)} of{" "}
              {String(report.coverage.documentTotal)})
            </div>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted">
          {String(report.coverage.partiallyVerified)} partially verified ·{" "}
          {String(report.coverage.inconclusive)} inconclusive · {String(report.coverage.notExecuted)}{" "}
          not executed · {String(report.coverage.unsupported)} unsupported. Unsupported requirements are
          kept in the total, never dropped, so coverage is never inflated by excluding them.
          {report.coverage.manuallyAdded > 0
            ? ` ${String(report.coverage.manuallyAdded)} manually added requirement${report.coverage.manuallyAdded === 1 ? " is" : "s are"} counted separately and do not affect these document ratios.`
            : ""}
        </p>
      </section>

      {report.modelUsage === null ? null : (
        <section className="rounded-card border border-hairline p-5">
          <h3 className="text-lg font-bold">Model usage</h3>
          <p className="mt-2 text-sm">
            {String(report.modelUsage.externalCalls)} external model{" "}
            {report.modelUsage.externalCalls === 1 ? "call" : "calls"} of a budgeted{" "}
            {String(report.modelUsage.maxExternalCalls)}, using{" "}
            {String(report.modelUsage.totalTokens)} of {String(report.modelUsage.maxExternalTokens)}{" "}
            tokens ({String(report.modelUsage.measuredTokens)} measured,{" "}
            {String(report.modelUsage.estimatedTokens)} estimated).{" "}
            {String(report.modelUsage.localInferences)} local MiniLM{" "}
            {report.modelUsage.localInferences === 1 ? "inference" : "inferences"}, which cost nothing
            and send nothing.
          </p>
          <p className="mt-2 text-xs text-muted">
            {report.modelUsage.exhausted
              ? "The run reached its model budget and continued deterministically."
              : "The run stayed within its model budget."}
            {report.modelUsage.refusals > 0
              ? ` ${String(report.modelUsage.refusals)} request(s) were held back by the budget.`
              : ""}
          </p>
        </section>
      )}

      {comparison === null ? null : (
        <section className="rounded-card border border-hairline p-5">
          <h3 className="text-lg font-bold">Compared with run {comparison.previousRunNumber}</h3>
          <p className="mt-2 text-sm">
            {comparison.comparedCaseIds.length} comparable {comparison.comparedCaseIds.length === 1 ? "test" : "tests"}:{" "}
            {comparison.improved.length} now pass, {comparison.regressed.length} regressed,{" "}
            {comparison.unchanged.length} unchanged.
          </p>
          {comparison.staleCaseIds.length === 0 ? null : (
            <p className="mt-2 text-sm text-muted">
              {comparison.staleCaseIds.length} result(s) are carried over from the earlier run and marked
              stale. They were not tested again.
            </p>
          )}
          {comparison.scopeChanges.length === 0 ? null : (
            <ul className="mt-2 list-disc pl-5 text-sm text-muted">
              {comparison.scopeChanges.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-card border border-hairline p-5">
          <h3 className="text-lg font-bold">Defect severity</h3>
          {report.defects.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No confirmed defects in this run.</p>
          ) : (
            <ul className="mt-3">
              <Bar label="High" value={report.severity.high} total={report.defects.length} colour="#F04438" />
              <Bar label="Medium" value={report.severity.medium} total={report.defects.length} colour="#F79009" />
              <Bar label="Low" value={report.severity.low} total={report.defects.length} colour="#98A2B3" />
            </ul>
          )}
          <p className="mt-3 text-xs text-muted">
            Severity describes reach only. It never changes whether a requirement counts as satisfied.
          </p>
        </section>

        <section className="rounded-card border border-hairline p-5">
          <h3 className="text-lg font-bold">Tests by category</h3>
          {report.categories.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No tests were scheduled.</p>
          ) : (
            <ul className="mt-3">
              {report.categories.map((item) => (
                <Bar
                  key={item.category}
                  label={categoryLabel(item.category)}
                  value={item.total}
                  total={categoryTotal}
                  colour="#1A56DB"
                />
              ))}
            </ul>
          )}
          <ul className="mt-3 space-y-1 text-xs text-muted">
            {report.categories.map((item) => (
              <li key={item.category}>
                {categoryLabel(item.category)}: {item.passed} passed, {item.failed} failed,{" "}
                {item.unchecked} unchecked
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
