import type { ExecutionPlace } from "../workspace/capability.js";

/**
 * What actually happens to a person's document, screenshots and report, said
 * once and read everywhere, so the home page, the upload screen and the
 * consent prompt cannot contradict each other.
 *
 * The earlier copy said a PRD is never uploaded, nothing is stored in a
 * database and nothing is sent to an external AI provider. For a run in this
 * tab that was true. For a cloud run it was not: the plan, the progress, the
 * screenshots and the report are written to Google Cloud and kept until the
 * retention period removes them. And an AI assistant was added, which sends
 * records to a model provider when the person agrees to it.
 */
export interface DataStatement {
  /** One line, to put beside an upload button. */
  readonly summary: string;
  /** What leaves this browser, in the second person. */
  readonly leavesBrowser: readonly string[];
  /** Who can read it. */
  readonly whoCanRead: string;
  /** How long it is kept, and what removes it. */
  readonly retention: string;
  /** How the person gets rid of it. */
  readonly deletion: string;
}

/** The retention the deployment is configured for, in days. */
export const EVIDENCE_RETENTION_DAYS = 30;

export function dataStatement(place: ExecutionPlace): DataStatement {
  if (place === "cloud") {
    return {
      summary:
        "Your document is read in this browser. The requirements you approve, the screenshots and the report are stored by ShipCheck in the cloud so the run can outlive this tab.",
      leavesBrowser: [
        "the requirements and tests you approved, as text",
        "the address you asked ShipCheck to test",
        "progress and the report, including any screenshot the evidence rules allow",
      ],
      whoCanRead:
        "Only you, through your signed-in session. Runs are checked against the person who started them, and a run's identifier on its own grants nothing. Storage is private, with no public access and no shareable link.",
      retention: `Evidence and reports are removed automatically after ${String(EVIDENCE_RETENTION_DAYS)} days. Progress events are removed with the run.`,
      deletion:
        "Stopping a run stops the worker. Removal of what is already stored happens on the schedule above; ask the person who runs this deployment if you need it sooner.",
    };
  }

  if (place === "plan_only" || place === "blocked") {
    return {
      summary:
        "Your document is read in this browser and is not uploaded. If you start a run, the requirements you approve, the screenshots and the report are stored by ShipCheck in the cloud.",
      leavesBrowser: [
        "nothing until a run starts, unless you ask the assistant a question, which sends the report's own records to a model provider and only after you agree to it",
      ],
      whoCanRead: "You. Nothing is written to a database or to persistent browser storage until a run starts.",
      retention: `Until a run starts, the session ends when you reload or close the page, and nothing survives it. A cloud run's evidence and report are removed after ${String(EVIDENCE_RETENTION_DAYS)} days.`,
      deletion: "Close the tab before starting a run and nothing is kept.",
    };
  }

  if (place === "local") {
    return {
      summary:
        "Your document is read in this browser and is not uploaded. A test run from this app keeps everything on this machine.",
      leavesBrowser: [
        "nothing, unless you ask the assistant a question, which sends the report's own records to a model provider and only after you agree to it",
      ],
      whoCanRead: "You. Nothing is written to a database or to persistent browser storage.",
      retention: "The session ends when you reload or close the page, and nothing survives it.",
      deletion: "Close the tab. The report is yours to keep only if you export it.",
    };
  }

  return {
    summary:
      "The sample shop runs inside this page. Nothing is uploaded and nothing outside this tab is touched.",
    leavesBrowser: [
      "nothing, unless you ask the assistant a question, which sends the report's own records to a model provider and only after you agree to it",
    ],
    whoCanRead: "You. Nothing is written to a database or to persistent browser storage.",
    retention: "The session ends when you reload or close the page, and nothing survives it.",
    deletion: "Close the tab.",
  };
}
