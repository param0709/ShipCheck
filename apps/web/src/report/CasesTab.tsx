import { useState } from "react";
import { categoryLabel, type ReportSnapshot } from "@shipcheck/core";

import { Search, Select, matches } from "./filters.js";
import { Empty, StaleChip, StatusChip } from "./ui.js";

const TYPE_WORDS: Record<string, string> = {
  positive: "Positive",
  negative: "Negative",
  boundary: "Boundary",
  edge_case: "Edge case",
  multi_step: "Multi-step",
  state_consistency: "State consistency",
};

export function CasesTab({
  report,
  requirementFilter,
  onRequirementFilter,
  selected,
  onToggle,
  onOpenCase,
}: {
  readonly report: ReportSnapshot;
  readonly requirementFilter: string;
  readonly onRequirementFilter: (value: string) => void;
  readonly selected: readonly string[];
  readonly onToggle: (caseId: string) => void;
  readonly onOpenCase: (caseId: string) => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");

  const rows = report.cases.filter(
    (item) =>
      matches(query, [item.id, item.title, item.expected, item.actual]) &&
      (status === "" || item.status === status) &&
      (category === "" || item.category === category) &&
      (requirementFilter === "" || item.requirementIds.includes(requirementFilter)),
  );

  const categories = [...new Set(report.cases.map((item) => item.category))];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <Search value={query} onChange={setQuery} label="Search tests" />
        <Select
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "passed", label: "Passed" },
            { value: "failed", label: "Failed" },
            { value: "unchecked", label: "Unchecked" },
            { value: "not_run", label: "Not in scope" },
          ]}
        />
        <Select
          label="Category"
          value={category}
          onChange={setCategory}
          options={categories.map((item) => ({ value: item, label: categoryLabel(item) }))}
        />
        <Select
          label="Requirement"
          value={requirementFilter}
          onChange={onRequirementFilter}
          options={report.requirements.map((item) => ({ value: item.id, label: item.id }))}
        />
      </div>

      <p className="mt-3 text-sm text-muted">
        {rows.length} of {report.cases.length} tests shown · {selected.length} chosen for a rerun
      </p>

      {rows.length === 0 ? (
        <div className="mt-4">
          <Empty>No test matches these filters. Clear the search or pick another status.</Empty>
        </div>
      ) : (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[52rem] text-left text-sm">
            <thead className="border-b border-hairline text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="py-2 pr-3">
                  <span className="sr-only">Choose for a rerun</span>
                </th>
                <th scope="col" className="py-2 pr-4">ID</th>
                <th scope="col" className="py-2 pr-4">Test</th>
                <th scope="col" className="py-2 pr-4">Requirement</th>
                <th scope="col" className="py-2 pr-4">Category</th>
                <th scope="col" className="py-2 pr-4">Type</th>
                <th scope="col" className="py-2 pr-4">Status</th>
                <th scope="col" className="py-2">Duration</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => (
                <tr key={item.id} className="border-b border-hairline last:border-0">
                  <td className="py-3 pr-3">
                    <input
                      type="checkbox"
                      checked={selected.includes(item.id)}
                      aria-label={`Choose ${item.id} for a rerun`}
                      onChange={() => {
                        onToggle(item.id);
                      }}
                    />
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs">{item.id}</td>
                  <td className="max-w-sm py-3 pr-4">
                    <button
                      type="button"
                      onClick={() => {
                        onOpenCase(item.id);
                      }}
                      className="text-left text-action underline"
                    >
                      {item.title}
                    </button>
                    {item.stale ? (
                      <span className="ml-2">
                        <StaleChip />
                      </span>
                    ) : null}
                  </td>
                  <td className="py-3 pr-4 font-mono text-xs">{item.requirementIds.join(", ")}</td>
                  <td className="py-3 pr-4">{categoryLabel(item.category)}</td>
                  <td className="py-3 pr-4">{TYPE_WORDS[item.type] ?? item.type}</td>
                  <td className="py-3 pr-4">
                    <StatusChip status={item.status} />
                  </td>
                  <td className="py-3">{(item.durationMs / 1000).toFixed(1)}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
