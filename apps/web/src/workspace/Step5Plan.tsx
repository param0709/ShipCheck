import { useState } from "react";
import { BUDGET, summarisePlan, type TestCase } from "@shipcheck/core";
import { useSession } from "./session.js";

const TYPE_LABELS: Record<TestCase["type"], string> = {
  positive: "Positive",
  negative: "Negative",
  boundary: "Boundary",
  edge_case: "Edge case",
  multi_step: "Multi-step",
  state_consistency: "State",
};

function Group({
  requirementId,
  cases,
}: {
  readonly requirementId: string;
  readonly cases: readonly TestCase[];
}): JSX.Element {
  const session = useSession();
  const [open, setOpen] = useState(requirementId === "R03");
  const requirement = session.requirements.find((item) => item.id === requirementId);
  const selected = cases.filter((testCase) => testCase.selected).length;

  return (
    <section className="rounded-card border border-hairline">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={`group-${requirementId}`}
          onClick={() => {
            setOpen(!open);
          }}
          className="flex w-full items-center gap-4 px-4 py-4 text-left"
        >
          <span className="font-mono text-xs">{requirementId}</span>
          <span className="font-semibold">{requirement?.text ?? "Unknown requirement"}</span>
          <span className="ml-auto text-sm text-muted">
            {selected} of {cases.length} tests
          </span>
          <span aria-hidden="true" className="text-muted">
            {open ? "⌄" : "›"}
          </span>
        </button>
      </h3>
      {open ? (
        <ul id={`group-${requirementId}`} className="border-t border-hairline">
          {cases.map((testCase) => (
            <li key={testCase.id} className="flex items-start gap-3 border-b border-hairline px-4 py-3 last:border-0">
              <input
                id={`case-${testCase.id}`}
                type="checkbox"
                checked={testCase.selected}
                onChange={() => {
                  session.toggleCase(testCase.id);
                }}
                className="mt-1 h-4 w-4"
              />
              <div className="min-w-0 flex-1">
                <label htmlFor={`case-${testCase.id}`} className="block text-sm font-medium">
                  <span className="mr-2 font-mono text-xs text-muted">{testCase.id}</span>
                  {testCase.title}
                </label>
                <p className="mt-1 text-sm text-muted">Expected: {testCase.expectedOutcome}</p>
                <p className="mt-1 text-xs text-muted">
                  {TYPE_LABELS[testCase.type]} · {testCase.viewport === "desktop" ? "1440 × 900" : "390 × 844"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  session.removeCase(testCase.id);
                }}
                className="text-xs text-action underline"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ApprovalModal({ onClose }: { readonly onClose: () => void }): JSX.Element {
  const session = useSession();
  const summary = summarisePlan(session.cases);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Review and approve the test plan"
      className="fixed inset-0 z-40 grid place-items-center bg-black/30 p-4"
    >
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-xl font-bold">Review and approve</h2>
        <p className="mt-2 text-sm text-muted">
          This is everything ShipCheck is allowed to do. It will not ask you anything once it starts.
        </p>
        <dl className="mt-5 space-y-3 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Project</dt>
            <dd className="font-medium">{session.projectName}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Origin it may reach</dt>
            <dd className="break-all font-mono text-xs">{session.url}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Tests selected</dt>
            <dd className="font-medium">{summary.selectedCases}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Desktop · mobile</dt>
            <dd className="font-medium">
              {summary.desktopCases} · {summary.mobileCases}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Extra tests it may add</dt>
            <dd className="font-medium">up to {summary.remainingAdaptive}, {BUDGET.maxTotalCases} in total</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Time limit</dt>
            <dd className="font-medium">
              {summary.timeLimitSeconds / 60} minutes of active testing, 60 seconds a test
            </dd>
          </div>
          <div>
            <dt className="text-muted">Permission</dt>
            <dd className="mt-1">
              You are confirming that you own this shop or have permission to test it. ShipCheck
              needs no account on the shop and no access to its admin.
            </dd>
          </div>
          <div>
            <dt className="text-muted">Actions it may take</dt>
            <dd className="mt-1">
              Look at the page, click a visible control, type synthetic text, choose an option, read
              prices and messages, measure the layout. Never sign in, pay, buy or submit anything
              with real effect.
            </dd>
          </div>
        </dl>
        <div className="mt-6 flex gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-card border border-hairline px-4 py-2 text-sm font-semibold"
          >
            Back to the plan
          </button>
          <button
            type="button"
            onClick={() => {
              // One approval, and the permission reminder above is part of it.
              session.setField({ authorised: true });
              session.approve();
            }}
            className="rounded-card bg-action px-4 py-2 text-sm font-semibold text-white"
          >
            Approve &amp; start testing
          </button>
        </div>
        <p className="mt-3 text-xs text-muted">
          Approval is bound to this exact scope. Changing anything above invalidates it.
        </p>
      </div>
    </div>
  );
}

export function Step5Plan(): JSX.Element {
  const session = useSession();
  const [confirming, setConfirming] = useState(false);
  const summary = summarisePlan(session.cases);
  const groups = [...summary.byRequirement.entries()];
  const empty = summary.selectedCases === 0;

  return (
    <div className="max-w-3xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Review test plan</h1>
          <p className="mt-2 text-sm text-muted">
            {summary.selectedCases} tests selected · {groups.length} requirements
          </p>
        </div>
        <p className="rounded-card border border-hairline px-3 py-2 text-xs text-muted">
          {session.rankerMode === "semantic" ? "Lightweight AI" : "Limited functionality"}
        </p>
      </div>

      {session.rankerMode === "limited" ? (
        <p role="status" className="mt-4 rounded-card bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          {session.rankerReason}
        </p>
      ) : null}

      {session.gaps.length > 0 ? (
        <details className="mt-5 rounded-card border border-hairline p-4">
          <summary className="cursor-pointer text-sm font-semibold">
            {session.gaps.length} things this plan does not cover
          </summary>
          <ul className="mt-3 space-y-2 text-sm text-muted">
            {session.gaps.map((gap) => (
              <li key={`${gap.requirementId}-${gap.reason}`}>
                <span className="font-mono text-xs">{gap.requirementId}</span> · {gap.reason}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <div className="mt-6 space-y-3">
        {groups.map(([requirementId, cases]) => (
          <Group key={requirementId} requirementId={requirementId} cases={cases} />
        ))}
      </div>

      {empty ? (
        <p role="status" className="mt-5 rounded-card bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          Nothing is selected, so there is nothing to approve.
        </p>
      ) : null}

      <div className="mt-6 flex gap-3">
        <button
          type="button"
          onClick={() => {
            session.goTo(4);
          }}
          className="rounded-card border border-hairline px-5 py-3 text-sm font-semibold"
        >
          Back to preferences
        </button>
        <button
          type="button"
          disabled={empty}
          onClick={() => {
            setConfirming(true);
          }}
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          Review &amp; approve <span aria-hidden="true">→</span>
        </button>
      </div>

      {confirming ? (
        <ApprovalModal
          onClose={() => {
            setConfirming(false);
          }}
        />
      ) : null}
    </div>
  );
}
