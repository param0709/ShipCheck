import { useState } from "react";
import type { ReportSnapshot } from "@shipcheck/core";

import { Search, Select, matches } from "./filters.js";
import { Empty, SeverityChip } from "./ui.js";

export function DefectsTab({
  report,
  openId,
  onOpen,
}: {
  readonly report: ReportSnapshot;
  readonly openId: string | null;
  readonly onOpen: (defectId: string) => void;
}): JSX.Element {
  const [query, setQuery] = useState("");
  const [severity, setSeverity] = useState("");

  const rows = report.defects.filter(
    (defect) =>
      matches(query, [defect.id, defect.title, defect.mismatch, ...defect.caseIds]) &&
      (severity === "" || defect.severity === severity),
  );

  if (report.defects.length === 0) {
    return (
      <Empty>
        No failure was confirmed twice in this run, so there is nothing grouped here. A mismatch that
        did not repeat is listed under Unchecked instead.
      </Empty>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <Search value={query} onChange={setQuery} label="Search defects" />
        <Select
          label="Severity"
          value={severity}
          onChange={setSeverity}
          options={[
            { value: "high", label: "High" },
            { value: "medium", label: "Medium" },
            { value: "low", label: "Low" },
          ]}
        />
      </div>

      {rows.length === 0 ? (
        <div className="mt-4">
          <Empty>No defect matches these filters.</Empty>
        </div>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-card border border-hairline">
          <table className="w-full min-w-[36rem] text-left text-sm">
            <thead className="border-b border-hairline bg-[#F9FAFB] text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-2">ID</th>
                <th scope="col" className="px-4 py-2">Defect</th>
                <th scope="col" className="px-4 py-2">Severity</th>
                <th scope="col" className="px-4 py-2">Tests</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((defect) => (
                <tr
                  key={defect.id}
                  className={`border-b border-hairline last:border-0 ${defect.id === openId ? "bg-[#EFF4FF]" : ""}`}
                >
                  <td className="px-4 py-3 font-mono text-xs">{defect.id}</td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => {
                        onOpen(defect.id);
                      }}
                      aria-expanded={defect.id === openId}
                      className="text-left font-medium text-action underline"
                    >
                      {defect.title}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <SeverityChip severity={defect.severity} />
                  </td>
                  <td className="px-4 py-3">{defect.caseIds.length}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-sm text-muted">
        {rows.length} {rows.length === 1 ? "defect" : "defects"} ·{" "}
        {rows.reduce((total, defect) => total + defect.caseIds.length, 0)} affected tests
      </p>
    </div>
  );
}
