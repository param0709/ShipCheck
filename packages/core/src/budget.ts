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

export type BudgetRefusal = {
  ok: false;
  reason: "initial_cap" | "adaptive_cap" | "total_cap" | "duplicate" | "deselected";
};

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

/**
 * What makes one check different from another: the rules it answers, the kind
 * of case, the exact input, the viewport and the assertion. A title is not on
 * the list, because renaming a case does not make it a new one.
 */
export function scenarioKey(
  testCase: Pick<TestCase, "requirementIds" | "viewport"> &
    Partial<Pick<TestCase, "type" | "expectedOutcome" | "target">>,
): string {
  const target = testCase.target;
  return [
    [...testCase.requirementIds].sort().join("+"),
    testCase.type ?? "any",
    testCase.viewport,
    target === undefined
      ? "no-target"
      : `${target.kind}:${target.comparison}:${String(target.amountPaise)}:${target.basis}`,
    (testCase.expectedOutcome ?? "").trim().toLowerCase(),
  ].join("|");
}

export function canAddAdaptiveCase(
  existing: readonly TestCase[],
  candidate: Pick<TestCase, "requirementIds" | "title" | "viewport"> &
    Partial<Pick<TestCase, "type" | "expectedOutcome" | "target">>,
): BudgetDecision {
  const { initialCases, adaptiveCases } = countSlots(existing);
  const key = scenarioKey(candidate);
  // A case the person took out of the plan is not a slot to be reclaimed.
  const deselected = existing.some((testCase) => !testCase.selected && scenarioKey(testCase) === key);
  if (deselected) return { ok: false, reason: "deselected" };
  const duplicate = existing.some(
    (testCase) =>
      testCase.selected &&
      (scenarioKey(testCase) === key ||
        (testCase.title.trim().toLowerCase() === candidate.title.trim().toLowerCase() &&
          testCase.viewport === candidate.viewport)),
  );
  if (duplicate) return { ok: false, reason: "duplicate" };
  if (adaptiveCases >= BUDGET.maxAdaptiveCases) return { ok: false, reason: "adaptive_cap" };
  if (initialCases + adaptiveCases >= BUDGET.maxTotalCases) return { ok: false, reason: "total_cap" };
  return { ok: true };
}
