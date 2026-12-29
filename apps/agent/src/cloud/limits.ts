/**
 * The limits the database itself imposes, honoured in our own code rather than
 * discovered as a failed write in production.
 *
 * Firestore allows a document of 1 MiB and 500 writes in one transaction, and
 * it counts bytes, not characters. A report with an accented product name or a
 * rupee sign is longer in bytes than in characters, so every measurement here
 * is in UTF-8 bytes.
 */

/** A document's own ceiling, with room for the field names around the value. */
export const DOCUMENT_LIMIT_BYTES = 900_000;

/** How much of a run document one event may take. */
export const EVENT_LIMIT_BYTES = 16_000;

/** Writes in one transaction. Firestore's own limit is 500. */
export const MAX_TRANSACTION_WRITES = 400;

/**
 * Events written in one append. One write is spent on the run document, and
 * the rest on events, so the batch stays inside a single transaction.
 */
export const MAX_EVENTS_PER_APPEND = MAX_TRANSACTION_WRITES - 1;

export function utf8Bytes(value: string): number {
  return Buffer.byteLength(value, "utf8");
}

/** Cuts a string to a byte budget without splitting a character in half. */
export function clampUtf8(value: string, limitBytes: number): string {
  if (utf8Bytes(value) <= limitBytes) return value;
  // The ellipsis itself is three bytes, so the cut leaves room for it: the
  // result is within the budget, not two bytes over it.
  const buffer = Buffer.from(value, "utf8").subarray(0, Math.max(0, limitBytes - 3));
  // `toString` drops a trailing partial character rather than mangling it.
  const text = new TextDecoder("utf-8", { fatal: false }).decode(buffer).replace(/\uFFFD+$/u, "");
  return `${text}…`;
}

/**
 * An event, bounded. Its text is what can grow — a page title, an explanation
 * — so that is what is cut, and the cut is visible rather than silent.
 */
export function boundEvent<T extends Record<string, unknown>>(event: T): T {
  const encoded = JSON.stringify(event);
  if (utf8Bytes(encoded) <= EVENT_LIMIT_BYTES) return event;
  const detail = typeof event["detail"] === "string" ? event["detail"] : "";
  const other = utf8Bytes(JSON.stringify({ ...event, detail: "" }));
  const room = Math.max(120, EVENT_LIMIT_BYTES - other);
  return { ...event, detail: clampUtf8(detail, room) };
}
