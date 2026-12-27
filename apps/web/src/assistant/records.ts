import { formatPercent, type AssistantContext } from "@shipcheck/core";

/**
 * The records the assistant is allowed to see: this project's requirements,
 * its plan and its results, as plain text. Nothing else about the person or
 * their machine is included, and the document's own pages are never sent —
 * only the requirements that were extracted from it and shown on screen.
 */
export function recordsFor(context: AssistantContext): string {
  const lines: string[] = [
    `PROJECT: ${context.projectName === "" ? "Untitled" : context.projectName}`,
    "",
    "REQUIREMENTS",
  ];

  if (context.requirements.length === 0) lines.push("  none extracted yet");
  for (const requirement of context.requirements) {
    lines.push(`  ${requirement.id} [${requirement.category}] ${requirement.text}`);
  }

  lines.push("", "TEST PLAN");
  if (context.cases.length === 0) lines.push("  no plan yet");
  for (const testCase of context.cases) {
    lines.push(
      `  ${testCase.id} [${testCase.selected ? "selected" : "not selected"}] ${testCase.title}`,
      `    covers ${testCase.requirementIds.join(", ")} · expects: ${testCase.expectedOutcome}`,
    );
  }

  const report = context.report;
  lines.push("", "RESULTS");
  if (report === null || report === undefined) {
    lines.push("  no run has finished in this session, so there are no results");
    return lines.join("\n");
  }

  lines.push(
    `  summary: ${report.summary}`,
    `  verified pass rate: ${formatPercent(report.scores.verifiedPassRate, 2)}`,
    `  verification coverage: ${formatPercent(report.scores.verificationCoverage)}`,
    `  ${String(report.scores.passedCases)} passed, ${String(report.scores.failedCases)} failed, ${String(report.scores.uncheckedCases)} unchecked, of ${String(report.scores.scheduledCases)} scheduled`,
  );

  for (const row of report.cases) {
    lines.push(`  ${row.id} ${row.status.toUpperCase()} — ${row.title}`);
    lines.push(`    expected: ${row.expected}`);
    lines.push(`    observed: ${row.actual}`);
    for (const step of row.steps) lines.push(`    step: ${step}`);
  }

  for (const defect of report.defects) {
    lines.push(
      `  DEFECT ${defect.id} [${defect.severity}] ${defect.title}`,
      `    expected: ${defect.expected}`,
      `    observed: ${defect.observed}`,
      `    affects ${defect.requirementIds.join(", ")} via ${defect.caseIds.join(", ")}`,
    );
    for (const step of defect.reproductionSteps) lines.push(`    reproduce: ${step}`);
  }

  for (const entry of report.unchecked) {
    lines.push(`  UNCHECKED ${entry.caseId} (${entry.title}): ${entry.reason}`);
  }

  return lines.join("\n");
}
