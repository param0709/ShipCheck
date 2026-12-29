import { createHmac, createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Who is asking, in a deployment with a browser in front of it.
 *
 * The container's bearer token stays what it was: the credential of a named
 * machine caller, for internal routes and for cloud verification. It is never
 * what a person's browser carries. A person signs in once, and the server
 * gives their browser a signed session cookie: HttpOnly, so no script can read
 * it, with a companion CSRF token that must be echoed on every write.
 *
 * Nothing here puts a shared secret into JavaScript, a bundle, a URL or
 * browser storage.
 */
export const SESSION_COOKIE = "shipcheck_session";
export const CSRF_HEADER = "x-shipcheck-csrf";
export const CSRF_COOKIE = "shipcheck_csrf";

export interface Session {
  /**
   * This one session, as distinct from every other session this person holds.
   * Signing out revokes this id and nothing else, so a sign-out on a phone
   * leaves a laptop signed in, and one person's sign-out never reaches another
   * person's session. It is random and opaque: it names a session without
   * being a credential for it, so a revocation record can hold it in the clear.
   */
  readonly sid: string;
  /** Stable, opaque identity of the person. Everything they own hangs off it. */
  readonly userId: string;
  readonly issuedAt: number;
  readonly expiresAt: number;
  /** Echoed by the page on every write, to defeat a cross-site submission. */
  readonly csrf: string;
}

function base64url(value: Buffer): string {
  return value.toString("base64url");
}

function sign(secret: string, payload: string): string {
  return base64url(createHmac("sha256", secret).update(payload).digest());
}

/** A session cookie: the payload, then its signature. Nothing is encrypted; nothing secret is inside. */
export function signSession(secret: string, session: Session): string {
  const payload = base64url(Buffer.from(JSON.stringify(session), "utf8"));
  return `${payload}.${sign(secret, payload)}`;
}

export function verifySession(secret: string, cookie: string | undefined, now = Date.now()): Session | null {
  if (cookie === undefined) return null;
  const cut = cookie.lastIndexOf(".");
  if (cut <= 0) return null;
  const payload = cookie.slice(0, cut);
  const presented = cookie.slice(cut + 1);
  const expected = sign(secret, payload);
  const left = Buffer.from(expected, "utf8");
  const right = Buffer.from(presented, "utf8");
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Session;
    if (typeof session.userId !== "string" || session.userId === "") return null;
    if (typeof session.expiresAt !== "number" || session.expiresAt <= now) return null;
    if (typeof session.csrf !== "string" || session.csrf.length < 16) return null;
    // A cookie with no session id cannot be revoked, so it is refused rather
    // than trusted. That is deliberate: a signature alone is not enough once
    // revocation exists, because an unrevocable session could outlive a
    // sign-out. In practice this only affects a cookie issued before this
    // change, and the holder signs in again.
    if (typeof session.sid !== "string" || session.sid.length < 16) return null;
    return session;
  } catch {
    return null;
  }
}

export function newSession(userId: string, lifetimeMs: number, now = Date.now()): Session {
  return {
    sid: randomBytes(24).toString("base64url"),
    userId,
    issuedAt: now,
    expiresAt: now + lifetimeMs,
    csrf: randomBytes(24).toString("base64url"),
  };
}

