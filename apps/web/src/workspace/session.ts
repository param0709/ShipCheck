import { create } from "zustand";
import {
  BUDGET,
  approvedRunEnvelopeSchema,
  buildReport,
  extractRequirements,
  reclassifyRequirement,
  planTests,
  type ApprovedRunEnvelope,
  type ExtractionResult,
  type Outcome,
  type PageText,
  type ReportSnapshot,
  type DocumentDomain,
  type PortablePlan,
  type Requirement,
  type RunSnapshot,
  type TestCase,
  type Viewport,
} from "@shipcheck/core";

import { clearExecutionAttempt } from "../run/attempt.js";

export type RerunScope = "all" | "failed" | "unchecked" | "selected";

export type Step = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface FileFacts {
  readonly name: string;
  readonly pageCount: number;
  readonly bytes: number;
}

export interface SessionState {
  readonly mode: "demo" | "external";
  readonly step: Step;
  readonly projectName: string;
  readonly url: string;
  readonly description: string;
  readonly authorised: boolean;
  readonly file: FileFacts | null;
  readonly pages: readonly PageText[];
  readonly extraction: ExtractionResult | null;
  readonly requirements: readonly Requirement[];
  /**
   * ShipCheck tests e-commerce and nothing else, so the industry is not a
   * question put to the person. It is set here and shown as a fact.
   */
  /** What the document looks like. A label for the review screen only. */
  readonly domain: DocumentDomain;
  readonly error: string | null;

  readonly categories: readonly Requirement["category"][];
  /**
   * The size every test runs at. Desktop is the only one offered, so this is
   * not a choice on screen; the engine still supports a second size, and a
   * rerun keeps whatever its cases were planned at.
   */
  readonly viewports: readonly Viewport[];
  readonly cases: readonly TestCase[];
  readonly gaps: readonly { readonly requirementId: string; readonly reason: string }[];
  readonly hasCompletedRun: boolean;
  /** Set once, at approval. Nothing may run outside it. */
  readonly envelope: ApprovedRunEnvelope | null;
  readonly snapshot: RunSnapshot | null;
  /** The one report every screen, the assistant and the export read from. */
  readonly report: ReportSnapshot | null;
  readonly previousReport: ReportSnapshot | null;
  /** Results carried over from an earlier run, never counted as freshly tested. */
  readonly staleCaseIds: readonly string[];
  readonly outcomes: readonly Outcome[];
  readonly runNumber: number;
  readonly revision: number;
  readonly rankerMode: "semantic" | "limited";
  readonly rankerReason: string;
  /** The assistant drawer. Only one drawer is ever open at a time. */
  readonly assistantOpen: boolean;
  /** Set when a citation is followed, read and cleared by the report. */
  readonly focus: { readonly kind: "requirement" | "case" | "defect"; readonly id: string } | null;
  /**
   * Whether this project's records may be sent to the Gemini service for
   * wording. Off until the person says yes, asked once per session, and never
   * written to storage.
   */
  readonly aiConsent: boolean;
  /** Version of the separate page-content sharing approval, if granted. */
  readonly pageContextConsent: string | null;
  /**
   * The cloud run this page is following, if it is following one it did not
   * start — after a reload, or in a second tab. Nothing about its progress is
   * held here: the run itself is the record.
   */
  readonly cloudRunId: string | null;

