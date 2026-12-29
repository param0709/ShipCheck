import type { RuntimeState } from "../local/runtime.js";

/**
 * What this page can actually do with the address the person typed, decided
 * before they upload anything. A product manager used to be able to type an
 * address, upload a PRD, review requirements and approve a plan, only to be
 * told at the last step that the run happens somewhere else and the whole
 * thing has to be done again. The answer is knowable at the first screen, so
 * it is given there.
 */
export type ExecutionPlace =
  /** The sample shop, served by this page. Nothing external is touched. */
  | "demo"
  /** The hosted service runs it in its own isolated browser. */
  | "cloud"
  /** The local runner on this computer drives a real browser. */
  | "local"
  /** A plan can be prepared here, but something else has to run it. */
  | "plan_only"
  /** Nothing can run this, and the reason is not the person's to fix here. */
  | "blocked";

export interface CapabilityAssessment {
  readonly place: ExecutionPlace;
  /** One sentence, in the second person, saying what will happen. */
  readonly summary: string;
  /** What the person has to do before a run is possible, if anything. */
  readonly action: string | null;
  /** Why, when the answer is not the obvious one. */
  readonly detail: string | null;
  /** True when a plan made here can be run without moving it anywhere. */
  readonly runsHere: boolean;
}

/** An address only this machine can open. */
export function isLoopback(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "::1" ||
      hostname === "[::1]" ||
      hostname.endsWith(".localhost") ||
      /^127\./u.test(hostname)
    );
  } catch {
    return false;
  }
}

/** An address on a private network, which a cloud worker cannot reach either. */
export function isPrivateAddress(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    if (isLoopback(url)) return true;
    if (/^10\./u.test(hostname)) return true;
    if (/^192\.168\./u.test(hostname)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./u.test(hostname)) return true;
    if (hostname === "169.254.169.254") return true;
    if (hostname.endsWith(".internal") || hostname.endsWith(".local")) return true;
    // A bare host with no dot is a machine name on this network.
    return !hostname.includes(".") && !hostname.startsWith("[");
  } catch {
    return false;
  }
}

/**
 * Query parameters that carry a credential. They are never sent to a browser
 * ShipCheck drives, and the person is told they were removed rather than
 * having a token quietly travel with the run.
 */
const CREDENTIAL_PARAMETER =
  /^(?:token|access_token|id_token|auth|authorization|key|api_key|apikey|secret|password|passwd|pwd|session|sid|code|signature|sig)$/iu;

export interface AddressReview {
  /** The address a run will actually open, with its path and query kept. */
  readonly url: string;
  /** Parameters that were taken out, by name. Their values are never kept. */
  readonly removedParameters: readonly string[];
}

/**
 * Keeps the exact path, fragment and ordinary query parameters a person typed
 * — a run that starts at the site's front page when the requirement is about
 * /careers is testing the wrong page — and removes anything that looks like a
 * credential.
 */
export function reviewAddress(url: string): AddressReview {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { url, removedParameters: [] };
  }
  const removed: string[] = [];
  for (const name of [...parsed.searchParams.keys()]) {
    if (!CREDENTIAL_PARAMETER.test(name)) continue;
    removed.push(name);
    parsed.searchParams.delete(name);
  }
  return { url: parsed.toString(), removedParameters: removed };
}

export interface CapabilityInput {
  readonly runtime: RuntimeState;
  readonly mode: "demo" | "external";
  readonly url: string;
}

/**
 * The one place that decides where a run can happen. Every screen that tells
 * the person what to expect reads this, so the first screen and the last one
 * cannot disagree.
 */
export function assessCapability(input: CapabilityInput): CapabilityAssessment {
  const { runtime, mode, url } = input;

  if (mode === "demo") {
    return {
      place: "demo",
      summary: "The sample shop runs inside this page, so nothing outside it is touched.",
      action: null,
      detail: null,
      runsHere: true,
    };
  }

  const loopback = url.trim() === "" ? false : isLoopback(url);
  const privateAddress = url.trim() === "" ? false : isPrivateAddress(url);

  if (runtime === "checking") {
    return {
      place: "plan_only",
      summary: "Checking what this page can run.",
      action: null,
      detail: null,
      runsHere: false,
    };
  }

  if (runtime === "connected") {
    return {
      place: "local",
      summary: "The runner on this computer will drive a real browser against your site.",
      action: null,
      detail: loopback
        ? "This address is on this computer, which is exactly where the run will happen."
        : null,
      runsHere: true,
    };
  }

  if (runtime === "locked") {
    return {
      place: "plan_only",
      summary: "The local runner is here, but this tab is not allowed to start a run.",
      action: "Open the address the terminal printed, which carries this tab's permission.",
      detail: "The permission is read from this tab's own address and is never stored or guessed.",
      runsHere: false,
    };
  }

  if (runtime === "signin") {
    return {
      place: "plan_only",
      summary: "ShipCheck can run this test in the cloud once you are signed in.",
      action: "Sign in to start a run. You can prepare the whole plan first.",
      detail: privateAddress
        ? "This address is on a private network, so a cloud run could not reach it even once you are signed in."
        : null,
      runsHere: false,
    };
  }

  if (runtime === "cloud") {
    if (privateAddress) {
      return {
        place: "blocked",
        summary: loopback
          ? "This address is on your own computer, so the cloud browser cannot open it."
          : "This address is on a private network, so the cloud browser cannot open it.",
        action: "Use an address that is reachable from the internet, or run this with the local runner.",
        detail:
          "The cloud worker refuses private and loopback addresses outright, so a run would fail rather than test something else.",
        runsHere: false,
      };
    }
    return {
      place: "cloud",
      summary: "ShipCheck runs this in its own isolated browser, so you need nothing installed.",
      action: null,
      detail: "Your site has to be reachable from the internet for the cloud browser to open it.",
      runsHere: true,
    };
  }

  // runtime === "hosted": this page serves the product but runs nothing.
  return {
    place: "plan_only",
    summary:
      "This page can read your document and prepare the whole plan, but it cannot run a browser.",
    action: "Run the plan with the local runner on your own computer, which takes the plan with it.",
    detail: loopback
      ? "This address is on your own computer, so only the local runner could reach it in any case."
      : "Nothing you do here is wasted: the plan you approve is carried over, with no second upload.",
    runsHere: false,
  };
}
