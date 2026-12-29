import {
  digestOf,
  objectPath,
  EvidenceTooLarge,
  EVIDENCE_LIMIT_BYTES,
  type EvidenceStore,
  type StoredObject,
} from "./evidence-store.js";

/**
 * The production object store: one private Cloud Storage bucket, through the
 * official SDK and Application Default Credentials.
 *
 * Nothing here is public and nothing is served from the bucket. A page asks
 * the API for an object, the API checks who owns the run, and only then reads
 * the object and streams it back. No signed URL is minted, so no credential
 * ever travels in a link that could be forwarded or logged.
 *
 * Expiry is the bucket's own lifecycle rule, set once by the runbook, plus the
 * retention metadata written on every object so that what should have gone is
 * visible even before the rule runs.
 */
export interface BucketLike {
  file(path: string): FileLike;
  getFiles(options: { prefix: string }): Promise<readonly [readonly FileLike[]]>;
}

export interface FileLike {
  readonly name: string;
  save(data: Buffer, options: unknown): Promise<unknown>;
  download(): Promise<readonly [Buffer]>;
  getMetadata(): Promise<readonly [{ contentType?: string }]>;
  delete(options?: { ignoreNotFound?: boolean }): Promise<unknown>;
}

export async function openBucket(bucket: string): Promise<BucketLike> {
  const { Storage } = await import("@google-cloud/storage");
  return new Storage().bucket(bucket) as unknown as BucketLike;
}

export class CloudStorageEvidenceStore implements EvidenceStore {
  readonly #bucket: BucketLike;
  readonly #name: string;
  readonly #retentionDays: number;

  constructor(bucket: BucketLike, name: string, retentionDays = 30) {
    this.#bucket = bucket;
    this.#name = name;
    this.#retentionDays = retentionDays;
  }

  async put(input: {
    runId: string;
    kind: "request" | "snapshot" | "evidence" | "report";
    name: string;
    body: Buffer;
    contentType: string;
  }): Promise<StoredObject> {
    if (input.body.byteLength > EVIDENCE_LIMIT_BYTES) throw new EvidenceTooLarge(input.body.byteLength);
    const path = objectPath(input.runId, input.kind, input.name);
    const expiresAt = new Date(Date.now() + this.#retentionDays * 24 * 60 * 60 * 1000).toISOString();
    await this.#bucket.file(path).save(input.body, {
      contentType: input.contentType,
      resumable: false,
      // Uniform bucket-level access is assumed, so no per-object ACL is set:
      // the bucket is private and stays private.
      metadata: {
        cacheControl: "private, no-store",
        metadata: { runId: input.runId, kind: input.kind, expiresAt },
      },
    });
    return {
      ref: this.refFor(input.runId, input.kind, input.name),
      bytes: input.body.byteLength,
      contentType: input.contentType,
      sha256: digestOf(input.body),
    };
  }

  refFor(runId: string, kind: "request" | "snapshot" | "evidence" | "report", name: string): string {
    return `gs://${this.#name}/${objectPath(runId, kind, name)}`;
  }

  async get(ref: string): Promise<{ body: Buffer; contentType: string } | null> {
    const prefix = `gs://${this.#name}/`;
    if (!ref.startsWith(prefix)) return null;
    const path = ref.slice(prefix.length);
    try {
      const file = this.#bucket.file(path);
      const [body] = await file.download();
      const [metadata] = await file.getMetadata();
      return { body, contentType: metadata.contentType ?? "application/octet-stream" };
    } catch {
      // Gone, expired or never written: the caller reports it as unavailable.
      return null;
    }
  }

  async deleteRun(runId: string): Promise<number> {
    const [files] = await this.#bucket.getFiles({ prefix: `runs/${runId}/` });
    let removed = 0;
    for (const file of files) {
      await file.delete({ ignoreNotFound: true });
      removed += 1;
    }
    return removed;
  }
}
