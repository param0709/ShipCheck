import type { Requirement, Viewport } from "@shipcheck/core";
import { useSession } from "./session.js";

const TILES: readonly {
  readonly id: Requirement["category"];
  readonly label: string;
  readonly note: string;
}[] = [
  { id: "functional", label: "Functional", note: "Does the behaviour happen at all?" },
  { id: "business_rules", label: "Business rules", note: "Thresholds, caps and totals, in exact amounts." },
  { id: "form_validation", label: "Form validation", note: "What a field accepts and what it refuses." },
  { id: "end_to_end", label: "End to end", note: "A journey of several steps, held together." },
  { id: "responsive", label: "Responsive", note: "The same check at a second viewport." },
  { id: "regression", label: "Regression", note: "Compare against the run before this one." },
];

const VIEWPORTS: readonly { readonly id: Viewport; readonly label: string }[] = [
  { id: "desktop", label: "Desktop · 1440 × 900" },
  { id: "mobile", label: "Mobile · 390 × 844" },
];

export function Step4Preferences(): JSX.Element {
  const session = useSession();
  const canRegress = session.hasCompletedRun;

  return (
    <div className="max-w-3xl">
      <h1 className="text-3xl font-bold tracking-tight">Testing preferences</h1>
      <p className="mt-3 text-muted">
        Choose what ShipCheck should look at. Nothing is selected for you, and a category you leave
        out is recorded as an exclusion rather than a pass.
      </p>

      <fieldset className="mt-8">
        <legend className="text-sm font-medium">
          Test categories · {session.categories.length} selected
        </legend>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {TILES.map((tile) => {
            const disabled = tile.id === "regression" && !canRegress;
            const checked = session.categories.includes(tile.id);
            return (
              <div
                key={tile.id}
                className={`rounded-card border p-4 ${
                  checked ? "border-action bg-[#F5F8FF]" : "border-hairline"
                } ${disabled ? "opacity-60" : ""}`}
              >
                <div className="flex items-start gap-3">
                  <input
                    id={`category-${tile.id}`}
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => {
                      session.toggleCategory(tile.id);
                    }}
                    className="mt-1 h-4 w-4"
                  />
                  <label htmlFor={`category-${tile.id}`} className="text-sm">
                    <span className="block font-semibold">{tile.label}</span>
                    <span className="mt-1 block text-muted">{tile.note}</span>
                    {disabled ? (
                      <span className="mt-2 block text-xs text-[#B54708]">
                        Available once a run has finished in this session, because there is nothing
                        to compare against yet.
                      </span>
                    ) : null}
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="mt-8">
        <legend className="text-sm font-medium">Viewports</legend>
        <p className="mt-1 text-sm text-muted">
          Simulated sizes, not physical devices. Each viewport a test runs at uses one of the 20
          slots.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          {VIEWPORTS.map((viewport) => (
            <div key={viewport.id} className="flex items-center gap-2 rounded-card border border-hairline px-4 py-3">
              <input
                id={`viewport-${viewport.id}`}
                type="checkbox"
                checked={session.viewports.includes(viewport.id)}
                onChange={() => {
                  session.toggleViewport(viewport.id);
                }}
                className="h-4 w-4"
              />
              <label htmlFor={`viewport-${viewport.id}`} className="text-sm">
                {viewport.label}
              </label>
            </div>
          ))}
        </div>
      </fieldset>

      {session.categories.length === 0 ? (
        <p role="status" className="mt-6 rounded-card bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          Select at least one category. With none selected there is nothing to plan.
        </p>
      ) : null}

      <div className="mt-8 flex gap-3">
        <button
          type="button"
          onClick={() => {
            session.goTo(3);
          }}
          className="rounded-card border border-hairline px-5 py-3 text-sm font-semibold"
        >
          Back
        </button>
        <button
          type="button"
          disabled={session.categories.length === 0 || session.viewports.length === 0}
          onClick={() => {
            session.generatePlan();
          }}
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          Generate test plan <span aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  );
}
