import { BUDGET } from "./budget.js";
import { findThresholds } from "./extract.js";
import type { CaseTarget, Requirement, TestCase, Viewport } from "./contracts.js";
import { formatMoney, majorUnit, type Money } from "./money.js";

export interface PlanInput {
  readonly requirements: readonly Requirement[];
  readonly categories: readonly Requirement["category"][];
  readonly viewports: readonly Viewport[];
}

export interface PlanResult {
  readonly cases: readonly TestCase[];
  /** Coverage the budget could not pay for. Shown before approval, never hidden. */
  readonly gaps: readonly { readonly requirementId: string; readonly reason: string }[];
}

interface Candidate {
  readonly requirement: Requirement;
  readonly type: TestCase["type"];
  readonly title: string;
  readonly expected: string;
  readonly steps: readonly string[];
  /** 0 is first coverage for a requirement, higher is extra depth. */
  readonly depth: number;
  /** The exact input this case must be run against, where the rule gives one. */
  readonly target?: CaseTarget;
}

/**
 * Turns reviewed requirements into cases. First coverage is spread across every
 * requirement before any one of them gets depth, so a budget that runs out
 * leaves gaps in depth rather than whole requirements unchecked.
 */
export function planTests(input: PlanInput): PlanResult {
  const selected = input.requirements.filter(
    (requirement) =>
      requirement.selected &&
      requirement.support !== "unsupported" &&
      input.categories.includes(requirement.category),
  );

  const candidates = selected.flatMap(candidatesFor);
  candidates.sort((a, b) => a.depth - b.depth);

  const viewports = input.viewports.length === 0 ? (["desktop"] as const) : input.viewports;
  const cases: TestCase[] = [];
  const gaps: { requirementId: string; reason: string }[] = [];
  let counter = 1;

  for (const candidate of candidates) {
    // Responsive work is the only thing worth paying for twice.
    const wanted: readonly Viewport[] =
      candidate.requirement.category === "responsive" ? viewports : [viewports[0] ?? "desktop"];

    for (const viewport of wanted) {
      if (cases.length >= BUDGET.maxInitialCases) {
        gaps.push({
          requirementId: candidate.requirement.id,
          reason: `No slot left for “${candidate.title}”. The initial plan holds ${String(BUDGET.maxInitialCases)} cases, and each viewport uses one.`,
        });
        continue;
      }
      cases.push({
        id: `TC${String(counter).padStart(2, "0")}`,
        requirementIds: [candidate.requirement.id],
        title: candidate.title,
        type: candidate.type,
        category: candidate.requirement.category,
        viewport,
        preconditions: candidate.requirement.precondition === "" ? [] : [candidate.requirement.precondition],
        allowedSteps: [...candidate.steps],
        expectedOutcome: candidate.expected,
        selected: true,
        source: "approved",
        ...(candidate.target === undefined ? {} : { target: candidate.target }),
      });
      counter += 1;
    }
  }

  for (const requirement of input.requirements) {
    if (requirement.support === "unsupported") {
      gaps.push({
        requirementId: requirement.id,
        reason: requirement.supportReason,
      });
    } else if (requirement.selected && !input.categories.includes(requirement.category)) {
      gaps.push({
        requirementId: requirement.id,
        reason: `Its category is not selected, so nothing will be checked for it.`,
      });
    }
  }

  return { cases, gaps };
}

