import type { Observation, Viewport } from "./contracts.js";

/**
 * The one interface both runtimes implement: the in-page demo adapter and the
 * Playwright runner. The coordinator may never reach past it into store state.
 */
export interface BrowserAdapter {
  readonly kind: "demo-dom" | "playwright";
  open(origin: string, viewport: Viewport): Promise<void>;
  observe(): Promise<Observation>;
  click(target: SemanticTarget): Promise<ActionResult>;
  fill(target: SemanticTarget, value: string): Promise<ActionResult>;
  selectOption(target: SemanticTarget, value: string): Promise<ActionResult>;
  measureOverflow(): Promise<{ horizontalOverflowPx: number }>;
  captureMasked(): Promise<{ ref: string } | { unavailableReason: string }>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

/** Targets are described by what a person can see, never by a site-specific selector. */
export interface SemanticTarget {
  readonly role: string;
  readonly name: string;
  readonly nth?: number;
}

export type ActionResult =
  | { ok: true; observation: Observation }
  | { ok: false; refusal: ActionRefusal; detail: string };

export type ActionRefusal =
  | "out_of_scope_origin"
  | "ambiguous_target"
  | "target_not_found"
  | "unsafe_submission"
  | "credential_prompt"
  | "budget_exhausted";
