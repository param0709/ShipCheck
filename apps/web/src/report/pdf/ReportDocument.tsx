import {
  Document,
  Image,
  Page,
  StyleSheet,
  Svg,
  Circle,
  Path,
  Text,
  View,
} from "@react-pdf/renderer";
import {
  categoryLabel,
  CODE_NEXT_STEPS,
  CODE_SUMMARIES,
  formatDuration,
  formatPercent,
  STAGE_LABELS,
  type ReportSnapshot,
} from "@shipcheck/core";

const BLUE = "#0055FF";
const INK = "#0B0F19";
const MUTED = "#667085";
const HAIRLINE = "#EAECF0";

const styles = StyleSheet.create({
  page: {
    fontFamily: "DejaVu",
    fontSize: 9,
    color: INK,
    paddingTop: 48,
    paddingBottom: 56,
    paddingHorizontal: 48,
    // A line height on the page itself stops the renderer from placing a
    // fixed, absolutely positioned footer, so spacing lives on the text.
  },
  runningHead: {
    position: "absolute",
    top: 24,
    left: 48,
    right: 48,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: MUTED,
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 48,
    right: 48,
    flexDirection: "row",
    justifyContent: "space-between",
    borderTopWidth: 1,
    borderTopColor: HAIRLINE,
    paddingTop: 6,
    fontSize: 8,
    color: MUTED,
  },
  h1: { fontSize: 38, fontFamily: "DejaVu", fontWeight: 700, lineHeight: 1.2 },
  h2: { fontSize: 15, fontWeight: 700, marginBottom: 6 },
  h3: { fontSize: 11, fontWeight: 700, marginBottom: 4 },
  muted: { color: MUTED },
  body: { lineHeight: 1.45 },
  row: { flexDirection: "row" },
  th: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: HAIRLINE,
    paddingBottom: 4,
    marginBottom: 4,
    fontSize: 8,
    color: MUTED,
  },
  tr: {
    flexDirection: "row",
    borderBottomWidth: 1,
    borderBottomColor: HAIRLINE,
    paddingVertical: 4,
  },
  section: { marginTop: 18 },
  chip: {
    borderWidth: 1,
    borderColor: HAIRLINE,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    fontSize: 8,
  },
  // Bounded so a tall capture cannot push a defect's own steps off the page.
  evidence: {
    marginTop: 6,
    borderWidth: 1,
    borderColor: HAIRLINE,
    borderRadius: 4,
    height: 170,
    objectFit: "cover",
    objectPositionY: 0,
  },
});

function Head({ report }: { readonly report: ReportSnapshot }): JSX.Element {
  return (
    <View fixed style={styles.runningHead}>
      <Text>ShipCheck</Text>
      <Text>
        {report.projectName} / Run {String(report.runNumber).padStart(2, "0")}
      </Text>
    </View>
  );
}

function Footer({ report }: { readonly report: ReportSnapshot }): JSX.Element {
  return (
    <View fixed style={styles.footer}>
      <Text>{report.projectName} · validation report</Text>
      <Text
        fixed
        render={({ pageNumber, totalPages }) => `${String(pageNumber)} of ${String(totalPages)}`}
      />
    </View>
  );
}

function Ring({ value }: { readonly value: number | null }): JSX.Element {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const filled = value === null ? 0 : Math.max(0, Math.min(1, value)) * circumference;
  return (
    <Svg width={90} height={90} viewBox="0 0 90 90">
      <Circle cx="45" cy="45" r={radius} stroke={HAIRLINE} strokeWidth={10} fill="none" />
      {filled === 0 ? null : (
        <Circle
          cx="45"
          cy="45"
          r={radius}
          stroke={BLUE}
          strokeWidth={10}
          fill="none"
          // A full ring has no gap to draw, and a dash of length zero is not a
          // dash: the renderer rejects it. So a complete ring is a plain one.
          {...(circumference - filled < 0.5
            ? {}
            : { strokeDasharray: `${String(filled)} ${String(circumference - filled)}` })}
          transform="rotate(-90 45 45)"
        />
      )}
    </Svg>
  );
}