function candidatesFor(requirement: Requirement): Candidate[] {
  const thresholds = findThresholds(requirement.sourceSpans.map((span) => span.text).join(" "));
  const subject = requirement.text.replace(/\.$/, "");
  const list: Candidate[] = [
    {
      requirement,
      type: "positive",
      title: `${subject}: the ordinary case`,
      expected: requirement.expected,
      steps: ["observe", "act", "observe", "compare"],
      depth: 0,
    },
  ];

  for (const threshold of thresholds) {
    // Written in the currency the document used, in that currency's own
    // smallest unit. Nothing is converted and nothing is assumed: an ambiguous
    // mark travels with the case and is settled from the shop's evidence.
    const figure: Money = { amount: threshold.amount, currency: threshold.currency };
    const written = formatMoney(figure);
    const target: CaseTarget = {
      kind: "cart_subtotal",
      amountPaise: threshold.amount,
      comparison: "exactly",
      basis: "before_discounts",
      currency: threshold.currency,
      ambiguousCurrency: threshold.ambiguous.length > 1 ? [...threshold.ambiguous] : [],
      sourceRuleId: requirement.id,
      ruleOperator: threshold.operator,
      ruleAmountPaise: threshold.amount,
    };
    // The document stated only the side that does not qualify, so what should
    // happen at the figure itself is not written down anywhere and no case may
    // assert it. The case just under the line, which the rule does state, stands.
    if (threshold.stated !== "complement") list.push({
      requirement,
      type: "boundary",
      target,
      // The label is written from the same value the runner must reach, so the
      // two can never drift apart.
      title: `${subject}: exactly ${written}`,
      expected:
        threshold.operator === "at_least"
          ? `${written} meets the condition, because the document says ${threshold.phrase}.`
          : `${written} does not meet the condition, because the document says ${threshold.phrase}.`,
      steps: ["observe", "act", "observe", "compare"],
      depth: 1,
    });
    // The other half of the pair: one rupee under the line, where the rule
    // must not apply. Both inputs come from the rule itself, not from any
    // shop's catalogue.
    const step = majorUnit(threshold.currency);
    if (threshold.operator === "at_least" && threshold.amount > step) {
      const under: CaseTarget = { ...target, amountPaise: threshold.amount - step };
      const underWritten = formatMoney({ amount: under.amountPaise, currency: under.currency });
      list.push({
        requirement,
        type: "boundary",
        target: under,
        title: `${subject}: just under at ${underWritten}`,
        expected: `${underWritten} does not meet the condition, because the document says ${threshold.phrase}.`,
        steps: ["observe", "act", "observe", "compare"],
        depth: 1,
      });
    }

    list.push({
      requirement,
      type: "edge_case",
      title: `${subject}: well past ${written}`,
      expected: `The rule still holds above the threshold, including any cap the document states.`,
      steps: ["observe", "act", "observe", "compare"],
      depth: 2,
    });
  }

  if (requirement.category === "form_validation") {
    list.push({
      requirement,
      type: "negative",
      title: `${subject}: an invalid entry is refused`,
      expected: "An inline message appears and the action does not go through.",
      steps: ["observe", "fill", "act", "observe", "compare"],
      depth: 1,
    });
  }

  if (requirement.category === "end_to_end") {
    list.push({
      requirement,
      type: "multi_step",
      title: `${subject}: the whole journey`,
      expected: requirement.expected,
      steps: ["observe", "act", "observe", "act", "observe", "compare"],
      depth: 1,
    });
  }

  if (requirement.constraints.length > 0) {
    list.push({
      requirement,
      type: "state_consistency",
      title: `${subject}: the total stays consistent afterwards`,
      expected: "The figures shown still agree with each other after the change.",
      steps: ["observe", "act", "observe", "compare"],
      depth: 2,
    });
  }

  return list;
}

export interface PlanSummary {
  readonly selectedCases: number;
  readonly desktopCases: number;
  readonly mobileCases: number;
  readonly byRequirement: ReadonlyMap<string, readonly TestCase[]>;
  readonly remainingAdaptive: number;
  readonly timeLimitSeconds: number;
}

export function summarisePlan(cases: readonly TestCase[]): PlanSummary {
  const byRequirement = new Map<string, TestCase[]>();
  for (const testCase of cases) {
    for (const id of testCase.requirementIds) {
      const list = byRequirement.get(id) ?? [];
      list.push(testCase);
      byRequirement.set(id, list);
    }
  }
  const selected = cases.filter((testCase) => testCase.selected);
  return {
    selectedCases: selected.length,
    desktopCases: selected.filter((testCase) => testCase.viewport === "desktop").length,
    mobileCases: selected.filter((testCase) => testCase.viewport === "mobile").length,
    byRequirement,
    remainingAdaptive: BUDGET.maxAdaptiveCases,
    timeLimitSeconds: BUDGET.runTimeLimitMs / 1000,
  };
}
