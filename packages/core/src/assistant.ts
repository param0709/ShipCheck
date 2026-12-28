import type { Requirement, TestCase } from "./contracts.js";
import { categoryLabel, formatDuration, type ReportSnapshot } from "./report.js";
import { formatPercent } from "./scoring.js";

/**
 * A read-only assistant. It answers from the project's own records with
 * deterministic wording, cites what it used, and says plainly when it does not
 * know. It cannot change anything, and it never infers a result that was not
 * measured.
 */


export interface Citation {
  readonly kind: "requirement" | "case" | "defect" | "document";
  readonly id: string;
  readonly label: string;
}

export type AssistantRefusal = "edit" | "run" | "out_of_scope" | "no_run" | "unknown";

export interface AssistantAnswer {
  readonly text: string;
  readonly citations: readonly Citation[];
  /** True when every claim came from a record in this session. */
  readonly grounded: boolean;
  readonly refusal: AssistantRefusal | null;
}

export interface AssistantContext {
  readonly projectName: string;
  readonly requirements: readonly Requirement[];
  readonly cases: readonly TestCase[];
  readonly report: ReportSnapshot | null;
  /** Ranks project text against the question. Lexical or semantic, never both. */
  readonly rank?: (query: string, items: readonly string[]) => readonly number[];
}

const CHANGE = /\b(edit|change|update|rewrite|add|remove|delete|merge|approve|fix|implement)\b/iu;
const EXECUTE = /\b(run|rerun|re-run|start|launch|execute|test it|retry)\b/iu;
/**
 * The many ways a reader asks about the checks that did not complete. An
 * unchecked test is not a pass, not a failure and not a choice to skip, so
 * the question must not fall through to a requirement lookup and come back
 * with something that reads like an answer but is not one.
 */
