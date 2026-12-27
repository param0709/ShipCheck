import { create } from "zustand";
import {
  extractRequirements,
  type ExtractionResult,
  type PageText,
  type Requirement,
} from "@shipcheck/core";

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
  readonly domainConfirmed: boolean;
  readonly error: string | null;

  setField: (patch: Partial<Pick<SessionState, "projectName" | "url" | "description" | "authorised">>) => void;
  goTo: (step: Step) => void;
  setError: (message: string | null) => void;
  acceptDocument: (facts: FileFacts, pages: readonly PageText[]) => void;
  clearDocument: () => void;
  confirmDomain: () => void;
  updateRequirement: (id: string, patch: Partial<Requirement>) => void;
  addRequirement: () => void;
  deleteRequirement: (id: string) => void;
  mergeRequirements: (intoId: string, fromId: string) => void;
  reset: () => void;
}

const DEMO_DEFAULTS = {
  projectName: "VoltCart",
  url: `${globalThis.location?.origin ?? ""}/voltcart`,
} as const;

function base(mode: "demo" | "external"): Omit<
  SessionState,
  | "setField" | "goTo" | "setError" | "acceptDocument" | "clearDocument" | "confirmDomain"
  | "updateRequirement" | "addRequirement" | "deleteRequirement" | "mergeRequirements" | "reset"
> {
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
    domainConfirmed: false,
    error: null,
  };
}

/**
 * Everything about a project lives here, in memory only. Nothing is written to
 * localStorage, sessionStorage, IndexedDB or a server: a reload ends the session.
 */
export const useSession = create<SessionState>((set, get) => ({
  ...base("demo"),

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
      domainConfirmed: false,
      error: null,
    });
  },

  // An edit upstream invalidates everything derived from it.
  clearDocument: () => {
    set({ file: null, pages: [], extraction: null, requirements: [], domainConfirmed: false });
  },

  confirmDomain: () => {
    set({ domainConfirmed: true });
  },

  updateRequirement: (id, patch) => {
    set((state) => ({
      requirements: state.requirements.map((requirement) =>
        // Original ID and source spans survive every edit.
        requirement.id === id
          ? { ...requirement, ...patch, id: requirement.id, sourceSpans: requirement.sourceSpans }
          : requirement,
      ),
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
          // No source span: this one came from you, not from the PDF.
          sourceSpans: [],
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

  reset: () => {
    set({ ...base(get().mode) });
  },
}));

/** A mandatory capability ShipCheck cannot drive blocks the whole document. */
export function blockingRequirements(requirements: readonly Requirement[]): readonly Requirement[] {
  return requirements.filter(
    (requirement) => requirement.mandatory && requirement.support === "unsupported",
  );
}
