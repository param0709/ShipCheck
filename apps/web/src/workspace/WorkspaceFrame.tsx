import { useEffect, useRef, type ReactNode } from "react";
import { localHref } from "../local/runtime.js";
import { Logo } from "../ui/Logo.js";

export const TOTAL_STEPS = 7;

export interface CompletedStep {
  readonly label: string;
  readonly summary: string;
  readonly onEdit?: () => void;
}

function ProgressHeader({
  step,
  completed,
}: {
  readonly step: number;
  readonly completed: readonly CompletedStep[];
}): JSX.Element {
  return (
    <div className="mx-auto max-w-shell px-6 pt-8">
      <p className="text-sm font-semibold">
        Step {step} of {TOTAL_STEPS}
      </p>
      <div
        role="progressbar"
        aria-valuenow={step}
        aria-valuemin={1}
        aria-valuemax={TOTAL_STEPS}
        aria-label={`Step ${String(step)} of ${String(TOTAL_STEPS)}`}
        className="mt-2 h-1.5 w-full rounded-full bg-hairline"
      >
        <div
          className="h-1.5 rounded-full bg-action"
          style={{ width: `${String((step / TOTAL_STEPS) * 100)}%` }}
        />
      </div>
      {completed.length === 0 ? null : (
        <ul className="mt-5 flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-hairline pb-5 text-sm">
          {completed.map((item) => (
            <li key={item.label} className="flex items-center gap-2">
              <span aria-hidden="true" className="grid h-5 w-5 place-items-center rounded-full bg-[#ECFDF3] text-xs text-[#027A48]">
                ✓
              </span>
              <span className="font-semibold">{item.label}</span>
              <span className="text-muted">· {item.summary}</span>
              {item.onEdit === undefined ? null : (
                <button type="button" onClick={item.onEdit} className="text-action underline">
                  Edit
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One drawer at a time, Escape closes it, and focus returns where it came from. */
export function RightPanel({
  title,
  open,
  onClose,
  children,
}: {
  readonly title: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}): JSX.Element | null {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    opener.current = document.activeElement;
    panel.current?.focus();
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label={title}
      aria-modal="false"
      tabIndex={-1}
      // Below the header, so the toggles there stay reachable while it is open.
      className="fixed bottom-0 right-0 top-[73px] z-20 w-full overflow-y-auto border-l border-hairline bg-white p-6 shadow-xl md:w-1/3"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Close panel" className="text-muted">
          ✕
        </button>
      </div>
      <div className="mt-4">{children}</div>
    </div>
  );
}

export function WorkspaceFrame({
  projectName,
  mode,
  step,
  completed,
  error,
  assistant,
  onExit,
  signOut,
  children,
}: {
  readonly projectName: string;
  readonly mode: "demo" | "external";
  readonly step: number;
  readonly completed: readonly CompletedStep[];
  readonly error?: string;
  readonly assistant?: ReactNode;
  /** When given, leaving is confirmed first instead of following the link. */
  readonly onExit?: () => void;
  /** The hosted service's sign-out control. Absent in demo and local modes, which have no session. */
  readonly signOut?: ReactNode;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <div className="min-h-screen">
      <header className="border-b border-hairline">
        <div className="mx-auto flex max-w-shell flex-wrap items-center gap-x-4 gap-y-2 px-6 py-4">
          <a href={localHref("/")} aria-label="ShipCheck home">
            <Logo size={24} />
          </a>
          <div className="mx-auto flex min-w-0 items-center gap-3">
            <span className="truncate text-lg font-bold">{projectName}</span>
            <span className="rounded-full bg-[#EEF4FF] px-3 py-1 text-xs font-semibold text-action">
              {mode === "demo" ? "Demo mode" : "External mode"}
            </span>
          </div>
          <div className="flex items-center gap-4 text-sm">
            {assistant}
            {signOut}
            {onExit === undefined ? (
              <a href={localHref("/")} className="text-muted hover:text-ink">
                Exit
              </a>
            ) : (
              <button type="button" onClick={onExit} className="text-muted hover:text-ink">
                Exit
              </button>
            )}
          </div>
        </div>
      </header>
      <ProgressHeader step={step} completed={completed} />
      {error === undefined ? null : (
        <div className="mx-auto max-w-shell px-6 pt-5">
          <p
            role="alert"
            className="rounded-card border border-[#FDA29B] bg-[#FEF3F2] px-4 py-3 text-sm text-[#B42318]"
          >
            {error}
          </p>
        </div>
      )}
      <main className="mx-auto max-w-shell px-6 py-8">{children}</main>
    </div>
  );
}
