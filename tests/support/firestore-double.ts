import {
  DOCUMENT_LIMIT_BYTES,
  MAX_TRANSACTION_WRITES,
  utf8Bytes,
} from "../../apps/agent/src/cloud/limits.js";
import type {
  CollectionLike,
  DocumentLike,
  FirestoreLike,
  QueryLike,
  TransactionLike,
} from "../../apps/agent/src/cloud/firestore-store.js";

/**
 * A stand-in for Firestore that enforces the rules the real service enforces,
 * so that code written against it fails here rather than in production:
 *
 *  - every read in a transaction must happen before every write;
 *  - a transaction whose reads were changed by someone else aborts and runs
 *    again, which is what makes admission atomic across instances;
 *  - a document is capped at 1 MiB of UTF-8, and a transaction at 500 writes;
 *  - a query that no declared index covers is refused, as Firestore refuses
 *    one with FAILED_PRECONDITION.
 *
 * This is not the real database, and nothing here is proof of it: it cannot
 * establish Firestore's durability, its index builds or its IAM. What it does
 * establish is that this service's transactions are correctly shaped and stay
 * inside the documented limits — which is what can honestly be settled away
 * from a cloud project.
 */

export interface DeclaredIndex {
  readonly collectionGroup: string;
  readonly fields: readonly { readonly fieldPath: string; readonly order: string }[];
}

interface Predicate {
  readonly field: string;
  readonly operator: string;
  readonly value: unknown;
}

export class ContentionError extends Error {}

export class FirestoreDouble implements FirestoreLike {
  /** path -> document data. */
  readonly documents = new Map<string, Record<string, unknown>>();
  readonly #versions = new Map<string, number>();
  readonly #indexes: readonly DeclaredIndex[];
  /** Transactions that were aborted and run again. */
  retries = 0;
  /** The largest number of writes any one transaction made. */
  peakWrites = 0;
  /** Runs just before a transaction's writes are applied, for racing tests. */
  onCommit: (() => void | Promise<void>) | null = null;

  constructor(indexes: readonly DeclaredIndex[] = []) {
    this.#indexes = indexes;
  }

  collection(path: string): CollectionLike {
    return new Collection(this, path);
  }

  doc(path: string): DocumentLike {
    return new Doc(this, path);
  }

  version(path: string): number {
    return this.#versions.get(path) ?? 0;
  }

  write(path: string, value: unknown): void {
    const encoded = JSON.stringify(value);
    if (utf8Bytes(encoded) > DOCUMENT_LIMIT_BYTES) {
      throw new Error(`document ${path} is ${String(utf8Bytes(encoded))} bytes, over the limit`);
    }
    this.documents.set(path, value as Record<string, unknown>);
    this.#versions.set(path, this.version(path) + 1);
  }

  /** Checks a query against the declared indexes, as the real service does. */
  check(collectionGroup: string, predicates: readonly Predicate[], orders: readonly string[]): void {
    const equalities = predicates
      .filter((entry) => entry.operator === "==")
      .map((entry) => entry.field);
    const ranges = predicates.filter((entry) => entry.operator !== "==").map((entry) => entry.field);
    const needed = [...equalities, ...ranges, ...orders].filter(
      (field, at, all) => all.indexOf(field) === at,
    );
    if (needed.length < 2) return;
    const covered = this.#indexes.some(
      (index) =>
        index.collectionGroup === collectionGroup &&
        needed.every((field) => index.fields.some((entry) => entry.fieldPath === field)),
    );
    if (!covered) {
      throw new Error(
        `FAILED_PRECONDITION: the query on ${collectionGroup} over [${needed.join(", ")}] needs a composite index`,
      );
    }
  }

  async runTransaction<T>(body: (transaction: TransactionLike) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const reads = new Map<string, number>();
      const writes: { path: string; value: unknown }[] = [];
      let written = false;
      const transaction: TransactionLike = {
        get: async (target) => {
          if (written) {
            throw new Error("a transaction must make every read before its first write");
          }
          if (target instanceof Doc) {
            reads.set(target.path, this.version(target.path));
            const data = this.documents.get(target.path);
            return { exists: data !== undefined, data: () => data };
          }
          const found = await (target as QueryLike).get();
          return { docs: found.docs };
        },
        set: (target, value) => {
          written = true;
          writes.push({ path: (target as Doc).path, value });
          if (writes.length > MAX_TRANSACTION_WRITES) {
            throw new Error(`a transaction may not make ${String(writes.length)} writes`);
          }
          return undefined;
        },
      };

      const answer = await body(transaction);
      if (this.onCommit !== null) await this.onCommit();
      const stale = [...reads].some(([path, version]) => this.version(path) !== version);
      if (stale) {
        this.retries += 1;
        continue;
      }
      this.peakWrites = Math.max(this.peakWrites, writes.length);
      for (const write of writes) this.write(write.path, write.value);
      return answer;
    }
    throw new ContentionError("too much contention");
  }
}

