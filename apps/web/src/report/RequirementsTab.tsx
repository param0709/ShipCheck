import { useState } from "react";
import { categoryLabel, type ReportSnapshot } from "@shipcheck/core";

import { Search, Select, matches } from "./filters.js";
import { Empty, StatusChip } from "./ui.js";

export function RequirementsTab({
  report,
  onOpenCase,
  onOpenDefect,
}: {
  readonly report: ReportSnapshot;
  readonly onOpenCase: (requirementId: string) => void;
  readonly onOpenDefect: (defectId: string) => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");

  const rows = report.requirements.filter(
    (requirement) =>
      matches(query, [requirement.id, requirement.text, requirement.feature]) &&
      (status === "" || requirement.status === status) &&
      (category === "" || requirement.category === category),
  );

  const categories = [...new Set(report.requirements.map((item) => item.category))];

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <Search value={query} onChange={setQuery} label="Search requirements" />
        <Select
          label="Status"
          value={status}
          onChange={setStatus}
          options={[
            { value: "satisfied", label: "Satisfied" },
            { value: "failed", label: "Failed" },
            { value: "unchecked", label: "Unchecked" },
            { value: "excluded", label: "Excluded" },
          ]}
        />
        <Select
          label="Category"
          value={category}
          onChange={setCategory}
          options={categories.map((item) => ({ value: item, label: categoryLabel(item) }))}
        />
      </div>

      {rows.length === 0 ? (
        <div className="mt-4">
          <Empty>
            No requirement matches these filters. Clear the search or choose a different status to see
            the rest.
          </Empty>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[56rem] text-left text-sm">
            <thead className="border-b border-hairline text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="py-2 pr-4">ID</th>
                <th scope="col" className="py-2 pr-4">Requirement</th>
                <th scope="col" className="py-2 pr-4">Category</th>
                <th scope="col" className="py-2 pr-4">Tests</th>
                <th scope="col" className="py-2 pr-4">Pass / fail / unchecked</th>
                <th scope="col" className="py-2 pr-4">Status</th>
                <th scope="col" className="py-2 pr-4">Defects</th>
                <th scope="col" className="py-2">Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((requirement) => (
                <tr key={requirement.id} className="border-b border-hairline align-top last:border-0">
                  <td className="py-3 pr-4 font-mono text-xs">{requirement.id}</td>
                  <td className="max-w-md py-3 pr-4">
                    {requirement.text}
                    {requirement.assumptions.length === 0 ? null : (
                      <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                        {requirement.assumptions.map((assumption) => (
                          <li key={assumption}>{assumption}</li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="py-3 pr-4">{categoryLabel(requirement.category)}</td>
                  <td className="py-3 pr-4">
                    {requirement.linkedCases === 0 ? (
                      <span className="text-muted">None</span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenCase(requirement.id);
                        }}
                        className="text-action underline"
                      >
                        {requirement.linkedCases}
                      </button>
                    )}
                  </td>
                  <td className="py-3 pr-4">
                    {requirement.passed} / {requirement.failed} / {requirement.unchecked}
                  </td>
                  <td className="py-3 pr-4">
                    <StatusChip status={requirement.status} />
                  </td>
                  <td className="py-3 pr-4">
                    {requirement.defectIds.length === 0
                      ? "—"
                      : requirement.defectIds.map((id) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => {
                              onOpenDefect(id);
                            }}
                            className="mr-2 font-mono text-xs text-action underline"
                          >
                            {id}
                          </button>
                        ))}
                  </td>
                  <td className="py-3 text-xs text-muted">{requirement.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