  /** Opens a clean session for this mode, or keeps the one already open in it. */
  enter: (mode: "demo" | "external") => void;
  setField: (patch: Partial<Pick<SessionState, "projectName" | "url" | "description" | "authorised">>) => void;
  goTo: (step: Step) => void;
  setError: (message: string | null) => void;
  acceptDocument: (facts: FileFacts, pages: readonly PageText[]) => void;
  clearDocument: () => void;
  updateRequirement: (id: string, patch: Partial<Requirement>) => void;
  addRequirement: () => void;
  deleteRequirement: (id: string) => void;
  mergeRequirements: (intoId: string, fromId: string) => void;
  toggleCategory: (category: Requirement["category"]) => void;
  /** Adds or removes a screen size. The last one cannot be removed. */
  toggleViewport: (viewport: Viewport) => void;
  generatePlan: () => void;
  toggleCase: (id: string) => void;
  removeCase: (id: string) => void;
  setRanker: (mode: "semantic" | "limited", reason: string) => void;
  toggleAssistant: (open?: boolean) => void;
  setFocus: (focus: SessionState["focus"]) => void;
  setAiConsent: (allowed: boolean) => void;
  setPageContextConsent: (version: string | null) => void;
  /**
   * Loads a plan reviewed elsewhere: the requirements, the cases and the
   * preferences, with the document's own totals. It deliberately does not load
   * an approval — permission is about a site and a moment, so the person gives
   * it again here — and it clears anything a previous session had open.
   */
  importPlan: (plan: PortablePlan) => void;
  approve: () => void;
  /** Picks up a run that is already going in the cloud, with its own plan. */
  resumeCloudRun: (input: {
    readonly runId: string;
    readonly origin: string;
    readonly envelope: ApprovedRunEnvelope;
    readonly cases: readonly TestCase[];
    readonly requirements: readonly Requirement[];
  }) => void;
  finishRun: (snapshot: RunSnapshot) => void;
  /** Reopens the plan for a fresh approval of a narrower scope. */
  rerun: (scope: RerunScope, ids?: readonly string[]) => boolean;
  reset: () => void;
}

const DEMO_DEFAULTS = {
  projectName: "VoltCart",
  url: `${globalThis.location?.origin ?? ""}/voltcart`,
} as const;

type SessionData = Omit<SessionState, {
  [K in keyof SessionState]: SessionState[K] extends (...args: never[]) => unknown ? K : never;
}[keyof SessionState]>;

function base(mode: "demo" | "external"): SessionData {
  return {
    mode,
    step: 1,
    projectName: mode === "demo" ? DEMO_DEFAULTS.projectName : "",
    url: mode === "demo" ? DEMO_DEFAULTS.url : "",
    description: "",
    authorised: mode === "demo",
    file: null,
    pages: [],
    extraction: null,
    requirements: [],
    domain: "general",
    error: null,
    categories: [],
    viewports: ["desktop"],
    cases: [],
    gaps: [],
    hasCompletedRun: false,
    envelope: null,
    snapshot: null,
    report: null,
    previousReport: null,
    staleCaseIds: [],
    outcomes: [],
    runNumber: 0,
    revision: 0,
    rankerMode: "limited",
    rankerReason:
      "Limited functionality: the local model has not been loaded yet, so ranking uses wording alone.",
    assistantOpen: false,
    focus: null,
    aiConsent: false,
    pageContextConsent: null,
    cloudRunId: null,
  };
}

/**
 * Everything about a project lives here, in memory only. Nothing is written to
 * localStorage, sessionStorage, IndexedDB or a server: a reload ends the session.
 */
