/**
 * Whether a run may send what a site's pages show to an AI model provider.
 *
 * This is decided by the server, never by the browser. The browser can ask; it
 * cannot grant. Three things must all be true on the service that accepts the
 * run, and the worker that executes it checks the first two again:
 *
 *  1. the deployment's feature flag allows it (`off`, `allowlist` for a
 *     controlled staging trial, or `on`);
 *  2. the person's consent names the exact wording version this deployment
 *     currently shows, so an old approval is not carried over a change of
 *     wording or of provider terms;
 *  3. with `allowlist`, the person is one of the named testers.
 *
 * Anything else refuses the run with the reason. A run is never quietly
 * downgraded: a person who asked for AI-planned testing and did not get it
 * would otherwise read a report that was not made the way they were told.
 */

/** Bump this whenever the wording the person agrees to changes. */
export const PAGE_CONTEXT_CONSENT_VERSION = "2026-12-31.1";

export type PageContextMode = "off" | "allowlist" | "on";

export interface PageContextPolicy {
  readonly mode: PageContextMode;
  /** Identifiers (as the service knows a person) allowed while mode is `allowlist`. */
  readonly testers: readonly string[];
}

export const PAGE_CONTEXT_OFF: PageContextPolicy = { mode: "off", testers: [] };

export function parseTesters(value: string): readonly string[] {
  return value
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== "");
}

/** The words a person is shown, kept beside the version they are tied to. */
export const PAGE_CONTEXT_DISCLOSURE =
  "AI-planned testing sends text from the pages of the site being tested, and your requirements, to Google Gemini " +
  "and Groq, which ShipCheck uses on free plans. Free plans can allow the provider to keep, review and learn from " +
  "what is sent. Email addresses, telephone numbers, card and bank numbers and passwords are removed first, but " +
  "other text on the page is not. Nothing is sent unless you agree.";

/** Why a request for page-content sharing is refused, or null where it may go ahead. */
export function checkPageContext(
  request: { readonly allowPageContext?: boolean | undefined; readonly pageContextConsent?: string | undefined },
  policy: PageContextPolicy,
  tester: string | null,
): string | null {
  if (request.allowPageContext !== true) return null;
  if (policy.mode === "off") {
    return "Sharing page content with an AI model is not switched on for this deployment, so this run was not started.";
  }
  if (request.pageContextConsent !== PAGE_CONTEXT_CONSENT_VERSION) {
    return "The agreement to share page content is missing or out of date. Read the current wording and agree again.";
  }
  if (policy.mode === "allowlist" && (tester === null || !policy.testers.includes(tester.toLowerCase()))) {
    return "AI-planned testing is limited to named testers on this deployment, and you are not one of them.";
  }
  return null;
}
