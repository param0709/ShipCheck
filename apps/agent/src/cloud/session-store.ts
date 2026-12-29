/**
 * Server-side session revocation.
 *
 * A session cookie is a signed, stateless token, which is why signing out used
 * to be nothing but a cleared cookie: the token itself stayed valid until it
 * expired, so anybody who had captured it could keep using it after the person
 * believed they had signed out. This store is the missing half. A sign-out
 * records the session's own id, and every subsequent request checks that record
 * before trusting the signature.
 *
 * What it deliberately does NOT do:
 *
 * - It does not store sessions. Only revoked ones are written, so the common
 *   path costs one read and the store stays small — it holds at most one small
 *   document per sign-out, not one per sign-in.
 * - It does not hold any credential. The id it keeps is the random `sid` from
 *   the cookie payload, which names a session without authenticating it: the
 *   signature does that. Reading this store grants nothing.
 * - It introduces no new infrastructure. In cloud mode it is the Firestore
 *   database the deployment already has; locally it is memory.
 *
 * Cleanup is Firestore's own TTL, on a real timestamp field. A revocation only
 * has to outlive the session it revokes: once `expiresAt` has passed,
 * `verifySession` refuses the cookie on its own and the record is redundant.
 * Firestore's TTL deletion can lag by about a day and an expired document still
 * answers reads until it goes, which is harmless here — a record that outlives
 * its session keeps saying "revoked", which is the safe answer.
 */

import type { FirestoreLike } from "./firestore-store.js";

/** One revoked session. No credential, and nothing about the person beyond their opaque id. */
export interface Revocation {
  /** The `sid` from the session cookie's payload. */
  readonly sid: string;
  /** Kept so an operator can see whose session was revoked, and for a future revoke-all. */
  readonly userId: string;
  /** When the session would have expired anyway. The record may be deleted after this. */
  readonly expiresAt: number;
}

export interface SessionRevocations {
  /** Records a sign-out. Calling it twice for the same session is not an error. */
  revoke(revocation: Revocation): Promise<void>;
  /** Whether this session has been signed out. Checked on every authenticated request. */
  isRevoked(sid: string): Promise<boolean>;
  describe(): string;
}

/**
 * For local development and tests. Revocation lasts as long as the process,
 * which is the honest limit: it is not shared between instances and does not
 * survive a restart. Cloud mode uses Firestore for exactly that reason.
 */
export class InMemorySessionRevocations implements SessionRevocations {
  readonly #revoked = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  revoke(revocation: Revocation): Promise<void> {
    this.#prune();
    this.#revoked.set(revocation.sid, revocation.expiresAt);
    return Promise.resolve();
  }

  isRevoked(sid: string): Promise<boolean> {
    const expiresAt = this.#revoked.get(sid);
    if (expiresAt === undefined) return Promise.resolve(false);
    // A record past the session's own expiry is redundant, because the cookie
    // is refused on its own by then. Dropping it keeps the map bounded.
    if (expiresAt <= this.#now()) {
      this.#revoked.delete(sid);
      return Promise.resolve(false);
    }
    return Promise.resolve(true);
  }

  /** Bounded, so a long-lived process does not accumulate dead records. */
  #prune(): void {
    const now = this.#now();
    for (const [sid, expiresAt] of this.#revoked) {
      if (expiresAt <= now) this.#revoked.delete(sid);
    }
  }

  /** Test and diagnostic use only. */
  get size(): number {
    return this.#revoked.size;
  }

  describe(): string {
    return "memory (not shared between instances, lost on restart)";
  }
}

/**
 * The durable one. A revocation written by any instance is seen by every other
 * instance, and survives a restart, because the record is in Firestore rather
 * than in a process.
 */
export class FirestoreSessionRevocations implements SessionRevocations {
  readonly #db: FirestoreLike;
  readonly #root: string;

  constructor(db: FirestoreLike, root = "sessions") {
    this.#db = db;
    this.#root = root;
  }

  async revoke(revocation: Revocation): Promise<void> {
    await this.#db
      .collection(this.#root)
      .doc(revocation.sid)
      .set({
        userId: revocation.userId,
        revokedAt: new Date(),
        // A Date, NOT an ISO string. Firestore's TTL acts only on a timestamp
        // field: "Using any other data type or not setting the TTL field value
        // will disable the TTL for the individual document." A string here
        // would leave these records in the database for ever.
        expiresAt: new Date(revocation.expiresAt),
      });
  }

  async isRevoked(sid: string): Promise<boolean> {
    const snapshot = await this.#db.collection(this.#root).doc(sid).get();
    return snapshot.exists;
  }

  describe(): string {
    return `firestore collection ${this.#root} (shared between instances, TTL on expiresAt)`;
  }
}