export const useSession = create<SessionState>((set, get) => ({
  ...base("demo"),

  enter: (mode) => {
    if (get().mode !== mode) set(base(mode));
  },

  setField: (patch) => {
    set((state) => ({ ...state, ...patch }));
  },

  goTo: (step) => {
    set({ step, error: null });
  },

  setError: (message) => {
    set({ error: message });
  },

  acceptDocument: (facts, pages) => {
    const extraction = extractRequirements(pages);
    set({
      file: facts,
      pages,
      extraction,
      requirements: extraction.requirements,
      // What the document looks like, which labels the review screen. No
      // capability depends on it: a travel or jobs document is planned with
      // the same engine as a shop.
      domain: extraction.suggestedDomain,
      error: null,
    });
  },

  // An edit upstream invalidates everything derived from it.
  clearDocument: () => {
    set({ file: null, pages: [], extraction: null, requirements: [] });
  },

  updateRequirement: (id, patch) => {
    // Any edit here invalidates the plan built from it.
    set((state) => ({
      cases: [],
      gaps: [],
      requirements: state.requirements.map((requirement) => {
        if (requirement.id !== id) return requirement;
        // Original ID, source spans, number and section survive every edit.
        const edited: Requirement = {
          ...requirement,
          ...patch,
          id: requirement.id,
          sourceSpans: requirement.sourceSpans,
          originalNumber: requirement.originalNumber,
          section: requirement.section,
        };
        // Changing the wording changes what the wording says. Without this,
        // rewriting "issue a refund" as "show the refund policy" left the
        // requirement flagged as something ShipCheck refuses to do, and the
        // reviewer could not get past it.
        const rewritten =
          patch.text !== undefined || patch.expected !== undefined || patch.precondition !== undefined;
        if (!rewritten) return edited;
        const reread = reclassifyRequirement(edited);
        // The reviewer's own choice to include or exclude stands, unless the
        // new wording is something ShipCheck refuses outright.
        return reread.support === "unsupported" ? { ...reread, selected: false } : reread;
      }),
    }));
  },

  addRequirement: () => {
    const existing = get().requirements;
    let index = existing.length + 1;
    let id = `N${String(index).padStart(2, "0")}`;
    while (existing.some((requirement) => requirement.id === id)) {
      index += 1;
      id = `N${String(index).padStart(2, "0")}`;
    }
    set({
      requirements: [
        ...existing,
        {
          id,
          // No source span: this one came from you, not from the PDF, so it
          // counts towards the approved scope and never towards the
          // document's own fulfilment.
          sourceSpans: [],
          originalNumber: "",
          section: "",
          confidence: 1,
          text: "New requirement",
          feature: "Unclassified",
          category: "functional",
          precondition: "",
          expected: "",
          constraints: [],
          assumptions: ["Added by hand. It counts towards the approved scope only."],
          support: "ambiguous",
          supportReason: "Describe the observable behaviour so ShipCheck can plan a check.",
          mandatory: false,
          selected: true,
        },
      ],
    });
  },

  deleteRequirement: (id) => {
    set((state) => ({
      cases: [],
      gaps: [],
      requirements: state.requirements.filter((requirement) => requirement.id !== id),
    }));
  },

  mergeRequirements: (intoId, fromId) => {
    set((state) => {
      const from = state.requirements.find((requirement) => requirement.id === fromId);
      if (from === undefined) return state;
      return {
        requirements: state.requirements
          .map((requirement) =>
            requirement.id === intoId
              ? {
                  ...requirement,
                  // Both sources keep their mapping, so scoring stays honest.
                  sourceSpans: [...requirement.sourceSpans, ...from.sourceSpans],
                  expected: `${requirement.expected} ${from.expected}`.trim(),
                  assumptions: [
                    ...requirement.assumptions,
                    `Merged with ${fromId}. Credit is given only when both assertions pass.`,
                  ],
                }
              : requirement,
          )
          .filter((requirement) => requirement.id !== fromId),
      };
    });
  },

  toggleCategory: (category) => {
    set((state) => ({
      cases: [],
      gaps: [],
      categories: state.categories.includes(category)
        ? state.categories.filter((item) => item !== category)
        : [...state.categories, category],
    }));
  },

  toggleViewport: (viewport) => {
    set((state) => {
      const chosen = state.viewports.includes(viewport)
        ? state.viewports.filter((entry) => entry !== viewport)
        : [...state.viewports, viewport];
      // Something has to be measured somewhere. Desktop first, so the order
      // decides which size a functional case runs at and the plan can say so.
      if (chosen.length === 0) return state;
      const ordered: Viewport[] = (["desktop", "mobile"] as const).filter((entry) =>
        chosen.includes(entry),
      );
      // The plan was built for the old sizes.
      return { ...state, viewports: ordered, cases: [], gaps: [] };
    });
  },

  generatePlan: () => {
    const state = get();
    const plan = planTests({
      requirements: state.requirements,
      categories: state.categories,
      viewports: state.viewports,
    });
    set({ cases: plan.cases, gaps: plan.gaps, step: 5, envelope: null, snapshot: null });
  },

  toggleCase: (id) => {
    set((state) => ({
      envelope: null,
      cases: state.cases.map((testCase) =>
        testCase.id === id ? { ...testCase, selected: !testCase.selected } : testCase,
      ),
    }));
  },

  removeCase: (id) => {
    set((state) => ({ envelope: null, cases: state.cases.filter((testCase) => testCase.id !== id) }));
  },

  /** One approval, bound to this exact scope and nothing wider. */
  approve: () => {
    const state = get();
    const selected = state.cases.filter((testCase) => testCase.selected);
    const revision = state.revision + 1;
    const envelope = approvedRunEnvelopeSchema.parse({
      projectId: state.projectName === "" ? "project" : state.projectName,
      revision,
      approvedOrigin: new URL(state.url).origin,
      caseIds: selected.map((testCase) => testCase.id),
      viewports: [...new Set(selected.map((testCase) => testCase.viewport))],
      allowedActions: [
        "observe",
        "search_catalogue",
        "filter_category",
        "sort_results",
        "open_product",
        "add_to_cart",
        "set_quantity",
        "remove_from_cart",
        "apply_coupon",
        "check_delivery",
        "fill_field",
        "choose_option",
        "submit_safe_form",
        "measure_layout",
        "capture_evidence",
        "reset",
      ],
      maxInitialCases: BUDGET.maxInitialCases,
      maxAdaptiveCases: BUDGET.maxAdaptiveCases,
      maxTotalCases: BUDGET.maxTotalCases,
      caseTimeLimitMs: BUDGET.caseTimeLimitMs,
      runTimeLimitMs: BUDGET.runTimeLimitMs,
    });
    // Every deliberate approval is its own execution, even where an earlier
    // one carried the same project and revision: the person pressing approve
    // means new results, never an old report handed back.
    clearExecutionAttempt();
    set({ envelope, revision, snapshot: null, step: 6, cloudRunId: null });
  },

  resumeCloudRun: (input) => {
    const state = get();
    set({
      mode: state.mode,
      cloudRunId: input.runId,
      url: input.origin,
      projectName: state.projectName === "" ? input.envelope.projectId : state.projectName,
      authorised: true,
      requirements: input.requirements,
      cases: input.cases,
      envelope: input.envelope,
      revision: input.envelope.revision,
      snapshot: null,
      report: null,
      outcomes: [],
      step: 6,
    });
  },

  /**
   * One report snapshot is built here and nowhere else. A case that this run
   * did not touch keeps its earlier result, marked stale, so no old figure is
   * ever presented as freshly measured.
   */
  finishRun: (snapshot) => {
    // The run is over, so the execution it belonged to is forgotten and this
    // browser keeps nothing about the project.
    clearExecutionAttempt();
    const state = get();
    const fresh = new Set(snapshot.outcomes.map((outcome) => outcome.caseId));
    const carried = state.outcomes.filter((outcome) => !fresh.has(outcome.caseId));
    const outcomes = [...carried, ...snapshot.outcomes];
    const ran = new Map(snapshot.cases.map((testCase) => [testCase.id, testCase]));
    const cases: TestCase[] = state.cases.map((testCase) => {
      const run = ran.get(testCase.id);
      return run ?? { ...testCase, selected: carried.some((o) => o.caseId === testCase.id) };
    });
    for (const added of snapshot.cases) {
      if (!cases.some((testCase) => testCase.id === added.id)) cases.push(added);
    }
    const staleCaseIds = carried
      .map((outcome) => outcome.caseId)
      .filter((caseId) => cases.some((testCase) => testCase.id === caseId));
    const runNumber = state.runNumber + 1;
    const report = buildReport({
      runId: snapshot.runId,
      runNumber,
      projectName: state.projectName === "" ? "This site" : state.projectName,
      mode: state.mode,
      origin: state.url,
      state: snapshot.state,
      startedAt: snapshot.startedAt,
      finishedAt: snapshot.finishedAt,
      durationMs: snapshot.activeMs,
      requirements: state.requirements,
      cases,
      outcomes,
      events: snapshot.events,
      previous: state.report,
      staleCaseIds,
      modelUsage: snapshot.modelUsage ?? null,
      ...(state.extraction === null
        ? {}
        : {
            documentCoverage: {
              total: state.extraction.documentTotal,
              unplanned: state.extraction.overflow.length,
            },
          }),
    });
    set({
      snapshot,
      hasCompletedRun: true,
      cases,
      outcomes,
      staleCaseIds,
      runNumber,
      previousReport: state.report,
      report,
    });
  },

  /**
   * A rerun never starts by itself. It narrows the scope and hands the plan
   * back for a fresh approval, and an empty scope cannot start at all.
   */
  rerun: (scope, ids = []) => {
    const state = get();
    const chosen = new Set(ids);
    const inScope = (testCase: TestCase): boolean => {
      const outcome = state.outcomes.find((item) => item.caseId === testCase.id);
      if (scope === "all") return true;
      if (scope === "selected") return chosen.has(testCase.id);
      if (scope === "failed") return outcome?.status === "failed";
      return outcome?.status === "unchecked";
    };
    const cases = state.cases.map((testCase) => ({ ...testCase, selected: inScope(testCase) }));
    if (!cases.some((testCase) => testCase.selected)) return false;
    set({ cases, envelope: null, snapshot: null, step: 5 });
    return true;
  },

  setRanker: (mode, reason) => {
    set({ rankerMode: mode, rankerReason: reason });
  },

  toggleAssistant: (open) => {
    set((state) => ({ assistantOpen: open ?? !state.assistantOpen }));
  },

  setFocus: (focus) => {
    set({ focus });
  },

  setPageContextConsent: (version) => { set({ pageContextConsent: version }); },
  setAiConsent: (allowed) => {
    set({ aiConsent: allowed });
  },

  importPlan: (plan) => {
    set({
      ...base("external"),
      projectName: plan.project.name,
      url: plan.project.url,
      description: plan.project.description,
      domain: plan.project.domain,
      // Nobody has authorised anything in this session yet.
      authorised: false,
      requirements: plan.requirements,
      cases: plan.cases,
      categories: plan.preferences.categories,
      viewports: plan.preferences.viewports,
      // The document is not carried, only what it held, so fulfilment keeps
      // the denominator it was reviewed against.
      file:
        plan.document.fileName === ""
          ? null
          : { name: plan.document.fileName, pageCount: plan.document.pageCount, bytes: 0 },
      extraction: {
        requirements: plan.requirements,
        overflow: [],
        documentTotal: plan.document.total,
        suggestedDomain: plan.project.domain,
        ambiguousText: [],
        notes:
          plan.document.unplanned > 0
            ? [
                `${String(plan.document.unplanned)} of this document's ${String(
                  plan.document.total,
                )} requirements are not in the plan, and they still count against the document's fulfilment.`,
              ]
            : [],
      },
      // Straight to the approval, which is the one thing that did not travel.
      step: 5,
    });
  },

  reset: () => {
    clearExecutionAttempt();
    set({ ...base(get().mode) });
  },
}));

/**
 * A mandatory capability ShipCheck cannot drive, which the reviewer has chosen
 * to keep in scope. An unsupported requirement that is out of scope does not
 * block anything: it is reported as excluded, with its reason, and it still
 * counts against the document's fulfilment. Blocking on an excluded item meant
 * one false match — a help article that mentioned refunds — stopped the whole
 * plan with nothing the reviewer could do but delete the requirement.
 */
export function blockingRequirements(requirements: readonly Requirement[]): readonly Requirement[] {
  return requirements.filter(
    (requirement) =>
      requirement.selected && requirement.mandatory && requirement.support === "unsupported",
  );
}

/** Requirements that are in the document but deliberately out of this run. */
export function excludedRequirements(
  requirements: readonly Requirement[],
): readonly Requirement[] {
  return requirements.filter((requirement) => !requirement.selected);
}