function Mark(): JSX.Element {
  return (
    <Svg width={18} height={18} viewBox="0 0 32 32">
      <Path
        d="M24 6H14.5C11.46 6 9 8.24 9 11c0 2.76 2.46 5 5.5 5h3c3.04 0 5.5 2.24 5.5 5s-2.46 5-5.5 5H8"
        stroke={BLUE}
        strokeWidth={4}
        fill="none"
      />
      <Path d="M11 17.5 15 22l7-8" stroke={BLUE} strokeWidth={3.2} fill="none" />
    </Svg>
  );
}

/** A stacked bar with its own percentages, so the chart needs no colour key. */
function OutcomeBar({ report }: { readonly report: ReportSnapshot }): JSX.Element {
  const total = Math.max(1, report.scores.scheduledCases);
  const parts: readonly { readonly value: number; readonly colour: string }[] = [
    { value: report.scores.passedCases, colour: "#12B76A" },
    { value: report.scores.failedCases, colour: "#F04438" },
    { value: report.scores.uncheckedCases, colour: "#F79009" },
  ];
  return (
    <View>
      <View style={{ flexDirection: "row", height: 18, borderRadius: 3, overflow: "hidden" }}>
        {parts.map((part) =>
          part.value === 0 ? null : (
            <View
              key={part.colour}
              style={{
                flexGrow: part.value / total,
                backgroundColor: part.colour,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: "#FFFFFF", fontSize: 8 }}>
                {Math.round((part.value / total) * 100)}%
              </Text>
            </View>
          ),
        )}
      </View>
      <Text style={{ marginTop: 4 }}>
        {report.scores.passedCases} passed · {report.scores.failedCases} failed ·{" "}
        {report.scores.uncheckedCases} unchecked · {report.scores.scheduledCases} scheduled
      </Text>
    </View>
  );
}

function Cell({
  width,
  children,
  bold,
}: {
  readonly width: string;
  readonly children: string;
  readonly bold?: boolean;
}): JSX.Element {
  return (
    <Text style={{ width, paddingRight: 6, ...(bold === true ? { fontWeight: 700 } : {}) }}>
      {children}
    </Text>
  );
}

/** A count that was never collected is said to be missing, never shown as zero. */
function countText(label: string, value: number | undefined): string {
  return value === undefined ? `${label}: not collected` : `${String(value)} ${label}`;
}

