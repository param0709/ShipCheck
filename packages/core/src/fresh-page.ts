import type { AttemptResult, CaseRunner } from "./coordinator.js";
import type { AttemptSignals } from "./case-runner.js";
import type { TestCase, Viewport } from "./contracts.js";

/** The part of a browser adapter this decorator needs. */
export interface PageOpener {
  open(origin: string, viewport: Viewport): Promise<void>;
  reset(): Promise<void>;
  forget?(origin: string): Promise<void>;
}

/**
 * The decorator both production runners use: every attempt starts from a
 * freshly loaded page at the case's own viewport, so one case can never
 * inherit another's cart.
 *
 * It is a decorator, not a second runner, so it adds nothing to what the
 * coordinator said and takes nothing away. Every signal — cancellation, the
 * recoveries still to come, anything added later — is handed on as it arrived,
 * and so is the case's own deadline, which a recovery shares with its first
 * pass rather than being given a fresh one. A run cancelled before the page is
 * loaded is not loaded at all.
 */
export function freshPageRunner(options: {
  readonly inner: CaseRunner;
  readonly adapter: PageOpener;
  readonly origin: string;
}): CaseRunner {
  const { inner, adapter, origin } = options;
  return {
    async attempt(
      testCase: TestCase,
      attempt: number,
      deadline: number,
      signals?: AttemptSignals,
    ): Promise<AttemptResult> {
      if (signals?.cancelled?.() === true) {
        return { kind: "interaction_failed", reason: "The run was cancelled." };
      }
      // A basket, a dismissed banner or a half-filled form from an earlier case
      // lives in the site's storage, and a fresh page must not inherit it.
      signals?.onAction?.("Opening the website");
      await adapter.forget?.(origin);
      await adapter.open(origin, testCase.viewport);
      return inner.attempt(testCase, attempt, deadline, signals ?? {});
    },
    async reset(): Promise<void> {
      await adapter.forget?.(origin);
      await adapter.reset();
    },
    ...(inner.propose === undefined ? {} : { propose: inner.propose.bind(inner) }),
  };
}
