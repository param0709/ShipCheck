import type { TestCase } from "./contracts.js";

export const BUDGET = {
  maxInitialCases: 20,
  maxAdaptiveCases: 5,
  maxTotalCases: 25,
  caseTimeLimitMs: 60_000,
  runTimeLimitMs: 900_000,
} as const;

export interface BudgetState {
  readonly initialCases: number;
  readonly adaptiveCases: number;
}

export type BudgetRefusal =
  | { ok: false; reason: "initial_cap" | "adaptive_cap" | "total_cap" | "duplicate" };

export type BudgetDecision = { ok: true } | BudgetRefusal;

/** Each viewport execution consumes its own slot, so cases are counted, not requirements. */
export function countSlots(cases: readonly TestCase[]): BudgetState {
  let initialCases = 0;
  let adaptiveCases = 0;
  for (const testCase of cases) {
    if (!testCase.selected) continue;
    if (testCase.source === "approved") initialCases += 1;
    else adaptiveCases += 1;
  }
  return { initialCases, adaptiveCases };
}

export function canApprovePlan(cases: readonly TestCase[]): BudgetDecision {
  const { initialCases } = countSlots(cases);
  if (initialCases > BUDGET.maxInitialCases) return { ok: false, reason: "initial_cap" };
  return { ok: true };
}

export function canAddAdaptiveCase(
  existing: readonly TestCase[],
  candidate: Pick<TestCase, "requirementIds" | "title" | "viewport">,
): BudgetDecision {
  const { initialCases, adaptiveCases } = countSlots(existing);
  const duplicate = existing.some(
    (testCase) =>
      testCase.title.trim().toLowerCase() === candidate.title.trim().toLowerCase() &&
      testCase.viewport === candidate.viewport,
  );
  if (duplicate) return { ok: false, reason: "duplicate" };
  if (adaptiveCases >= BUDGET.maxAdaptiveCases) return { ok: false, reason: "adaptive_cap" };
  if (initialCases + adaptiveCases >= BUDGET.maxTotalCases) return { ok: false, reason: "total_cap" };
  return { ok: true };
}
