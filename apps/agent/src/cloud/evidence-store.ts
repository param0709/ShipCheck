import { createHash } from "node:crypto";

/**
 * Where a run's large or sensitive output lives.
 *
 * Two kinds of thing go here: the execution request a worker must read, and
 * what a run produces — snapshots that are too large for a database document,
 * and masked screenshots where the evidence policy allowed one to be kept.
 *
 * Paths are always derived from the run, never chosen by a client, so a caller
 * cannot name an object belonging to someone else. Reads happen through the
 * API, which checks ownership first: no object is ever public and no
 * credential is ever put in a URL.
 */
export interface StoredObject {
  /** An opaque reference, meaningful only to the store that made it. */
  readonly ref: string;
  readonly bytes: number;
  readonly contentType: string;
  readonly sha256: string;
}

export interface EvidenceStore {
  /** Writes an object for a run. `kind` and `name` are server-chosen. */
  put(input: {
    readonly runId: string;
    readonly kind: "request" | "snapshot" | "evidence" | "report";
    readonly name: string;
    readonly body: Buffer;
    readonly contentType: string;
  }): Promise<StoredObject>;
  /**
   * The reference an object of this run would have. Each store spells its own
   * references, so the API asks the store rather than assembling one itself.
   */
  refFor(runId: string, kind: "request" | "snapshot" | "evidence" | "report", name: string): string;
  /** Reads an object back. The caller must already have checked ownership. */
  get(ref: string): Promise<{ readonly body: Buffer; readonly contentType: string } | null>;
  /** Removes everything a run wrote. Used by retention and by cleanup. */
  deleteRun(runId: string): Promise<number>;
}

/** Objects larger than this are refused rather than silently truncated. */
export const EVIDENCE_LIMIT_BYTES = 8 * 1024 * 1024;

export class EvidenceTooLarge extends Error {
  constructor(bytes: number) {
    super(`This object is ${bytes} bytes, above the ${EVIDENCE_LIMIT_BYTES} byte limit for stored evidence.`);
    this.name = "EvidenceTooLarge";
  }
}

/** A run's own prefix. Nothing a client sends takes part in the path. */
export function objectPath(runId: string, kind: string, name: string): string {
  const safe = name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
  return `runs/${runId}/${kind}/${safe}`;
}

export function digestOf(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

/** The store tests and a single-process local deployment use. */
export class InMemoryEvidenceStore implements EvidenceStore {
  readonly #objects = new Map<string, { body: Buffer; contentType: string }>();

  async put(input: {
    runId: string;
    kind: "request" | "snapshot" | "evidence" | "report";
    name: string;
    body: Buffer;
    contentType: string;
  }): Promise<StoredObject> {
    if (input.body.byteLength > EVIDENCE_LIMIT_BYTES) throw new EvidenceTooLarge(input.body.byteLength);
    const ref = this.refFor(input.runId, input.kind, input.name);
    this.#objects.set(ref, { body: input.body, contentType: input.contentType });
    return {
      ref,
      bytes: input.body.byteLength,
      contentType: input.contentType,
      sha256: digestOf(input.body),
    };
  }

  refFor(runId: string, kind: "request" | "snapshot" | "evidence" | "report", name: string): string {
    return `memory:${objectPath(runId, kind, name)}`;
  }

  async get(ref: string): Promise<{ body: Buffer; contentType: string } | null> {
    return this.#objects.get(ref) ?? null;
  }

  async deleteRun(runId: string): Promise<number> {
    let removed = 0;
    for (const key of [...this.#objects.keys()]) {
      if (key.startsWith(`memory:runs/${runId}/`)) {
        this.#objects.delete(key);
        removed += 1;
      }
    }
    return removed;
  }
}
