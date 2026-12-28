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
  /**
   * One masked screenshot of the page as it stands. The adapter does its own
   * masking and its own timing: `timeoutMs` is a bound it must honour itself,
   * so a capture that cannot finish is abandoned by the adapter rather than
   * left running behind a caller that stopped waiting.
   */
  captureMasked(options?: CaptureOptions): Promise<CaptureResult>;
  /**
   * The origin of the page as it stands right now, for an adapter that can say
   * cheaply. It is asked immediately before a screenshot, so a page that moved
   * since the last observation is never photographed. Optional: an adapter that
   * cannot answer leaves the attempt with the ownership it had established.
   */
  currentOrigin?(): Promise<string>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export interface CaptureOptions {
  /** How long the adapter may spend before it gives up and says so. */
  readonly timeoutMs?: number;
}

export type CaptureResult = { ref: string } | { unavailableReason: string };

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
