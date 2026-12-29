/**
 * One run's life, written down.
 *
 * A cloud run outlives the request that asked for it and the process that
 * dispatched it, so its state cannot live in memory. These are the only states
 * a run may be in, and the only moves it may make between them. Every change
 * goes through a store that applies it atomically from an expected state, so
 * two processes racing on the same run cannot both win.
 */
export const RUN_STATES = [
  /** Accepted and persisted, not yet queued for a worker. */
  "created",
  /** Waiting to be dispatched. */
  "queued",
  /** A dispatch call is in flight; its answer may never arrive. */
  "dispatching",
  /** A worker has claimed the run and is executing it. */
  "running",
  /** Someone asked for it to stop; the worker has not yet confirmed. */
  "cancellation_requested",
  /** Stopped before it finished, by request. */
  "cancelled",
  /** Finished, with findings. A website's defects are a completed run. */
  "completed",
  /** The machinery failed: no worker, no browser, a crash. */
  "failed",
  /** The run passed its deadline without reaching a terminal state. */
  "timed_out",
] as const;

export type RunState = (typeof RUN_STATES)[number];

/** States a run can never leave. A late result cannot reopen one. */
export const TERMINAL_STATES: ReadonlySet<RunState> = new Set<RunState>([
  "cancelled",
  "completed",
  "failed",
  "timed_out",
]);

export function isTerminal(state: RunState): boolean {
  return TERMINAL_STATES.has(state);
}

/**
 * Which moves are allowed. Anything not listed here is refused, which is what
 * makes a duplicate dispatch or a late worker harmless: it asks for a move
 * that the run's current state does not offer.
 */
const ALLOWED: Readonly<Record<RunState, readonly RunState[]>> = {
  created: ["queued", "cancelled", "failed"],
  queued: ["dispatching", "cancellation_requested", "cancelled", "failed", "timed_out"],
  // A dispatch whose answer never arrived may be retried, so dispatching goes
  // back to queued as well as forward to running. It also stays where it is
  // while what the platform called this attempt is written down, which is a
  // change to the record rather than to the run's state.
  dispatching: ["dispatching", "running", "queued", "cancellation_requested", "cancelled", "failed", "timed_out"],
  // "running" to itself records what the platform called this execution, when
  // the worker claimed the run before the dispatch answer came back. It is a
  // change to the record, not to the run's state.
  running: ["running", "cancellation_requested", "completed", "failed", "timed_out"],
  // A worker that has already finished may report after a cancellation was
  // asked for: the run still ends, and it ends as cancelled.
  // Itself, so that a dispatch answer arriving after a cancellation request
  // can still record the execution name the platform must be told about.
  cancellation_requested: ["cancellation_requested", "cancelled", "completed", "failed", "timed_out"],
  cancelled: [],
  completed: [],
  failed: [],
  timed_out: [],
};

export function canTransition(from: RunState, to: RunState): boolean {
  return (ALLOWED[from] ?? []).includes(to);
}

/**
 * The states a worker may claim a run from. "running" is among them so that
 * the worker already holding a run can renew its claim after a reconnection;
 * a different worker is still refused, because the claim itself names who
 * holds it and the fencing token retires anyone it replaces.
 */
export const CLAIMABLE_STATES: readonly RunState[] = [
  "queued",
  "dispatching",
  "running",
  "cancellation_requested",
];

/** A sentence for the person, not a code. */
export function describeState(state: RunState): string {
  switch (state) {
    case "created":
      return "Accepted and stored.";
    case "queued":
      return "Waiting for a worker.";
    case "dispatching":
      return "Starting a worker.";
    case "running":
      return "Testing the site.";
    case "cancellation_requested":
      return "Stopping.";
    case "cancelled":
      return "Stopped before it finished.";
    case "completed":
      return "Finished.";
    case "failed":
      return "Could not be completed.";
    case "timed_out":
      return "Ran out of time.";
  }
}
