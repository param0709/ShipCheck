import type { Logger } from "../logging.js";
import type { ServiceEnv, WorkerEnv } from "../container-config.js";
import { CloudRunJobDispatcher, type DispatchOutcome, type JobDispatcher } from "./dispatcher.js";
import { CloudStorageEvidenceStore, openBucket } from "./storage-store.js";
import { FirestoreRunStore, openFirestore } from "./firestore-store.js";
import { InMemoryEvidenceStore, type EvidenceStore } from "./evidence-store.js";
import { InMemoryRunStore, type RunStore } from "./run-store.js";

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
  const project = env.SHIPCHECK_GCP_PROJECT;
  const bucket = env.SHIPCHECK_STORAGE_BUCKET;
  if (project === undefined) {
    const runs = new InMemoryRunStore();
    const evidence = new InMemoryEvidenceStore();
    const dispatcher = new UnconfiguredDispatcher();
    log.warn("no Google Cloud project is configured, so runs are kept in memory and none can be dispatched");
    return {
      mode: "local",
      runs,
      evidence,
      dispatcher,
      describe: () => ({ runStore: "memory", evidenceStore: "memory", dispatcher: dispatcher.describe() }),
    };
  }

  const firestore = await openFirestore(project, env.SHIPCHECK_FIRESTORE_DATABASE);
  const runs = new FirestoreRunStore(firestore);
  const evidence =
    bucket === undefined
      ? new InMemoryEvidenceStore()
      : new CloudStorageEvidenceStore(await openBucket(bucket), bucket, env.SHIPCHECK_EVIDENCE_RETENTION_DAYS);
  const dispatcher = new CloudRunJobDispatcher({
    project,
    location: env.SHIPCHECK_GCP_LOCATION,
    job: env.SHIPCHECK_WORKER_JOB,
    log,
  });
  if (bucket === undefined) {
    log.warn("no storage bucket is configured, so large snapshots and evidence cannot be stored");
  }
  return {
    mode: "cloud",
    runs,
    evidence,
    dispatcher,
    describe: () => ({
      runStore: `firestore ${env.SHIPCHECK_FIRESTORE_DATABASE} in project ${project}`,
      evidenceStore: bucket === undefined ? "memory (no bucket configured)" : `gs://${bucket}`,
      dispatcher: dispatcher.describe(),
      retentionDays: env.SHIPCHECK_EVIDENCE_RETENTION_DAYS,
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
  const project = env.SHIPCHECK_GCP_PROJECT;
  if (project === undefined) return null;
  const firestore = await openFirestore(project, env.SHIPCHECK_FIRESTORE_DATABASE);
  const bucket = env.SHIPCHECK_STORAGE_BUCKET;
  void log;
  return {
    runs: new FirestoreRunStore(firestore),
    evidence:
      bucket === undefined
        ? new InMemoryEvidenceStore()
        : new CloudStorageEvidenceStore(await openBucket(bucket), bucket, env.SHIPCHECK_EVIDENCE_RETENTION_DAYS),
  };
}