export function cookieHeader(name: string, value: string, options: {
  readonly maxAgeSeconds: number;
  readonly httpOnly: boolean;
  readonly secure: boolean;
}): string {
  const parts = [
    `${name}=${value}`,
    "Path=/",
    `Max-Age=${String(options.maxAgeSeconds)}`,
    "SameSite=Lax",
  ];
  if (options.httpOnly) parts.push("HttpOnly");
  if (options.secure) parts.push("Secure");
  return parts.join("; ");
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

/**
 * How a deployment establishes who someone is. The page needs this to put the
 * right thing in front of a person: an invitation code is something they were
 * given and can type, a Google sign-in is a button, and neither is a raw
 * identity token to paste into a box.
 */
export type SignInMethod = "google" | "invite" | "none";

/** Proof of identity, however the deployment establishes it. */
export interface IdentityVerifier {
  /** Returns a stable user id, or null when the credential is not accepted. */
  verify(credential: string): Promise<string | null>;
  describe(): string;
  /** Which kind of sign-in this is, for the page to present. */
  readonly method: SignInMethod;
}

/**
 * A Google identity token, as Identity Platform or Sign in with Google issues
 * to the page. It is verified against Google's published keys, for this
 * deployment's audience alone, and only its subject is kept.
 */
export function googleIdentityVerifier(options: {
  readonly audience: string;
  readonly verify?: (credential: string, audience: string) => Promise<string | null>;
}): IdentityVerifier {
  return {
    method: "google",
    describe: () => `google identity tokens for audience ${options.audience}`,
    verify: async (credential) => {
      if (options.verify !== undefined) return options.verify(credential, options.audience);
      const { OAuth2Client } = await import("google-auth-library");
      const client = new OAuth2Client();
      try {
        const ticket = await client.verifyIdToken({ idToken: credential, audience: options.audience });
        const payload = ticket.getPayload();
        const subject = payload?.sub;
        if (subject === undefined || subject === "") return null;
        // The subject, not the address: an address can change hands.
        return `google:${subject}`;
      } catch {
        return null;
      }
    },
  };
}

/**
 * An invite code, for a trial deployment with a handful of named people. The
 * server holds only SHA-256 digests, compared in constant time, and derives a
 * stable user id from the digest, so no code and no address is stored.
 */
export function inviteCodeVerifier(digests: readonly string[]): IdentityVerifier {
  const allowed = digests.map((digest) => digest.trim().toLowerCase()).filter((digest) => digest !== "");
  return {
    method: "invite",
    describe: () => `${String(allowed.length)} invite code${allowed.length === 1 ? "" : "s"}`,
    verify: async (credential) => {
      const digest = createHash("sha256").update(credential, "utf8").digest("hex");
      const match = allowed.find((candidate) => {
        if (candidate.length !== digest.length) return false;
        return timingSafeEqual(Buffer.from(candidate, "utf8"), Buffer.from(digest, "utf8"));
      });
      return match === undefined ? null : `invite:${digest.slice(0, 32)}`;
    },
  };
}

/** Nobody may sign in. The closed default, until a deployment configures one. */
export function noIdentityVerifier(): IdentityVerifier {
  return {
    method: "none",
    describe: () => "no sign-in is configured",
    verify: async () => null,
  };
}

/**
 * A machine caller: Cloud Scheduler, or anything else Google issues an
 * identity token to.
 *
 * Cloud Scheduler sets the `Authorization` header itself when OIDC is
 * configured, so an application bearer token cannot travel beside it. The
 * answer is not a second header but a second, independent check: the service
 * verifies the token with Google, insists on the audience it was issued for,
 * and accepts only service accounts named in its own configuration. Cloud
 * Run's own `--no-allow-unauthenticated` check still happens first; this is
 * the application's, and it holds even if the ingress setting ever changes.
 *
 * No secret is placed in the scheduler's configuration, and no ordinary user
 * can reach it: an end-user session is not a service account.
 */
export interface MachineVerifier {
  /** The caller's service-account address, or null. */
  verify(credential: string): Promise<string | null>;
  describe(): string;
}

export function machineVerifier(options: {
  readonly audience: string;
  readonly allowed: readonly string[];
  readonly verify?: (
    credential: string,
    audience: string,
  ) => Promise<{ readonly email?: string; readonly emailVerified?: boolean } | null>;
}): MachineVerifier {
  const allowed = options.allowed.map((entry) => entry.trim().toLowerCase()).filter((entry) => entry !== "");
  return {
    describe: () =>
      allowed.length === 0
        ? "no machine caller is configured, so only the service token is accepted"
        : `${String(allowed.length)} service account(s) for audience ${options.audience}`,
    verify: async (credential) => {
      if (allowed.length === 0 || credential === "") return null;
      let payload: { email?: string; emailVerified?: boolean } | null = null;
      if (options.verify !== undefined) {
        payload = await options.verify(credential, options.audience);
      } else {
        try {
          const { OAuth2Client } = await import("google-auth-library");
          const client = new OAuth2Client();
          const ticket = await client.verifyIdToken({
            idToken: credential,
            audience: options.audience,
          });
          const claims = ticket.getPayload();
          payload =
            claims === undefined
              ? null
              : { email: claims.email ?? "", emailVerified: claims.email_verified ?? false };
        } catch {
          return null;
        }
      }
      if (payload === null) return null;
      const email = (payload.email ?? "").trim().toLowerCase();
      if (email === "" || payload.emailVerified !== true) return null;
      return allowed.includes(email) ? email : null;
    },
  };
}

/** A deployment with no machine caller configured refuses every one of them. */
export function noMachineVerifier(): MachineVerifier {
  return {
    describe: () => "no machine caller is configured, so only the service token is accepted",
    verify: async () => null,
  };
}
