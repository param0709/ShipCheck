import type { Logger } from "../logging.js";
import type { ServiceEnv, WorkerEnv } from "../container-config.js";
import { CloudRunJobDispatcher, type DispatchOutcome, type JobDispatcher } from "./dispatcher.js";
import { CloudStorageEvidenceStore, openBucket } from "./storage-store.js";
import { FirestoreRunStore, openFirestore } from "./firestore-store.js";
import { InMemoryEvidenceStore, type EvidenceStore } from "./evidence-store.js";
import { InMemoryRunStore, type RunStore } from "./run-store.js";
import {
  FirestoreSessionRevocations,
  InMemorySessionRevocations,
  type SessionRevocations,
} from "./session-store.js";
import {
  FirestoreSharedPlanningBudget,
  InMemorySharedPlanningBudget,
  type SharedPlanningBudget,
} from "./shared-planning-budget.js";

/**
 * Which implementations this process will use.
 *
 * A deployment that names a project, a database and a bucket gets the Google
 * Cloud ones. A deployment that names none stays entirely local — the desktop
 * build and the tests — and then it has no dispatcher at all, because a
 * backend that cannot dispatch must say so rather than quietly running a
 * browser of its own.
 */
export interface CloudServices {
  readonly mode: "cloud" | "local";
  readonly runs: RunStore;
  readonly evidence: EvidenceStore;
  readonly dispatcher: JobDispatcher;
  /**
   * Where a sign-out is recorded. In cloud mode it is Firestore, so a
   * revocation written by one instance is honoured by every instance and
   * survives a restart.
   */
  readonly sessions: SessionRevocations;
  /**
   * Authoritative, shared enforcement of the external-planning allowance for the
   * HTTP planning routes. In cloud mode it is Firestore-backed, so one owner's
   * allowance is honoured across every instance; in local mode it is a single
   * in-process gate, authoritative for the one instance that exists.
   */
  readonly sharedPlanning: SharedPlanningBudget;
  readonly describe: () => Record<string, unknown>;
}

/** A dispatcher for a deployment with nowhere to dispatch to. It never executes. */
export class UnconfiguredDispatcher implements JobDispatcher {
  async dispatch(): Promise<DispatchOutcome> {
    return {
      operationName: null,
      executionName: null,
      ambiguous: false,
      error:
        "This deployment has no worker job configured, so no cloud run can be started. " +
        "Set the project, the region and the job name.",
    };
  }

  async cancel(): Promise<boolean> {
    return false;
  }

  describe(): string {
    return "none configured";
  }
}

/**
 * A cloud deployment that is half configured. Named rather than guessed at,
 * and never quietly replaced with something that works only in this process.
 */
export class MisconfiguredCloud extends Error {
  constructor(missing: string) {
    super(
      `This deployment has a Google Cloud project configured but no ${missing}. ` +
        "A cloud run is carried out in another container, which cannot read anything " +
        "held in this process's memory, so ShipCheck will not start half configured.",
    );
    this.name = "MisconfiguredCloud";
  }
}

function blankToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

export async function buildCloudServices(
  env: Pick<
    ServiceEnv,
    | "SHIPCHECK_GCP_PROJECT"
    | "SHIPCHECK_GCP_LOCATION"
    | "SHIPCHECK_FIRESTORE_DATABASE"
    | "SHIPCHECK_STORAGE_BUCKET"
    | "SHIPCHECK_EVIDENCE_RETENTION_DAYS"
    | "SHIPCHECK_WORKER_JOB"
  >,
  log: Logger,
): Promise<CloudServices> {
  // A blank value counts as absent, and a blank bucket beside a real project
  // counts as missing rather than as an empty bucket name: an environment file
  // makes an empty string easy to write, and the difference between "unset"
  // and "set to nothing" must not decide where a person's report is stored.
  const project = blankToUndefined(env.SHIPCHECK_GCP_PROJECT);
  const bucket = blankToUndefined(env.SHIPCHECK_STORAGE_BUCKET);
  if (project === undefined) {
    const runs = new InMemoryRunStore();
    const evidence = new InMemoryEvidenceStore();
    const dispatcher = new UnconfiguredDispatcher();
    const sessions = new InMemorySessionRevocations();
    const sharedPlanning = new InMemorySharedPlanningBudget();
    log.warn("no Google Cloud project is configured, so runs are kept in memory and none can be dispatched");
    return {
      mode: "local",
      runs,
      evidence,
      dispatcher,
      sessions,
      sharedPlanning,
      describe: () => ({
        runStore: "memory",
        evidenceStore: "memory",
        dispatcher: dispatcher.describe(),
        sessionRevocations: sessions.describe(),
        planningEnforcement: sharedPlanning.describe(),
      }),
    };
  }

  // A cloud project with no bucket is not a working deployment: a worker in
  // another container cannot read a request or publish evidence to this
  // process's memory. Refusing to start says so once, loudly, instead of
  // serving a deployment that fails per run.
  if (bucket === undefined) throw new MisconfiguredCloud("SHIPCHECK_STORAGE_BUCKET");

  const firestore = await openFirestore(project, env.SHIPCHECK_FIRESTORE_DATABASE);
  const runs = new FirestoreRunStore(firestore);
  const sessions = new FirestoreSessionRevocations(firestore);
  const sharedPlanning = new FirestoreSharedPlanningBudget(firestore);
  const evidence = new CloudStorageEvidenceStore(
    await openBucket(bucket),
    bucket,
    env.SHIPCHECK_EVIDENCE_RETENTION_DAYS,
  );
  const dispatcher = new CloudRunJobDispatcher({
    project,
    location: env.SHIPCHECK_GCP_LOCATION,
    job: env.SHIPCHECK_WORKER_JOB,
    log,
  });
  return {
    mode: "cloud",
    runs,
    evidence,
    dispatcher,
    sessions,
    sharedPlanning,
    describe: () => ({
      sessionRevocations: sessions.describe(),
      runStore: `firestore ${env.SHIPCHECK_FIRESTORE_DATABASE} in project ${project}`,
      evidenceStore: `gs://${bucket}`,
      dispatcher: dispatcher.describe(),
      retentionDays: env.SHIPCHECK_EVIDENCE_RETENTION_DAYS,
      planningEnforcement: sharedPlanning.describe(),
    }),
  };
}

/** The same choice, for the worker. It never dispatches, so it needs no dispatcher. */
export async function buildWorkerServices(
  env: Pick<
    WorkerEnv,
    | "SHIPCHECK_GCP_PROJECT"
    | "SHIPCHECK_FIRESTORE_DATABASE"
    | "SHIPCHECK_STORAGE_BUCKET"
    | "SHIPCHECK_EVIDENCE_RETENTION_DAYS"
  >,
  log: Logger,
): Promise<{ readonly runs: RunStore; readonly evidence: EvidenceStore } | null> {
  const project = blankToUndefined(env.SHIPCHECK_GCP_PROJECT);
  if (project === undefined) return null;
  const bucket = blankToUndefined(env.SHIPCHECK_STORAGE_BUCKET);
  if (bucket === undefined) throw new MisconfiguredCloud("SHIPCHECK_STORAGE_BUCKET");
  const firestore = await openFirestore(project, env.SHIPCHECK_FIRESTORE_DATABASE);
  void log;
  return {
    runs: new FirestoreRunStore(firestore),
    evidence: new CloudStorageEvidenceStore(
      await openBucket(bucket),
      bucket,
      env.SHIPCHECK_EVIDENCE_RETENTION_DAYS,
    ),
  };
}
