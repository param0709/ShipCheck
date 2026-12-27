import type { Requirement, Viewport } from "@shipcheck/core";
import { useSession } from "./session.js";

/** Plain line icons, drawn here so the page carries no icon dependency. */
function Icon({ name }: { readonly name: string }): JSX.Element {
  const common = {
    width: 28,
    height: 28,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.6,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  if (name === "functional") {
    return (
      <svg {...common}>
        <path d="M5 3l12 9-5 1 3 6-2 1-3-6-5 4z" />
      </svg>
    );
  }
  if (name === "business_rules") {
    return (
      <svg {...common}>
        <rect x="4" y="3" width="16" height="18" rx="2" />
        <path d="M8 7h8M8 11h3M13 11h3M8 15h3M13 15h3" />
      </svg>
    );
  }
  if (name === "form_validation") {
    return (
      <svg {...common}>
        <rect x="3" y="7" width="18" height="10" rx="2" />
        <path d="M7 10v4M7 10h2M7 14h2" />
      </svg>
    );
  }
  if (name === "end_to_end") {
    return (
      <svg {...common}>
        <rect x="9" y="3" width="6" height="5" rx="1" />
        <rect x="3" y="16" width="6" height="5" rx="1" />
        <rect x="15" y="16" width="6" height="5" rx="1" />
        <path d="M12 8v4M6 16v-2h12v2" />
      </svg>
    );
  }
  if (name === "responsive") {
    return (
      <svg {...common}>
        <rect x="2" y="5" width="13" height="10" rx="1.5" />
        <rect x="17" y="9" width="5" height="10" rx="1.5" />
        <path d="M6 19h5" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M4 12a8 8 0 1 1 2.5 5.8" />
      <path d="M4 18v-5h5" />
    </svg>
  );
}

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

const VIEWPORTS: readonly { readonly id: Viewport; readonly label: string; readonly icon: string }[] = [
  { id: "desktop", label: "Desktop · 1440 × 900", icon: "responsive" },
  { id: "mobile", label: "Mobile · 390 × 844", icon: "form_validation" },
];

export function Step4Preferences(): JSX.Element {
  const session = useSession();
  const canRegress = session.hasCompletedRun;

  return (
    <div>
      <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">Testing preferences</h1>
      <p className="mt-3 max-w-2xl text-muted">
        Choose what ShipCheck should look at. Nothing is selected for you, and a category you leave
        out is recorded as an exclusion rather than a pass.
      </p>

      <fieldset className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <legend className="text-sm font-medium">Test categories</legend>
          <span className="text-sm text-muted">{session.categories.length} selected</span>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {TILES.map((tile) => {
            const disabled = tile.id === "regression" && !canRegress;
            const checked = session.categories.includes(tile.id);
            return (
              <div
                key={tile.id}
                className={`relative rounded-card border p-5 ${
                  checked ? "border-action bg-[#F5F8FF]" : "border-hairline"
                } ${disabled ? "opacity-70" : ""}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span className={checked ? "text-action" : "text-ink"}>
                    <Icon name={tile.id} />
                  </span>
                  <input
                    id={`category-${tile.id}`}
                    type="checkbox"
                    checked={checked}
                    disabled={disabled}
                    onChange={() => {
                      session.toggleCategory(tile.id);
                    }}
                    className="h-5 w-5 accent-[#0055FF]"
                  />
                </div>
                <label htmlFor={`category-${tile.id}`} className="mt-4 block text-sm">
                  <span className="block text-lg font-bold">{tile.label}</span>
                  <span className="mt-1 block text-muted">{tile.note}</span>
                  {disabled ? (
                    <span className="mt-2 block text-xs text-[#B54708]">
                      Available once a run has finished in this session, because there is nothing to
                      compare against yet.
                    </span>
                  ) : null}
                </label>
              </div>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="mt-10 border-t border-hairline pt-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <legend className="text-base font-bold">Viewports</legend>
            <p className="mt-1 text-sm text-muted">
              Simulated sizes, not physical devices. Each viewport a test runs at uses one of the 20
              slots.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            {VIEWPORTS.map((viewport) => (
              <div
                key={viewport.id}
                className={`flex items-center gap-2 rounded-card border px-4 py-3 ${
                  session.viewports.includes(viewport.id) ? "border-action bg-[#F5F8FF]" : "border-hairline"
                }`}
              >
                <input
                  id={`viewport-${viewport.id}`}
                  type="checkbox"
                  checked={session.viewports.includes(viewport.id)}
                  onChange={() => {
                    session.toggleViewport(viewport.id);
                  }}
                  className="h-4 w-4 accent-[#0055FF]"
                />
                <label htmlFor={`viewport-${viewport.id}`} className="flex items-center gap-2 text-sm">
                  <span className="text-muted">
                    <Icon name={viewport.icon} />
                  </span>
                  {viewport.label}
                </label>
              </div>
            ))}
          </div>
        </div>
      </fieldset>

      {session.categories.length === 0 ? (
        <p role="status" className="mt-6 rounded-card bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]">
          Select at least one category. With none selected there is nothing to plan.
        </p>
      ) : null}

      <div className="mt-8 flex justify-between gap-3">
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