export function ReportDocument({ report }: { readonly report: ReportSnapshot }): JSX.Element {
  const date = new Date(report.finishedAt).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  return (
    <Document
      title={`${report.projectName} validation report`}
      author="ShipCheck"
      subject="Product validation report"
    >
      {/* Cover */}
      <Page size="A4" style={styles.page}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Mark />
          <Text style={{ fontSize: 14, fontWeight: 700 }}>ShipCheck</Text>
        </View>
        <View style={{ borderBottomWidth: 1, borderBottomColor: HAIRLINE, marginTop: 10 }} />
        <Text style={{ marginTop: 28, color: BLUE, fontSize: 11, fontWeight: 700 }}>
          {report.projectName.toUpperCase()} / RUN {String(report.runNumber).padStart(2, "0")}
        </Text>
        <Text style={[styles.h1, { marginTop: 14 }]}>Product{"\n"}Validation{"\n"}Report.</Text>
        <View style={{ borderBottomWidth: 1, borderBottomColor: HAIRLINE, marginTop: 28 }} />
        <Text style={{ marginTop: 14, fontSize: 12 }}>{date}</Text>
        <Text style={{ marginTop: 4, fontSize: 11, color: MUTED }}>
          {report.mode === "demo" ? "Demo mode" : "External mode"} · E-commerce
        </Text>
        <Text style={{ marginTop: 4, fontSize: 10, color: MUTED }}>{report.origin}</Text>
        {report.state === "cancelled" ? (
          <Text style={{ marginTop: 6, fontSize: 10 }}>
            This run was cancelled before every approved test was processed.
          </Text>
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: 20, marginTop: 36 }}>
          <View style={{ alignItems: "center" }}>
            <Ring value={report.scores.approvedScope} />
            <Text style={{ marginTop: -54, fontSize: 16, fontWeight: 700 }}>
              {formatPercent(report.scores.approvedScope)}
            </Text>
            <Text style={{ marginTop: 34 }}> </Text>
          </View>
          <View>
            <Text style={{ fontSize: 16, fontWeight: 700 }}>Approved scope fulfilment</Text>
            <Text style={{ marginTop: 8, color: MUTED }}>
              {report.scores.satisfied} of {report.scores.approvedCount} approved requirements
              satisfied · PRD {formatPercent(report.scores.prdFulfilment)}
            </Text>
            <Text style={{ marginTop: 2, color: MUTED }}>
              {report.scores.excludedCount} excluded from the scope · {formatDuration(report.durationMs)}{" "}
              of testing
            </Text>
          </View>
        </View>
        <Text style={{ position: "absolute", bottom: 24, left: 48, fontSize: 8, color: MUTED }}>
          ShipCheck reports what it observed. It gives no release recommendation.
        </Text>
      </Page>

      {/* Summary, charts and defects */}
      <Page size="A4" style={styles.page}>
        <Head report={report} />
        <Footer report={report} />
        <Text style={styles.h2}>Executive summary</Text>
        <Text style={styles.body}>{report.summary}</Text>

        <View style={styles.section}>
          <Text style={styles.h2}>Test outcomes</Text>
          <OutcomeBar report={report} />
          <Text style={{ marginTop: 4, color: MUTED }}>
            Verified pass rate {formatPercent(report.scores.verifiedPassRate, 2)} · verification
            coverage {formatPercent(report.scores.verificationCoverage)} ·{" "}
            {formatPercent(report.scores.shareOfScheduledPassed)} of all scheduled tests passed
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Requirement fulfilment</Text>
          <Text>
            {report.scores.satisfied} satisfied · {report.scores.failed} failed ·{" "}
            {report.scores.uncheckedRequirements} unchecked · {report.scores.excludedCount} excluded.
            Approved scope {formatPercent(report.scores.approvedScope)}, document{" "}
            {formatPercent(report.scores.prdFulfilment)} ({report.scores.satisfiedOriginals} of{" "}
            {report.scores.documentTotal} requirements in the document).
          </Text>
          {report.scores.documentUnaddressed > 0 ? (
            <Text>
              {report.scores.documentUnaddressed} of the document&apos;s requirements are not in this
              plan at all, so this run cannot satisfy the document in full.
            </Text>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Requirement coverage</Text>
          <Text>
            Interpreted {formatPercent(report.coverage.interpretationCoverage)} ({report.coverage.interpreted}{" "}
            of {report.coverage.documentTotal}) · executed{" "}
            {formatPercent(report.coverage.executionCoverage)} ({report.coverage.executed} of{" "}
            {report.coverage.documentTotal}) · conclusively verified{" "}
            {formatPercent(report.coverage.conclusiveCoverage)} ({report.coverage.conclusive} of{" "}
            {report.coverage.documentTotal}).
          </Text>
          <Text style={{ marginTop: 2, color: MUTED }}>
            {report.coverage.partiallyVerified} partially verified · {report.coverage.inconclusive}{" "}
            inconclusive · {report.coverage.notExecuted} not executed · {report.coverage.unsupported}{" "}
            unsupported. Every ratio is over all {report.coverage.documentTotal} requirements the
            document holds; unsupported requirements are counted, never dropped. A requirement is
            conclusive only when every one of its cases reached a verdict.
            {report.coverage.manuallyAdded > 0
              ? ` ${String(report.coverage.manuallyAdded)} manually added requirement(s) are counted separately.`
              : ""}
          </Text>
        </View>

        {report.modelUsage === null ? null : (
          <View style={styles.section}>
            <Text style={styles.h2}>Model usage</Text>
            <Text>
              {report.modelUsage.externalCalls} external model call(s) of a budgeted{" "}
              {report.modelUsage.maxExternalCalls}; {report.modelUsage.totalTokens} of{" "}
              {report.modelUsage.maxExternalTokens} tokens ({report.modelUsage.measuredTokens} measured,{" "}
              {report.modelUsage.estimatedTokens} estimated); {report.modelUsage.localInferences} local
              MiniLM inference(s), which cost nothing and send nothing.
            </Text>
            <Text style={{ marginTop: 2, color: MUTED }}>
              {report.modelUsage.exhausted
                ? "The run reached its model budget and continued deterministically."
                : "The run stayed within its model budget."}
            </Text>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.h2}>Defect severity</Text>
          <Text>
            {report.severity.high} high · {report.severity.medium} medium · {report.severity.low} low.
            Severity describes reach only and never changes whether a requirement counts as satisfied.
          </Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.h2}>Tests by category</Text>
          {report.categories.map((item) => (
            <Text key={item.category}>
              {categoryLabel(item.category)}: {item.total} scheduled, {item.passed} passed,{" "}
              {item.failed} failed, {item.unchecked} unchecked
            </Text>
          ))}
        </View>

        {report.comparison === null ? null : (
          <View style={styles.section}>
            <Text style={styles.h2}>Compared with run {report.comparison.previousRunNumber}</Text>
            <Text>
              {report.comparison.comparedCaseIds.length} comparable tests:{" "}
              {report.comparison.improved.length} now pass, {report.comparison.regressed.length}{" "}
              regressed, {report.comparison.unchanged.length} unchanged.{" "}
              {report.comparison.staleCaseIds.length} result(s) carried over from the earlier run are
              marked stale and were not retested.
            </Text>
            {report.comparison.scopeChanges.map((change) => (
              <Text key={change} style={styles.muted}>
                · {change}
              </Text>
            ))}
          </View>
        )}
      </Page>

      {/* Requirements crosswalk */}
      <Page size="A4" style={styles.page}>
        <Head report={report} />
        <Footer report={report} />
        <Text style={styles.h2}>Requirements and where they were checked</Text>
        <View style={styles.th} fixed>
          <Cell width="8%">ID</Cell>
          <Cell width="36%">Requirement</Cell>
          <Cell width="16%">Source</Cell>
          <Cell width="18%">Tests</Cell>
          <Cell width="12%">Status</Cell>
          <Cell width="10%">Defects</Cell>
        </View>
        {report.requirements.map((requirement) => (
          <View key={requirement.id} style={styles.tr} wrap={false}>
            <Cell width="8%">{requirement.id}</Cell>
            <Cell width="36%">{requirement.text}</Cell>
            <Cell width="16%">{requirement.source}</Cell>
            <Cell width="18%">
              {`${String(requirement.linkedCases)} linked · ${String(requirement.passed)}/${String(requirement.failed)}/${String(requirement.unchecked)}`}
            </Cell>
            <Cell width="12%">{requirement.status}</Cell>
            <Cell width="10%">{requirement.defectIds.join(", ") || "—"}</Cell>
          </View>
        ))}
        <View style={styles.section}>
          <Text style={styles.h3}>Assumptions carried from the document</Text>
          {report.requirements.flatMap((requirement) =>
            requirement.assumptions.map((assumption) => (
              <Text key={`${requirement.id}-${assumption}`} style={styles.muted}>
                {requirement.id}: {assumption}
              </Text>
            )),
          )}
        </View>
      </Page>

      {/* Test results */}
      <Page size="A4" style={styles.page}>
        <Head report={report} />
        <Footer report={report} />
        <Text style={styles.h2}>Test results</Text>
        <View style={styles.th} fixed>
          <Cell width="9%">ID</Cell>
          <Cell width="33%">Test</Cell>
          <Cell width="22%">Expected</Cell>
          <Cell width="22%">Observed</Cell>
          <Cell width="14%">Status</Cell>
        </View>
        {report.cases.map((item) => (
          <View key={item.id} style={styles.tr} wrap={false}>
            <Cell width="9%">{item.id}</Cell>
            <Cell width="33%">{item.title}</Cell>
            <Cell width="22%">{item.expected}</Cell>
            <Cell width="22%">{item.actual === "" ? "—" : item.actual}</Cell>
            <Cell width="14%">{item.stale ? `${item.status} (stale)` : item.status}</Cell>
          </View>
        ))}
      </Page>

      {/* Defects with steps and evidence */}
      <Page size="A4" style={styles.page}>
        <Head report={report} />
        <Footer report={report} />
        <Text style={styles.h2}>Confirmed defects</Text>
        {report.defects.length === 0 ? (
          <Text style={styles.muted}>
            No failure was confirmed twice in this run, so no defect is reported.
          </Text>
        ) : null}
        {report.defects.map((defect) => (
          <View key={defect.id} style={{ marginBottom: 16 }} wrap={false}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={styles.chip}>{defect.id}</Text>
              <Text style={styles.chip}>{defect.severity}</Text>
              <Text style={{ fontWeight: 700 }}>{defect.title}</Text>
            </View>
            <Text style={{ marginTop: 4 }}>{defect.mismatch}</Text>
            <Text style={styles.muted}>
              Affects {defect.caseIds.join(", ")} · {defect.requirementIds.join(", ")} ·{" "}
              {defect.viewports.join(", ")} · {defect.severityJustification}
            </Text>
            <Text style={{ marginTop: 4, fontWeight: 700 }}>Steps to reproduce</Text>
            {defect.reproductionSteps.map((step, index) => (
              <Text key={step}>
                {index + 1}. {step}
              </Text>
            ))}
            {defect.evidenceRefs[0] === undefined ? (
              <Text style={[styles.muted, { marginTop: 4 }]}>
                {defect.evidenceUnavailableReason ?? "No screenshot was captured for this check."}
              </Text>
            ) : (
              <Image style={styles.evidence} src={defect.evidenceRefs[0]} />
            )}
          </View>
        ))}
      </Page>

      {/* Unchecked */}
      <Page size="A4" style={styles.page}>
        <Head report={report} />
        <Footer report={report} />
        <Text style={styles.h2}>What could not be checked</Text>
        {report.unchecked.length === 0 ? (
          <Text style={styles.muted}>Every approved test reached a result in this run.</Text>
        ) : null}
        {report.unchecked.map((entry) => (
          // Left to wrap: an entry with a long explanation and a picture is
          // taller than a page can hold, and a block that may not break would
          // be clipped rather than continued.
          <View key={entry.caseId} style={{ marginBottom: 10 }}>
            <Text style={{ fontWeight: 700 }}>
              {entry.caseId} · {entry.title}
            </Text>
            <Text>{entry.reason}</Text>
            {entry.diagnostics === null ? null : (
              <Text style={styles.muted}>
                {entry.diagnostics.code} · stopped{" "}
                {STAGE_LABELS[entry.diagnostics.stage]}
                {entry.diagnostics.intendedAction === undefined
                  ? ""
                  : `, while trying to ${entry.diagnostics.intendedAction.replace(/_/g, " ")}`}
                {" · "}
                {CODE_SUMMARIES[entry.diagnostics.code]}
              </Text>
            )}
            {entry.diagnostics?.page === undefined ? null : (
              <Text style={styles.muted}>
                Page {entry.diagnostics.page.url ?? "(not recorded)"} ·{" "}
                {countText("interactive elements", entry.diagnostics.page.interactiveElements)} ·{" "}
                {countText("products", entry.diagnostics.page.products)} ·{" "}
                {countText("input fields", entry.diagnostics.page.inputFields)} ·{" "}
                {countText("buttons", entry.diagnostics.page.buttons)}
              </Text>
            )}
            <Text style={styles.muted}>
              {entry.attemptSummary}
              {" · "}
              {entry.diagnostics?.evidenceRef === undefined
                ? (entry.evidenceUnavailableReason ??
                  entry.diagnostics?.evidenceUnavailableReason ??
                  "no screenshot was captured before it stopped")
                : `a masked screenshot was captured${
                    entry.diagnostics.evidenceAttempt === undefined
                      ? ""
                      : ` during attempt ${String(entry.diagnostics.evidenceAttempt + 1)}`
                  } and is shown below`}
              {entry.dependencies.length === 0
                ? ""
                : ` · depends on ${entry.dependencies.join(", ")}, which already failed`}
            </Text>
            {entry.diagnostics === null ? null : (
              <Text style={styles.muted}>What to do next: {CODE_NEXT_STEPS[entry.diagnostics.code]}</Text>
            )}
            {entry.diagnostics?.evidenceRef === undefined ? null : (
              <Image style={styles.evidence} src={entry.diagnostics.evidenceRef} />
            )}
          </View>
        ))}
        <View style={styles.section}>
          <Text style={styles.h3}>How to read this report</Text>
          <Text style={styles.muted}>
            Unchecked is neither a pass nor a defect: it is coverage ShipCheck could not complete. A
            requirement counts as satisfied only when every approved check for it passed. This report
            describes what was observed on {report.origin} and contains no release recommendation.
          </Text>
        </View>
      </Page>
    </Document>
  );
}
