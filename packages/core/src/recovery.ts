import type { DiagnosticCode } from "./contracts.js";

/**
 * Recovery, reasoned from what the last pass actually met.
 *
 * Observe: the pass that stopped left its code, its reason and its last page.
 * Diagnose: that is turned into a cause, below. Plan: each cause has the moves
 * that answer it, best first, and a move is offered only where the page gives
 * it something to work with (a section to open, another page to go to, a model
 * to ask). Act and verify happen in the runner; reassess is the next call here,
 * with the history of what has been tried.
 *
 * A move is never one already made against an unchanged page, and none of
 * these weakens what a verdict needs: each changes where the evidence is looked
 * for, or how long for, never what counts as evidence.
 */
export type RecoveryCause = "content_absent" | "control_absent" | "ambiguous" | "not_settled" | "stale" | "data_unusable" | "unsupported" | "unknown";

export type RecoveryMove = "reveal_hidden" | "relocate" | "wait_for_content" | "alternative_control" | "alternative_extraction" | "reacquire" | "reinterpret_intent" | "model_proposal";

/** What the last page offered a recovery to work with. */
export interface RecoveryView {
  /** Sections, tabs or details blocks that hold content back. */
  readonly disclosures: number;
  /** Other pages of the site that can be reached from where the pass started, not yet tried. */
  readonly places: number;
  /** Whether an external model can be asked, with consent and budget. */
  readonly proposer: boolean;
  /** Whether the case reads a catalogue of products. */
  readonly catalogue: boolean;
  /** Whether the last page said it was still loading when it was read. */
  readonly busy?: boolean;
}

const STALE = /\b(?:detached|not attached|stale|execution context was destroyed|target closed|element is not attached|frame was detached)\b/iu;
const SAMPLE = /\b(?:sample entr(?:y|ies)|did not take the sample|answered the sample)\b/iu;
const ABSENT = /\b(?:no subtotal|no products? (?:could be|was|were)|no product name|nothing that names|is not on the page|not shown|does not show|no list)\b/iu;

/** Why a pass stopped, as a cause a different approach could answer. */
export function diagnose(code: DiagnosticCode | null, reason: string | undefined): RecoveryCause {
  const said = reason ?? "";
  if (STALE.test(said)) return "stale";
  switch (code) {
    case "TEST_DATA_UNAVAILABLE":
      return SAMPLE.test(said) ? "data_unusable" : "content_absent";
    case "EMPTY_CATALOGUE":
    case "PRODUCT_NOT_FOUND":
      return "content_absent";
    case "CONTROL_NOT_FOUND":
    case "INPUT_NOT_FOUND":
      return "control_absent";
    case "AMBIGUOUS_CONTROL":
      return "ambiguous";
    case "PAGE_LOAD_TIMEOUT":
      return "not_settled";
    case "UNSUPPORTED_INTENT":
      return "unsupported";
    default:
      return ABSENT.test(said) ? "content_absent" : "unknown";
  }
}

/** The moves that answer a cause, best first, before applicability is checked. */
function movesFor(cause: RecoveryCause, catalogue: boolean): readonly RecoveryMove[] {
  switch (cause) {
    case "content_absent":
      return catalogue
        ? ["relocate", "wait_for_content", "alternative_extraction", "reveal_hidden", "model_proposal"]
        : ["reveal_hidden", "relocate", "model_proposal", "wait_for_content"];
    case "control_absent":
      return ["reveal_hidden", "alternative_control", "relocate", "model_proposal", "wait_for_content"];
    case "ambiguous":
      return ["alternative_control", "reveal_hidden", "relocate", "model_proposal"];
    case "not_settled":
      return ["wait_for_content", "reacquire"];
    case "stale":
      return ["reacquire", "wait_for_content"];
    case "data_unusable":
      return ["model_proposal"];
    case "unsupported":
      return ["reinterpret_intent"];
    case "unknown":
      return ["wait_for_content", "relocate", "alternative_control", "model_proposal"];
  }
}

/** Whether the last page gives a move anything to work with. */
export function applicable(move: RecoveryMove, view: RecoveryView): boolean {
  switch (move) {
    case "reveal_hidden":
      return view.disclosures > 0;
    case "relocate":
      return view.places > 0;
    case "model_proposal":
      return view.proposer && view.disclosures + view.places > 0;
    case "alternative_extraction":
      return view.catalogue;
    default:
      return true;
  }
}

/** The moves worth making now, in order: answering the cause, applicable, and not yet tried. */
export function planRecovery(cause: RecoveryCause, view: RecoveryView, tried: ReadonlySet<RecoveryMove>): readonly RecoveryMove[] {
  const moves = movesFor(cause, view.catalogue);
  // A page that said it was still loading is given time before it is left.
  const ordered = view.busy === true && moves.includes("wait_for_content") ? ["wait_for_content" as const, ...moves.filter((move) => move !== "wait_for_content")] : moves;
  return ordered.filter((move) => !tried.has(move) && applicable(move, view));
}

/** Why a move was chosen for a cause, in a sentence for the record. */
export function rationaleFor(move: RecoveryMove, cause: RecoveryCause): string {
  const because: Record<RecoveryCause, string> = {
    content_absent: "the evidence the rule needs was not on the page the last pass read",
    control_absent: "the control the rule needs was not on the page the last pass read",
    ambiguous: "more than one control fitted and nothing on the page told them apart",
    not_settled: "the page had not finished arriving when it was read",
    stale: "the page replaced what the last pass was holding while it worked",
    data_unusable: "the site turned away the test data the last pass used",
    unsupported: "the rule did not resolve to a step ShipCheck can take",
    unknown: "the last pass stopped without naming a cause",
  };
  const does: Record<RecoveryMove, string> = {
    reveal_hidden: "opening the sections the page holds closed shows content no earlier pass could read",
    relocate: "another page of the site, chosen by how well it fits the rule's own words, may hold it",
    wait_for_content: "watching the page for longer lets late content arrive before it is read",
    alternative_control: "reaching past the control already tried tests the next most plausible one",
    alternative_extraction: "reading the products from the page's own text instead of its structured data",
    reacquire: "finding every control again by its role and name, from a fresh reading of the page",
    reinterpret_intent: "reading the requirement again, with a model where one may be asked",
    model_proposal: "a model was asked to pick one of the safe moves the page offers, which was then checked",
  };
  return `${because[cause][0]?.toUpperCase() ?? ""}${because[cause].slice(1)}, and ${does[move]}.`;
}
