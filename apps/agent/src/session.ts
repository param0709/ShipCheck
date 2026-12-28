import { randomBytes, timingSafeEqual } from "node:crypto";

/**
 * One capability per launch. It lives in memory, never on disk, and every local
 * request must present it. The deployed web bundle never sees one.
 */
export class LaunchCapability {
  readonly #token: Buffer;

  constructor() {
    this.#token = randomBytes(32);
  }

  get value(): string {
    return this.#token.toString("base64url");
  }

  matches(candidate: string | undefined): boolean {
    if (candidate === undefined) return false;
    let presented: Buffer;
    try {
      presented = Buffer.from(candidate, "base64url");
    } catch {
      return false;
    }
    if (presented.length !== this.#token.length) return false;
    return timingSafeEqual(presented, this.#token);
  }
}

/** Only this machine may talk to the local server, and only from its own origin. */
export function isLoopbackOrigin(origin: string | undefined, port: number): boolean {
  if (origin === undefined) return true; // same-origin fetches may omit it
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:") return false;
  if (parsed.port !== String(port)) return false;
  return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
}

/**
 * Compares a presented bearer token with the configured one in constant time,
 * so a wrong token tells an attacker nothing by how long the answer took. The
 * token itself is never logged, and never appears in a URL.
 */
export function matchesToken(expected: string | undefined, presented: string | undefined): boolean {
  // A server with no token configured matches nothing: the closed state.
  if (expected === undefined || presented === undefined) return false;
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(presented, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
