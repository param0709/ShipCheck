/**
 * Which execution a submission belongs to.
 *
 * The hosted service treats two identical submissions as one, so that a double
 * click, a retried fetch or a second tab cannot start the same work twice. That
 * is only right while the person means the same execution. A person who tests
 * the same site against the same document tomorrow means a new one, and must
 * get fresh results.
 *
 * So the page mints an execution id of its own and sends it with the run. It is
 * held in session storage against the approval it belongs to, which is what
 * makes a refresh, a retry and a second tab land on the same execution; asking
 * for a rerun mints a new one.
 *
 * Nothing identifying is written. One fixed key, and the approval it belongs to
 * is reduced to a short digest, so no project name, address or document title
 * is in storage. It is removed the moment the run it belongs to has ended,
 * because this workspace keeps nothing about a project once it is over.
 */

const KEY = "shipcheck.attempt";

/** The shape the service will accept: url-safe, bounded, no personal data. */
export const ATTEMPT_PATTERN = /^[A-Za-z0-9_-]{8,64}$/u;

function mint(): string {
  const bytes = new Uint8Array(12);
  const crypto = globalThis.crypto as Crypto | undefined;
  if (crypto?.getRandomValues !== undefined) crypto.getRandomValues(bytes);
  else for (let index = 0; index < bytes.length; index += 1) bytes[index] = index;
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function store(): Storage | null {
  try {
    return globalThis.sessionStorage;
  } catch {
    // A browser with storage denied still works; it simply mints a fresh id
    // each time, which is the safe direction — a new execution, never a
    // silently reused old one.
    return null;
  }
}

/**
 * The approval an execution belongs to: one plan, at one revision, reduced to
 * a short digest so that nothing about the project is written down.
 */
export function approvalKey(envelope: { projectId: string; revision: number }): string {
  let hash = 0x811c9dc5;
  for (const character of `${envelope.projectId}:${String(envelope.revision)}`) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The execution id for this approval, minted once and reused until a rerun is
 * asked for. `fresh` is what a deliberate rerun passes.
 */
export function executionAttempt(key: string, options: { fresh?: boolean } = {}): string {
  const held = store();
  if (held !== null && options.fresh !== true) {
    try {
      const raw = held.getItem(KEY);
      const existing = raw === null ? null : (JSON.parse(raw) as { key?: string; id?: string });
      if (existing?.key === key && typeof existing.id === "string" && ATTEMPT_PATTERN.test(existing.id)) {
        return existing.id;
      }
    } catch {
      // Unreadable: treat it as absent and mint a new one.
    }
  }
  const minted = mint();
  try {
    held?.setItem(KEY, JSON.stringify({ key, id: minted }));
  } catch {
    // Storage full or denied: the id still travels with this submission.
  }
  return minted;
}

/**
 * Forgets the held execution, so the next run is a new one. Called when an
 * approval is given, when a run ends and when the workspace is reset, which is
 * what keeps browser storage empty once a project is over.
 */
export function clearExecutionAttempt(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    // Nothing to do: a new id is minted anyway.
  }
}
