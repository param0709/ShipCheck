import { useEffect, useState } from "react";

import { localHref } from "../local/runtime.js";
import { formatDuration } from "@shipcheck/core";

import { RightPanel } from "../workspace/WorkspaceFrame.js";
import { useSession, type RerunScope } from "../workspace/session.js";
import { CasesTab } from "./CasesTab.js";
import { DefectsTab } from "./DefectsTab.js";
import { CaseDetail, DefectDetail } from "./EvidencePanel.js";
import { OverviewTab } from "./OverviewTab.js";
import { RequirementsTab } from "./RequirementsTab.js";
import { UncheckedTab } from "./UncheckedTab.js";
import { buildReportPdf, downloadBlob, safeFileName } from "./pdf/export.js";

type TabName = "overview" | "requirements" | "cases" | "defects" | "unchecked";

type Panel = { readonly kind: "case" | "defect"; readonly id: string } | null;

const RERUNS: readonly { readonly scope: RerunScope; readonly label: string }[] = [
  { scope: "all", label: "Rerun all tests" },
  { scope: "failed", label: "Rerun failed tests" },
  { scope: "unchecked", label: "Rerun unchecked tests" },
  { scope: "selected", label: "Rerun the tests I chose" },
];

export function Step7Report(): JSX.Element {
  const session = useSession();
  const report = session.report;

  const [tab, setTab] = useState<TabName>("overview");
  const [panel, setPanel] = useState<Panel>(null);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [requirementFilter, setRequirementFilter] = useState("");
  const [rerunNote, setRerunNote] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<null | "reset" | "edit" | "home">(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState(false);

  // Only one drawer at a time: opening the assistant puts this panel away.
  const assistantOpen = session.assistantOpen;
  useEffect(() => {
    if (assistantOpen) setPanel(null);
  }, [assistantOpen]);

  // A citation followed in the assistant lands on the thing it names.
  const focus = session.focus;
  const setFocus = session.setFocus;
  useEffect(() => {
    if (focus === null) return;
    if (focus.kind === "requirement") {
      setRequirementFilter(focus.id);
      setTab("cases");
    } else if (focus.kind === "case") {
      setTab("cases");
      setPanel({ kind: "case", id: focus.id });
    } else {
      setTab("defects");
      setPanel({ kind: "defect", id: focus.id });
    }
    setFocus(null);
  }, [focus, setFocus]);

  if (report === null) {
    return (
      <p role="status" className="rounded-card border border-hairline px-4 py-6 text-sm text-muted">
        There is no finished run in this session yet.
      </p>
    );
  }

  const openCase = (caseId: string): void => {
    session.toggleAssistant(false);
    setPanel({ kind: "case", id: caseId });
  };
  const openDefect = (defectId: string): void => {
    session.toggleAssistant(false);
    setTab("defects");
    setPanel({ kind: "defect", id: defectId });
  };

  const startRerun = (scope: RerunScope): void => {
    const started = session.rerun(scope, chosen);
    if (!started) {
      setRerunNote(
        scope === "selected"
          ? "Choose at least one test in the Test cases tab before rerunning a selection."
          : `There are no ${scope} tests to rerun, so there is nothing to approve.`,
      );
    }
  };

  const tabs: readonly { readonly name: TabName; readonly label: string; readonly count?: number }[] = [
    { name: "overview", label: "Overview" },
    { name: "requirements", label: "Requirements" },
    { name: "cases", label: "Test cases" },
    { name: "defects", label: "Defects", count: report.defects.length },
    { name: "unchecked", label: "Unchecked", count: report.unchecked.length },
  ];

  const openCaseItem =
    panel?.kind === "case" ? report.cases.find((item) => item.id === panel.id) : undefined;
  const openDefectItem =
    panel?.kind === "defect" ? report.defects.find((item) => item.id === panel.id) : undefined;

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-4xl font-bold tracking-tight">Validation report</h1>
          <p className="mt-2 text-sm text-muted">
            Run {String(report.runNumber).padStart(2, "0")} · {formatDuration(report.durationMs)} ·{" "}
            {report.scores.approvedCount} requirements
            {report.state === "cancelled" ? " · cancelled before the end" : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-card border border-hairline px-4 py-2 text-sm font-semibold">
              Rerun tests ⌄
            </summary>
            <ul className="absolute right-0 z-10 mt-2 w-60 rounded-card border border-hairline bg-white p-1 shadow-lg">
              {RERUNS.map((item) => (
                <li key={item.scope}>
                  <button
                    type="button"
                    onClick={() => {
                      startRerun(item.scope);
                    }}
                    className="w-full rounded-card px-3 py-2 text-left text-sm hover:bg-[#F2F4F7]"
                  >
                    {item.label}
                  </button>
                </li>
              ))}
            </ul>
          </details>
          <button
            type="button"
            disabled={exporting}
            onClick={() => {
              setExporting(true);
              setExportError(null);
              void buildReportPdf(report)
                .then((blob) => {
                  downloadBlob(blob, safeFileName(report.projectName));
                  setDownloaded(true);
                })
                .catch((error: unknown) => {
                  setExportError(
                    error instanceof Error
                      ? `The export could not be built: ${error.message}`
                      : "The export could not be built.",
                  );
                })
                .finally(() => {
                  setExporting(false);
                });
            }}
            className="rounded-card bg-action px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            {exporting ? "Building the PDF…" : "Download PDF"}
          </button>
        </div>
      </div>

      {exportError === null ? null : (
        <p role="alert" className="mt-3 rounded-card bg-[#FEF3F2] px-4 py-2 text-sm text-[#B42318]">
          {exportError}{" "}
          <button
            type="button"
            onClick={() => {
              setExportError(null);
            }}
            className="underline"
          >
            Dismiss
          </button>{" "}
          and try again. Nothing else in the report is affected.
        </p>
      )}

      {rerunNote === null ? null : (
        <p role="alert" className="mt-3 rounded-card bg-[#FFFAEB] px-4 py-2 text-sm text-[#B54708]">
          {rerunNote}
        </p>
      )}

      <div role="tablist" aria-label="Report sections" className="mt-6 flex flex-wrap gap-6 border-b border-hairline">
        {tabs.map((item) => (
          <button
            key={item.name}
            type="button"
            role="tab"
            id={`tab-${item.name}`}
            aria-selected={tab === item.name}
            aria-controls={`panel-${item.name}`}
            onClick={() => {
              setTab(item.name);
            }}
            className={`-mb-px border-b-2 pb-3 text-sm font-semibold ${
              tab === item.name ? "border-action text-ink" : "border-transparent text-muted"
            }`}
          >
            {item.label}
            {item.count === undefined || item.count === 0 ? null : (
              <span className="ml-2 rounded-full bg-[#F2F4F7] px-2 py-0.5 text-xs">{item.count}</span>
            )}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={`panel-${tab}`}
        aria-labelledby={`tab-${tab}`}
        className={`mt-6 ${panel === null ? "" : "md:mr-[34%]"}`}
      >
        {tab === "overview" ? <OverviewTab report={report} /> : null}
        {tab === "requirements" ? (
          <RequirementsTab
            report={report}
            onOpenCase={(requirementId) => {
              setRequirementFilter(requirementId);
              setTab("cases");
            }}
            onOpenDefect={openDefect}
          />
        ) : null}
        {tab === "cases" ? (
          <CasesTab
            report={report}
            requirementFilter={requirementFilter}
            onRequirementFilter={setRequirementFilter}
            selected={chosen}
            onToggle={(caseId) => {
              setChosen((current) =>
                current.includes(caseId)
                  ? current.filter((item) => item !== caseId)
                  : [...current, caseId],
              );
            }}
            onOpenCase={openCase}
          />
        ) : null}
        {tab === "defects" ? (
          <DefectsTab report={report} openId={panel?.kind === "defect" ? panel.id : null} onOpen={openDefect} />
        ) : null}
        {tab === "unchecked" ? <UncheckedTab report={report} onOpenCase={openCase} /> : null}
      </div>

      <div className="mt-10 flex flex-wrap items-center gap-4 border-t border-hairline pt-5 text-sm">
        <button
          type="button"
          onClick={() => {
            setConfirming("edit");
          }}
          className="font-semibold text-action underline"
        >
          Edit requirements and plan again
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming("reset");
          }}
          className="font-semibold text-action underline"
        >
          New project
        </button>
        <button
          type="button"
          onClick={() => {
            setConfirming("home");
          }}
          className="text-muted underline"
        >
          Home
        </button>
        <span className="text-muted">
          Nothing in this session is stored. Leaving this page ends it and the report cannot be
          recovered.
        </span>
      </div>

      {confirming === null ? null : (
        <div role="alertdialog" aria-label="Confirm" className="mt-4 rounded-card border border-[#FDA29B] bg-[#FFFBFA] p-4">
          <p className="text-sm">
            {confirming === "home"
              ? `Going back to the home page ends this session and clears this report.${downloaded ? " Your downloaded PDF is not affected." : " Download the PDF first if you want to keep it."}`
              : confirming === "reset"
              ? `Starting a new project clears this report and every requirement in this session. There is no copy to come back to.${downloaded ? " Your downloaded PDF is not affected." : " Download the PDF first if you want to keep it."}`
              : "Editing requirements clears this report, because the plan is rebuilt from the requirements you approve."}
          </p>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                const choice = confirming;
                setConfirming(null);
                if (choice === "home") {
                  session.reset();
                  globalThis.location.assign(localHref("/"));
                } else if (choice === "reset") session.reset();
                else session.goTo(3);
              }}
              className="rounded-card bg-action px-3 py-1.5 text-sm font-semibold text-white"
            >
              {confirming === "home"
                ? "Leave and clear this session"
                : confirming === "reset"
                  ? "Start a new project"
                  : "Edit requirements"}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirming(null);
              }}
              className="text-sm underline"
            >
              Keep this report
            </button>
          </div>
        </div>
      )}

      <RightPanel
        title={openDefectItem?.title ?? openCaseItem?.title ?? "Details"}
        open={panel !== null}
        onClose={() => {
          setPanel(null);
        }}
      >
        {openDefectItem === undefined ? null : (
          <DefectDetail defect={openDefectItem} cases={report.cases} onOpenCase={openCase} />
        )}
        {openCaseItem === undefined ? null : <CaseDetail item={openCaseItem} />}
      </RightPanel>
    </div>
  );
}
