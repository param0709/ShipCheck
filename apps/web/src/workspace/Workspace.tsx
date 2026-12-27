import { useLayoutEffect } from "react";
import { Step7Report } from "../report/Step7Report.js";
import { Samples } from "../site/Samples.js";
import { Step1Details } from "./Step1Details.js";
import { Step2Upload } from "./Step2Upload.js";
import { Step3Requirements } from "./Step3Requirements.js";
import { Step4Preferences } from "./Step4Preferences.js";
import { Step5Plan } from "./Step5Plan.js";
import { Step6Run } from "./Step6Run.js";
import { WorkspaceFrame, type CompletedStep } from "./WorkspaceFrame.js";
import { useSession } from "./session.js";

function ShopPreview(): JSX.Element {
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">VoltCart preview</h2>
        <a href="/voltcart" target="_blank" rel="noreferrer" className="text-sm text-action underline">
          Open in a new tab
        </a>
      </div>
      <p className="mt-1 text-sm text-muted">
        The shop runs in its own frame. Browsing it here is separate from a test run.
      </p>
      <iframe
        title="VoltCart demo storefront"
        src="/voltcart"
        className="mt-3 h-[560px] w-full rounded-card border border-hairline"
      />
      <h2 className="mt-8 text-lg font-bold">Sample documents</h2>
      <div className="mt-3">
        <Samples />
      </div>
    </div>
  );
}

export function Workspace({ mode }: { readonly mode: "demo" | "external" }): JSX.Element | null {
  const session = useSession();
  const { enter } = session;

  // The route decides the mode, never the typed address or a setting.
  useLayoutEffect(() => {
    enter(mode);
  }, [enter, mode]);
  if (session.mode !== mode) return null;

  const completed: CompletedStep[] = [];
  if (session.step > 1) {
    completed.push({
      label: "Website details",
      summary: session.projectName,
      onEdit: () => {
        session.goTo(1);
      },
    });
  }
  if (session.step > 2 && session.file !== null) {
    completed.push({
      label: session.file.name,
      summary: `${String(session.file.pageCount)} pages`,
      onEdit: () => {
        session.goTo(2);
      },
    });
  }

  const sideBySide = session.step <= 2;

  return (
    <WorkspaceFrame
      projectName={session.projectName === "" ? "New project" : session.projectName}
      mode={session.mode}
      step={session.step}
      completed={completed}
      {...(session.error === null ? {} : { error: session.error })}
    >
      <div className={sideBySide ? "grid gap-10 lg:grid-cols-[1fr_minmax(0,1fr)]" : ""}>
        <div>
          {session.step === 1 ? <Step1Details /> : null}
          {session.step === 2 ? <Step2Upload /> : null}
          {session.step === 3 ? <Step3Requirements /> : null}
          {session.step === 4 ? <Step4Preferences /> : null}
          {session.step === 5 ? <Step5Plan /> : null}
          {session.step === 6 ? <Step6Run /> : null}
          {session.step === 7 ? <Step7Report /> : null}
        </div>
        {sideBySide && session.mode === "demo" ? <ShopPreview /> : null}
      </div>
    </WorkspaceFrame>
  );
}
