/**
 * Writes one controlled execution request for the worker, against a site you
 * name. It uses the real planner, so the job it produces is the same shape a
 * real approval produces — nothing here is a hand-written stub.
 *
 *   node scripts/make-worker-job.mjs http://127.0.0.1:4326/shop > job.json
 *   node scripts/make-worker-job.mjs http://127.0.0.1:4326/eur "50,00 €" "5,90 €" > eur.json
 *
 * The requirement it plans is deliberately simple and belongs to the
 * repository's own fixture shop. Point it at anything you are authorised to
 * test; it never reaches for a site on its own.
 */
import { planTests } from "@shipcheck/core";

const origin = process.argv[2] ?? "http://127.0.0.1:4326/shop";
const written = process.argv[3] ?? "US$25.00";
// The charge the document states below the threshold, in the same currency as
// the threshold. Give it explicitly for a site that charges something else.
const charge = process.argv[4] ?? (written.startsWith("₹") ? "₹4.95" : written.includes("€") ? "4,95 €" : "US$4.95");

const requirement = {
  id: "R01",
  text: `Free delivery on orders of ${written} or more`,
  expected: `An order whose goods reach ${written} is delivered free, and delivery costs the stated charge below that.`,
  sourceSpans: [{ page: 1, sourceId: "job", text: `Free delivery on orders of ${written} or more.` }],
  feature: "Delivery",
  category: "business_rules",
  precondition: "",
  constraints: [`Delivery otherwise costs ${charge}.`],
  assumptions: [],
  support: "supported",
  supportReason: "",
  mandatory: false,
  selected: true,
};

const plan = planTests({
  requirements: [requirement],
  categories: ["business_rules"],
  viewports: ["desktop"],
});
const cases = plan.cases.slice(0, 2);
if (cases.length === 0) {
  console.error("The planner produced no cases for that requirement.");
  process.exit(1);
}

process.stdout.write(
  `${JSON.stringify(
    {
      version: 1,
      jobId: `job-${Date.now()}`,
      origin,
      envelope: {
        projectId: "fixture-project",
        revision: 1,
        approvedOrigin: origin,
        caseIds: cases.map((entry) => entry.id),
        viewports: ["desktop"],
        allowedActions: [
          "observe",
          "search_catalogue",
          "add_to_cart",
          "apply_coupon",
          "fill_field",
          "measure_layout",
          "set_quantity",
          "check_delivery",
          "capture_evidence",
        ],
        maxInitialCases: 20,
        maxAdaptiveCases: 5,
        maxTotalCases: 25,
        caseTimeLimitMs: 60_000,
        runTimeLimitMs: 900_000,
      },
      cases,
      requirements: [requirement],
      // No model is asked anything unless a person has said it may be.
      allowModelPlanning: false,
    },
    null,
    2,
  )}\n`,
);
