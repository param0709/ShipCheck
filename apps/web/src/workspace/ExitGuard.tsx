import { useEffect, useState } from "react";

import { localHref } from "../local/runtime.js";
import { buildReportPdf, downloadBlob, safeFileName } from "../report/pdf/export.js";
import { useSession } from "./session.js";

/**
 * Nothing about a project is written to disk or to browser storage, so leaving
 * the page really does end the session. The person is told that before they
 * go, and offered the export while it still exists.
 */
export function ExitGuard({
  asking,
  onClose,
}: {
  readonly asking: boolean;
  readonly onClose: () => void;
}): JSX.Element | null {
  const session = useSession();
  const [saving, setSaving] = useState(false);
  const hasWork = session.requirements.length > 0 || session.report !== null;

  useEffect(() => {
    if (!hasWork) return undefined;
    const warn = (event: BeforeUnloadEvent): void => {
      // The browser shows its own wording; all we can do is ask for the prompt.
      event.preventDefault();
      event.returnValue = "";
    };
    globalThis.addEventListener("beforeunload", warn);
    return () => {
      globalThis.removeEventListener("beforeunload", warn);
    };
  }, [hasWork]);

  if (!asking) return null;

  return (
    <div
      role="alertdialog"
      aria-label="Leave this session"
      className="fixed inset-0 z-40 grid place-items-center bg-black/40 p-6"
    >
      <div className="w-full max-w-md rounded-card bg-white p-5 shadow-xl">
        <h2 className="text-lg font-bold">Leave this session?</h2>
        <p className="mt-2 text-sm">
          Nothing about this project is saved: not the document, not the plan, not the results. They
          exist only in this tab, and leaving ends them.
          {session.report === null ? "" : " A PDF you have already downloaded is not affected."}
        </p>
        <div className="mt-4 flex flex-wrap gap-3">
          {session.report === null ? null : (
            <button
              type="button"
              disabled={saving}
              onClick={() => {
                const report = session.report;
                if (report === null) return;
                setSaving(true);
                void buildReportPdf(report)
                  .then((blob) => {
                    downloadBlob(blob, safeFileName(report.projectName));
                  })
                  .finally(() => {
                    setSaving(false);
                  });
              }}
              className="rounded-card border border-hairline px-3 py-1.5 text-sm font-semibold"
            >
              {saving ? "Building the PDF…" : "Download the report first"}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              session.reset();
              globalThis.location.assign(localHref("/"));
            }}
            className="rounded-card bg-action px-3 py-1.5 text-sm font-semibold text-white"
          >
            Leave and clear this session
          </button>
          <button type="button" onClick={onClose} className="text-sm underline">
            Stay here
          </button>
        </div>
      </div>
    </div>
  );
}