class Doc implements DocumentLike {
  constructor(
    readonly db: FirestoreDouble,
    readonly path: string,
  ) {}

  async get(): Promise<{ exists: boolean; data(): unknown }> {
    const data = this.db.documents.get(this.path);
    return { exists: data !== undefined, data: () => data };
  }

  async set(value: unknown): Promise<unknown> {
    this.db.write(this.path, value);
    return undefined;
  }

  collection(path: string): CollectionLike {
    return new Collection(this.db, `${this.path}/${path}`);
  }
}

class Collection implements CollectionLike {
  constructor(
    readonly db: FirestoreDouble,
    readonly path: string,
  ) {}

  doc(id: string): DocumentLike {
    return new Doc(this.db, `${this.path}/${id}`);
  }

  where(field: string, operator: string, value: unknown): QueryLike {
    return new Query(this.db, this.path, [{ field, operator, value }], [], undefined);
  }

  orderBy(field: string, direction: "asc" | "desc" = "asc"): QueryLike {
    return new Query(this.db, this.path, [], [{ field, direction }], undefined);
  }

  limit(count: number): QueryLike {
    return new Query(this.db, this.path, [], [], count);
  }
}

class Query implements QueryLike {
  constructor(
    readonly db: FirestoreDouble,
    readonly path: string,
    readonly predicates: readonly Predicate[],
    readonly orders: readonly { field: string; direction: "asc" | "desc" }[],
    readonly max: number | undefined,
  ) {}

  where(field: string, operator: string, value: unknown): QueryLike {
    return new Query(
      this.db,
      this.path,
      [...this.predicates, { field, operator, value }],
      this.orders,
      this.max,
    );
  }

  orderBy(field: string, direction: "asc" | "desc" = "asc"): QueryLike {
    return new Query(
      this.db,
      this.path,
      this.predicates,
      [...this.orders, { field, direction }],
      this.max,
    );
  }

  limit(count: number): QueryLike {
    return new Query(this.db, this.path, this.predicates, this.orders, count);
  }

  async get(): Promise<{ docs: readonly { data(): unknown; id: string }[] }> {
    const group = this.path.split("/").at(-1) ?? this.path;
    this.db.check(
      group,
      this.predicates,
      this.orders.map((entry) => entry.field),
    );
    const depth = this.path.split("/").length;
    let rows = [...this.db.documents]
      .filter(([path]) => path.startsWith(`${this.path}/`) && path.split("/").length === depth + 1)
      .map(([path, data]) => ({ id: path.split("/").at(-1) ?? "", data }));

    for (const predicate of this.predicates) {
      rows = rows.filter((row) => compare(row.data[predicate.field], predicate));
    }
    for (const order of [...this.orders].reverse()) {
      rows.sort((left, right) => {
        const a = order.direction === "asc" ? left : right;
        const b = order.direction === "asc" ? right : left;
        const one = a.data[order.field];
        const two = b.data[order.field];
        // Numbers sort as numbers, as they do in Firestore: a sequence of 10
        // comes after 2, not between 1 and 2.
        if (typeof one === "number" && typeof two === "number") return one - two;
        return String(one ?? "").localeCompare(String(two ?? ""));
      });
    }
    if (this.max !== undefined) rows = rows.slice(0, this.max);
    return { docs: rows.map((row) => ({ id: row.id, data: () => row.data })) };
  }
}

function compare(held: unknown, predicate: Predicate): boolean {
  const { operator, value } = predicate;
  if (operator === "==") return held === value || (held === undefined && value === null);
  const left = typeof held === "number" ? held : String(held ?? "");
  const right = typeof value === "number" ? value : String(value ?? "");
  if (operator === ">") return left > right;
  if (operator === ">=") return left >= right;
  if (operator === "<") return left < right;
  if (operator === "<=") return left <= right;
  throw new Error(`unsupported operator ${operator}`);
}
