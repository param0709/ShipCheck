import { describe, expect, it } from "vitest";
import { dataStatement, EVIDENCE_RETENTION_DAYS } from "../apps/web/src/site/data-handling.js";

/**
 * The copy said a PRD is never uploaded, nothing is stored in a database and
 * nothing is sent to an external AI provider. For a run in this tab that was
 * true; for a cloud run it was not, and an AI assistant had been added. These
 * tests hold the statement to what actually happens.
 */
describe("what the product says about a person's data", () => {
  it("admits that a cloud run stores the plan, the evidence and the report", () => {
    const statement = dataStatement("cloud");
    expect(statement.summary).toContain("stored by ShipCheck in the cloud");
    expect(statement.leavesBrowser.join(" ")).toContain("report");
    expect(statement.retention).toContain(String(EVIDENCE_RETENTION_DAYS));
    expect(statement.whoCanRead).toContain("signed-in session");
    // And it does not claim a shareable link exists, because there is none.
    expect(statement.whoCanRead).toContain("no shareable link");
  });

  it("says a local or demo run keeps everything where it is", () => {
    for (const place of ["demo", "local", "plan_only"] as const) {
      const statement = dataStatement(place);
      expect(statement.whoCanRead, place).toContain("Nothing is written to a database");
      expect(statement.retention, place).toContain("nothing survives it");
    }
  });

  it("never claims nothing is sent to a model provider, because the assistant does", () => {
    for (const place of ["demo", "local", "cloud"] as const) {
      const statement = dataStatement(place);
      const whole = [statement.summary, ...statement.leavesBrowser, statement.whoCanRead].join(" ");
      expect(whole.toLowerCase(), place).not.toContain("never sent to an external ai provider");
    }
    // The local and demo statements name the assistant explicitly, because it
    // is the one thing that does leave the browser there.
    expect(dataStatement("demo").leavesBrowser.join(" ")).toContain("model provider");
    expect(dataStatement("local").leavesBrowser.join(" ")).toContain("after you agree to it");
  });

  it("tells a visitor who has not started a run what a run would store", () => {
    expect(dataStatement("blocked")).toEqual(dataStatement("plan_only"));
    expect(dataStatement("plan_only").summary).toContain("in the cloud");
    expect(dataStatement("plan_only").summary).not.toContain("your own computer");
  });
});