const UNCHECKED_WORDS =
  /\bunchecked\b|\bskipped\b|\bincomplete\b|\b(?:not|never|couldn['’]?t|could not|cannot|can['’]?t|unable to|failed to|didn['’]?t)\s+(?:be\s+)?(?:tested?|checked?|verif(?:y|ied)|complete[d]?|run|reach(?:ed)?)\b/iu;

const RESULT_WORDS =
  /\b(fail|failed|failure|defect|bug|pass|passed|result|score|summary|summarise|summarize|report|overview|unchecked|outcome)\b/iu;

function idsIn(question: string): readonly string[] {
  return [...question.matchAll(/\b(?:TC|R|DEF|N)-?\d+[a-z]?\b/giu)].map((match) =>
    match[0].toUpperCase().replace("DEF", "DEF-").replace("DEF--", "DEF-"),
  );
}

function cite(kind: Citation["kind"], id: string, label: string): Citation {
  return { kind, id, label };
}

const STOP = new Set([
  "the", "and", "for", "why", "what", "which", "how", "does", "did", "was", "are", "test",
  "tests", "about", "with", "this", "that", "from", "you",
]);

function best(context: AssistantContext, question: string): Requirement | null {
  const items = context.requirements;
  if (items.length === 0) return null;
  const texts = items.map(
    (requirement) => `${requirement.id} ${requirement.feature} ${requirement.text} ${requirement.expected}`,
  );
  const scores = context.rank?.(question, texts);
  if (scores === undefined) {
    // Amounts matter as much as words here: "₹3,000" is the whole question.
    const needle = question.toLowerCase().replace(/[?.,!]+$/gu, "");
    const words = needle
      .split(/\s+/u)
      .map((word) => word.replace(/^[^\p{L}\p{N}₹]+|[^\p{L}\p{N}]+$/gu, ""))
      .filter((word) => word.length > 2 && !STOP.has(word));
    let top: Requirement | null = null;
    let topHits = 0;
    items.forEach((requirement, index) => {
      const text = (texts[index] ?? "").toLowerCase();
      const hits = words.filter((word) => text.includes(word)).length;
      if (hits > topHits) {
        topHits = hits;
        top = requirement;
      }
    });
    return topHits === 0 ? null : top;
  }
  let topIndex = -1;
  let topScore = 0.15;
  scores.forEach((score, index) => {
    if (score > topScore) {
      topScore = score;
      topIndex = index;
    }
  });
  return topIndex === -1 ? null : (items[topIndex] ?? null);
}

/** Enough of the clause to recognise it, cut on a word. */
function shorten(text: string, limit = 240): string {
  const clean = text.replace(/\s+/gu, " ").trim();
  if (clean.length <= limit) return clean;
  return `${clean.slice(0, limit).replace(/\s+\S*$/u, "")}…`;
}

function requirementAnswer(requirement: Requirement, context: AssistantContext): AssistantAnswer {
  const linked = context.cases.filter((testCase) => testCase.requirementIds.includes(requirement.id));
  const reported = context.report?.requirements.find((item) => item.id === requirement.id);
  const citations: Citation[] = [cite("requirement", requirement.id, requirement.id)];
  for (const span of requirement.sourceSpans.slice(0, 1)) {
    citations.push(cite("document", `p${String(span.page)}`, `PRD · p. ${String(span.page)}`));
  }
  for (const testCase of linked.slice(0, 4)) citations.push(cite("case", testCase.id, testCase.id));

  const planned =
    linked.length === 0
      ? "No test is planned for it yet."
      : `${String(linked.length)} ${linked.length === 1 ? "test covers" : "tests cover"} it: ${linked
          .map((testCase) => testCase.id)
          .join(", ")}.`;
  const measured =
    reported === undefined
      ? ""
      : ` In the last run it is ${reported.status}, with ${String(reported.passed)} passed, ${String(reported.failed)} failed and ${String(reported.unchecked)} unchecked.`;

  return {
    text: `${requirement.id} says: ${shorten(requirement.text)} ${planned}${measured}`,
    citations,
    grounded: true,
    refusal: null,
  };
}

function caseAnswer(testCase: TestCase, context: AssistantContext): AssistantAnswer {
  const reported = context.report?.cases.find((item) => item.id === testCase.id);
  const citations: Citation[] = [
    cite("case", testCase.id, testCase.id),
    ...testCase.requirementIds.map((id) => cite("requirement", id, id)),
  ];
  if (reported === undefined) {
    return {
      text: `${testCase.id} is planned as "${testCase.title}" (${categoryLabel(testCase.category)}, ${testCase.viewport}). It has no result in this session yet, so I cannot say how it behaved.`,
      citations,
      grounded: true,
      refusal: "no_run",
    };
  }
  for (const defectId of reported.defectIds) citations.push(cite("defect", defectId, defectId));
  const outcome =
    reported.status === "passed"
      ? `It passed. Expected ${reported.expected}, and that is what the page showed.`
      : reported.status === "failed"
        ? `It failed. Expected ${reported.expected}, observed ${reported.actual}. ${reported.explanation}`
        : `It is unchecked, not a pass and not a defect. ${reported.explanation}`;
  const grouped =
    reported.defectIds.length === 0 ? "" : ` It is grouped under ${reported.defectIds.join(", ")}.`;
  return {
    text: `${testCase.id}, "${testCase.title}": ${outcome}${grouped} It took ${(reported.durationMs / 1000).toFixed(1)} seconds with ${String(reported.recoveryAttempts)} recovery ${reported.recoveryAttempts === 1 ? "attempt" : "attempts"}.`,
    citations,
    grounded: true,
    refusal: null,
  };
}

function defectAnswer(defectId: string, report: ReportSnapshot): AssistantAnswer | null {
  const defect = report.defects.find((item) => item.id === defectId);
  if (defect === undefined) return null;
  return {
    text: `${defect.id} is ${defect.severity} severity: ${defect.title}. ${defect.mismatch} It affects ${defect.caseIds.join(", ")} and was ${defect.confirmed ? "confirmed by repeating the check from a clean session" : "seen once"}.`,
    citations: [
      cite("defect", defect.id, defect.id),
      ...defect.caseIds.map((id) => cite("case", id, id)),
      ...defect.requirementIds.map((id) => cite("requirement", id, id)),
    ],
    grounded: true,
    refusal: null,
  };
}

const NO_RUN: AssistantAnswer = {
  text: "No run has finished in this session, so there are no results to quote. Approve the plan and the report will fill in.",
  citations: [],
  grounded: true,
  refusal: "no_run",
};

export function answerQuestion(question: string, context: AssistantContext): AssistantAnswer {
  const asked = question.trim();
  if (asked === "") {
    return { text: "Ask about a requirement, a test, a defect or the results.", citations: [], grounded: true, refusal: null };
  }

  // Nothing in this drawer may change the project or start anything.
  if (CHANGE.test(asked) && !/\bwhy|what|which|how|explain\b/iu.test(asked)) {
    return {
      text: "I can read this project, but I cannot change it. Requirements are edited in step 3 and the plan in step 5, where you can see exactly what you are approving.",
      citations: [],
      grounded: true,
      refusal: "edit",
    };
  }
  if (EXECUTE.test(asked) && !/\bwhy|what|which|how|explain\b/iu.test(asked)) {
    return {
      text: "I cannot start or rerun tests from here. Use Rerun tests on the report, which asks you to approve the scope first.",
      citations: [],
      grounded: true,
      refusal: "run",
    };
  }

  const report = context.report;
  const ids = idsIn(asked);
  for (const id of ids) {
    const requirement = context.requirements.find((item) => item.id === id);
    if (requirement !== undefined) return requirementAnswer(requirement, context);
    const testCase = context.cases.find((item) => item.id === id);
    if (testCase !== undefined) return caseAnswer(testCase, context);
    if (report !== null) {
      const defect = defectAnswer(id, report);
      if (defect !== null) return defect;
    }
  }
  if (ids.length > 0) {
    return {
      text: `I have no record of ${ids.join(", ")} in this project, so I cannot tell you anything about ${ids.length === 1 ? "it" : "them"}.`,
      citations: [],
      grounded: true,
      refusal: "unknown",
    };
  }

  const wantsResults = RESULT_WORDS.test(asked);
  if (wantsResults && report === null) return NO_RUN;

  if (report !== null && /\b(defect|bug|what failed|which failed|failures?)\b/iu.test(asked)) {
    if (report.defects.length === 0) {
      return {
        text: "No failure was confirmed twice in this run, so there is no defect to report. Anything that did not repeat is listed as unchecked.",
        citations: [],
        grounded: true,
        refusal: null,
      };
    }
    const lines = report.defects
      .slice(0, 5)
      .map((defect) => `${defect.id} (${defect.severity}): ${defect.title}`)
      .join("; ");
    return {
      text: `${String(report.defects.length)} ${report.defects.length === 1 ? "defect was" : "defects were"} confirmed: ${lines}${report.defects.length > 5 ? ", and more in the Defects tab" : ""}.`,
      citations: report.defects.slice(0, 5).map((defect) => cite("defect", defect.id, defect.id)),
      grounded: true,
      refusal: null,
    };
  }

  if (report !== null && UNCHECKED_WORDS.test(asked)) {
    if (report.unchecked.length === 0) {
      return {
        text: "Every approved test reached a result in this run, so nothing is unchecked.",
        citations: [],
        grounded: true,
        refusal: null,
      };
    }
    const lines = report.unchecked
      .slice(0, 4)
      .map((entry) => `${entry.caseId}: ${entry.reason}`)
      .join(" ");
    return {
      text: `${String(report.unchecked.length)} ${report.unchecked.length === 1 ? "check is" : "checks are"} unchecked, which is neither a pass nor a defect. ${lines}`,
      citations: report.unchecked.slice(0, 4).map((entry) => cite("case", entry.caseId, entry.caseId)),
      grounded: true,
      refusal: null,
    };
  }

  if (
    report !== null &&
    /\b(score|result|summary|summarise|summarize|report|overview|how did|how many|overall|coverage|pass rate)\b/iu.test(
      asked,
    )
  ) {
    return {
      text: `${report.projectName} satisfied ${String(report.scores.satisfied)} of ${String(report.scores.approvedCount)} approved requirements, which is ${formatPercent(report.scores.approvedScope)} of the approved scope and ${formatPercent(report.scores.prdFulfilment)} of the PRD. ${String(report.scores.passedCases)} of ${String(report.scores.scheduledCases)} tests passed, ${String(report.scores.failedCases)} failed and ${String(report.scores.uncheckedCases)} are unchecked, over ${formatDuration(report.durationMs)} of testing. The verified pass rate is ${formatPercent(report.scores.verifiedPassRate, 2)}. I report what was observed and give no release recommendation.`,
      citations: [],
      grounded: true,
      refusal: null,
    };
  }

  const requirement = best(context, asked);
  if (requirement !== null) return requirementAnswer(requirement, context);

  return {
    text: "I can only answer from this project's document, plan and results, and I found nothing in them that matches. Try a requirement, a test ID, or ask what failed.",
    citations: [],
    grounded: true,
    refusal: "out_of_scope",
  };
}

