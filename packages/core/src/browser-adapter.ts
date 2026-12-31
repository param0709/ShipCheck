import type { PageView, ViewElement } from "./agent/page-view.js";
import type { AgentStep, PerformResult } from "./agent/steps.js";
import type { Observation, Viewport } from "./contracts.js";

/**
 * The one interface both runtimes implement: the in-page demo adapter and the
 * Playwright runner. The coordinator may never reach past it into store state.
 */
export interface BrowserAdapter {
  readonly kind: "demo-dom" | "playwright";
  open(origin: string, viewport: Viewport): Promise<void>;
  /**
   * Forgets what the site stored in this browser — cookies, local and session
   * storage — so the next page opened is the one a first visitor sees. Optional:
   * an adapter that cannot do it leaves storage as it is.
   */
  forget?(origin: string): Promise<void>;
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
  /**
   * Waits, within its own bound, until the page has stopped filling in: the
   * document is ready, nothing says it is still busy, and two readings in a
   * row agree. Optional, because a static page needs none of it; an adapter
   * that offers it is how a client-rendered site is read at the right moment
   * rather than after a fixed sleep.
   */
  settle?(options?: SettleOptions): Promise<SettleReport>;
  /**
   * Leaves a field, as a person does when moving on to the next one. Many forms
   * only check an entry then. Optional: without it a form is judged on submit.
   */
  leave?(target: SemanticTarget): Promise<ActionResult>;
  /** Presses Enter in a search field, for a search with no button. Optional. */
  enter?(target: SemanticTarget): Promise<ActionResult>;
  /**
   * Opens every closed details block on the page, which shows what it holds and
   * sends nothing. Returns how many were opened. Optional: an adapter without
   * it leaves such blocks to be pressed like any other disclosure.
   */
  openDetails?(): Promise<number>;
  /**
   * The page as the agent reads it, with a reference on every control.
   * Optional: without it, and `perform`, no agent run is made on this adapter.
   */
  view?(): Promise<PageView>;
  /** Takes one step on an element that `view` handed out. */
  perform?(step: AgentStep, element?: ViewElement): Promise<PerformResult>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

export interface SettleOptions {
  /** The most time the adapter may spend waiting. */
  readonly timeoutMs?: number;
  /**
   * What is being waited for: the document alone, or content worth reading —
   * a list that has filled in, a spinner that has gone.
   */
  readonly expect?: "document" | "content";
}

export interface SettleReport {
  /** True when the page met the condition inside the bound. */
  readonly settled: boolean;
  /** How long the wait actually took. */
  readonly waitedMs: number;
  /** What it was waiting on when it stopped, for the record. */
  readonly reason: string;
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
  /** The name is the control's whole name, so a longer name that holds it is not meant. */
  readonly exact?: boolean;
  /** With `exact`: where no control has exactly that name, none is pressed. */
  readonly strict?: boolean;
  /**
   * The runner has evidence that this press changes only the visitor's own
   * basket (add, remove, apply a code), so that one change may reach the site.
   */
  readonly basket?: boolean;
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
