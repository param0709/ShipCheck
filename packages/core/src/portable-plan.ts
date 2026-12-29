import { z } from "zod";

import {
  categorySchema,
  domainSchema,
  requirementSchema,
  testCaseSchema,
  viewportSchema,
  type Requirement,
  type TestCase,
} from "./contracts.js";

/**
 * A reviewed plan, in a form that can be carried from one ShipCheck to
 * another. The hosted site can read a document and plan a run but cannot drive
 * another website, so the plan it produced used to be thrown away: the person
 * was told to install the runner and upload the same document again, and
 * review the same requirements a second time. This is that work, written down.
 *
 * What it deliberately does not carry: the document itself, the extracted page
 * text, any screenshot, any result, and any approval. A plan is a statement of
 * what would be checked. Permission to check it is given again, by the person,
 * wherever the plan is run — an approval is about a site and a moment, and it
 * does not travel.
 */
export const PORTABLE_PLAN_VERSION = 1;

export const portablePlanSchema = z.object({
  kind: z.literal("shipcheck.plan"),
  version: z.literal(PORTABLE_PLAN_VERSION),
  /** When the plan was written, for the reader's benefit only. */
  createdAt: z.string().datetime(),
  /** Which ShipCheck wrote it, so a mismatch can be explained rather than guessed at. */
  producedBy: z.string().max(120),
  project: z.object({
    name: z.string().min(1).max(120),
    url: z.string().url(),
    description: z.string().max(2000).default(""),
    domain: domainSchema,
  }),
  document: z.object({
    /** The file the requirements were read from, by name only. */
    fileName: z.string().max(200).default(""),
    pageCount: z.number().int().nonnegative().default(0),
    /** Every requirement the document held, so fulfilment keeps its denominator. */
    total: z.number().int().nonnegative(),
    /** Requirements the document held that this plan does not cover. */
    unplanned: z.number().int().nonnegative().default(0),
  }),
  requirements: z.array(requirementSchema).min(1),
  cases: z.array(testCaseSchema),
  preferences: z.object({
    categories: z.array(categorySchema).default([]),
    viewports: z.array(viewportSchema).default(["desktop"]),
  }),
});

export type PortablePlan = z.infer<typeof portablePlanSchema>;

export interface PlanToExport {
  readonly projectName: string;
  readonly url: string;
  readonly description: string;
  readonly domain: PortablePlan["project"]["domain"];
  readonly fileName: string;
  readonly pageCount: number;
  readonly documentTotal: number;
  readonly unplanned: number;
  readonly requirements: readonly Requirement[];
  readonly cases: readonly TestCase[];
  readonly categories: readonly PortablePlan["preferences"]["categories"][number][];
  readonly viewports: readonly PortablePlan["preferences"]["viewports"][number][];
  readonly producedBy: string;
  readonly createdAt?: Date;
}

export function buildPortablePlan(input: PlanToExport): PortablePlan {
  return portablePlanSchema.parse({
    kind: "shipcheck.plan",
    version: PORTABLE_PLAN_VERSION,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    producedBy: input.producedBy,
    project: {
      name: input.projectName,
      url: input.url,
      description: input.description,
      domain: input.domain,
    },
    document: {
      fileName: input.fileName,
      pageCount: input.pageCount,
      total: input.documentTotal,
      unplanned: input.unplanned,
    },
    requirements: input.requirements,
    cases: input.cases,
    preferences: { categories: input.categories, viewports: input.viewports },
  });
}

export type PlanImport =
  | { readonly ok: true; readonly plan: PortablePlan; readonly notes: readonly string[] }
  | { readonly ok: false; readonly remedy: string };

/**
 * Reads a plan file. Everything about it is checked before any of it is used:
 * a file that is not a plan, a plan from a newer ShipCheck, a plan whose cases
 * name requirements it does not carry, and a plan for an address that cannot be
 * tested are all refused with the reason, rather than loaded half-way.
 */
export function readPortablePlan(text: string): PlanImport {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return { ok: false, remedy: "That file is not a ShipCheck plan: it is not readable as JSON." };
  }

  const shape = portablePlanSchema.safeParse(parsed);
  if (!shape.success) {
    const kind = (parsed as { kind?: unknown } | null)?.kind;
    if (kind !== "shipcheck.plan") {
      return { ok: false, remedy: "That file is not a ShipCheck plan." };
    }
    const version = (parsed as { version?: unknown }).version;
    if (typeof version === "number" && version > PORTABLE_PLAN_VERSION) {
      return {
        ok: false,
        remedy: `That plan was written by a newer ShipCheck (format ${String(version)}; this one reads ${String(PORTABLE_PLAN_VERSION)}). Update ShipCheck, or plan the run again here.`,
      };
    }
    const first = shape.error.issues[0];
    return {
      ok: false,
      remedy: `That plan could not be read: ${first?.path.join(".") ?? "file"} ${first?.message.toLowerCase() ?? "is not valid"}.`,
    };
  }

  const plan = shape.data;
  const known = new Set(plan.requirements.map((requirement) => requirement.id));
  const orphans = plan.cases.filter((testCase) =>
    testCase.requirementIds.some((id) => !known.has(id)),
  );
  if (orphans.length > 0) {
    return {
      ok: false,
      remedy: `That plan has ${String(orphans.length)} ${
        orphans.length === 1 ? "test that names a requirement" : "tests that name requirements"
      } it does not carry, so it is incomplete. Plan the run again here.`,
    };
  }

  const notes: string[] = [];
  if (plan.document.unplanned > 0) {
    notes.push(
      `${String(plan.document.unplanned)} of the document's ${String(
        plan.document.total,
      )} requirements are not in this plan, and they still count against the document's fulfilment.`,
    );
  }
  const unsupported = plan.requirements.filter(
    (requirement) => requirement.selected && requirement.support === "unsupported",
  );
  if (unsupported.length > 0) {
    notes.push(
      `${unsupported.map((requirement) => requirement.id).join(", ")} ${
        unsupported.length === 1 ? "is" : "are"
      } in scope but cannot be driven, so ${unsupported.length === 1 ? "it" : "they"} will be reported as unchecked.`,
    );
  }
  if (plan.cases.length === 0) {
    notes.push("This plan carries no tests, so there is nothing to run until you generate them.");
  }
  return { ok: true, plan, notes };
}
