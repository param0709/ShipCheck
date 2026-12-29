import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  CSRF_HEADER,
  FirestoreSessionRevocations,
  InMemoryEvidenceStore,
  InMemoryRunStore,
  InMemorySessionRevocations,
  Orchestrator,
  buildServer,
  createLogger,
  inviteCodeVerifier,
  newSession,
  signSession,
  verifySession,
  type DispatchOutcome,
  type JobDispatcher,
  type LocalServer,
  type SessionRevocations,
} from "@shipcheck/agent";

import { FirestoreDouble } from "./support/firestore-double.js";

/**
 * Signing out, proved rather than asserted.
 *
 * The session cookie is a signed, stateless token. Clearing it in the browser
 * does not make it stop working, so a sign-out that only clears cookies leaves
 * a captured cookie usable until it expires. These tests drive the real service
 * and check the property that matters: after a successful sign-out the original
 * cookie is refused, by this instance and by any other instance reading the
 * same store, before and after a restart — and nobody else's session moves.
 *
 * SIMULATED, and labelled as such: the durable store is `FirestoreDouble`
 * (tests/support/firestore-double.ts), a controlled local double that enforces
 * Firestore's documented rules. No Firestore emulator is reachable from this
 * container, so "survives a restart" and "another instance sees it" are proved
 * against that double, never against the real database. REAL: the service, its
 * routes, the session signing and verification, the CSRF check, the revocation
 * store implementations, and the run store's execution counting.
 */

const SECRET = "revocation-session-secret-long-enough-aaa";
const CODE_A = "revocation-invite-code-person-a";
const CODE_B = "revocation-invite-code-person-b";
const TOKEN = "revocation-service-token";
const quiet = createLogger("error", {}, () => undefined);

const POLICY = {
  allowedOrigins: ["http://shop.test/"],
  externalExecutionEnabled: true,
} as never;

class RecordingDispatcher implements JobDispatcher {
  readonly started: string[] = [];
  dispatch(runId: string): Promise<DispatchOutcome> {
    this.started.push(runId);
    return Promise.resolve({
      operationName: `op/${runId}`,
      executionName: `exec/${runId}`,
      ambiguous: false,
      error: null,
    });
  }
  cancel(): Promise<boolean> {
    return Promise.resolve(true);
  }
  describe(): Record<string, unknown> {
    return { dispatcher: "recording" };
  }
}

interface Harness {
  readonly service: LocalServer;
  readonly runs: InMemoryRunStore;
  readonly evidence: InMemoryEvidenceStore;
  readonly dispatcher: RecordingDispatcher;
}

/**
 * One service instance. Pass the same `sessions` store and the same `runs` to
 * two calls and you have two instances of one deployment, which is how the
 * multi-instance and restart cases below are built.
 */
function buildInstance(options: {
  readonly sessions: SessionRevocations;
  readonly runs?: InMemoryRunStore;
  readonly evidence?: InMemoryEvidenceStore;
}): Harness {
  const runs = options.runs ?? new InMemoryRunStore();
  const evidence = options.evidence ?? new InMemoryEvidenceStore();
  const dispatcher = new RecordingDispatcher();
  const orchestrator = new Orchestrator({
    runs,
    evidence,
    dispatcher,
    log: quiet,
    resolve: async () => ["93.184.216.34"],
    policy: POLICY,
    limits: { runDeadlineMs: 900_000, maxActiveRuns: 10, maxActiveRunsPerUser: 5 },
  });
  const service = buildServer({
    port: 0,
    access: { kind: "token", token: TOKEN },
    serveWeb: false,
    cloud: {
      orchestrator,
      identity: inviteCodeVerifier([
        createHash("sha256").update(CODE_A, "utf8").digest("hex"),
        createHash("sha256").update(CODE_B, "utf8").digest("hex"),
      ]),
      sessionSecret: SECRET,
      sessions: options.sessions,
      sessionHours: 2,
      cookieSecure: false,
      log: quiet,
      providers: {},
      describe: () => ({ runs: "memory", evidence: "memory" }),
    },
    health: () => ({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" }),
  });
  return { service, runs, evidence, dispatcher };
}

interface SignedIn {
  readonly cookie: string;
  readonly csrf: string;
}

/** Signs in for real through the route, and keeps the cookie the way a browser would. */
async function signIn(service: LocalServer, code: string): Promise<SignedIn> {
  const response = await service.app.inject({
    method: "POST",
    url: "/api/auth/session",
    headers: { "content-type": "application/json" },
    payload: { credential: code },
  });
  expect(response.statusCode).toBe(200);
  const raw = response.headers["set-cookie"];
  const cookies = Array.isArray(raw) ? raw : [String(raw)];
  const session = cookies.find((value) => value.startsWith("shipcheck_session="));
  expect(session).toBeDefined();
  const cookie = (session ?? "").split(";")[0] ?? "";
  const csrf = (JSON.parse(response.payload) as { csrf: string }).csrf;
  return { cookie, csrf };
}

const me = (service: LocalServer, cookie: string): Promise<{ statusCode: number }> =>
  service.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });

const history = (service: LocalServer, cookie: string): Promise<{ statusCode: number }> =>
  service.app.inject({ method: "GET", url: "/api/cloud/runs", headers: { cookie } });

const signOut = (
  service: LocalServer,
  cookie: string,
  csrf: string | undefined,
): Promise<{ statusCode: number; payload: string }> =>
  service.app.inject({
    method: "DELETE",
    url: "/api/auth/session",
    headers: csrf === undefined ? { cookie } : { cookie, [CSRF_HEADER]: csrf },
  });

describe("a session is really over when a person signs out", () => {
  it("A1: accepts the session before sign-out, on an identity route and a run route", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const person = await signIn(service, CODE_A);
    expect((await me(service, person.cookie)).statusCode).toBe(200);
    expect((await history(service, person.cookie)).statusCode).toBe(200);
    await service.app.close();
  });

  it("A2: refuses the original cookie after sign-out, on every authenticated route", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const person = await signIn(service, CODE_A);

    const out = await signOut(service, person.cookie, person.csrf);
    expect(out.statusCode).toBe(200);
    expect(JSON.parse(out.payload)).toEqual({ signedIn: false });

    // The cookie is still perfectly well signed and still unexpired. It is
    // refused because it was revoked, which is the whole point.
    expect(verifySession(SECRET, person.cookie.split("=").slice(1).join("="))).not.toBeNull();
    expect((await me(service, person.cookie)).statusCode).toBe(401);
    expect((await history(service, person.cookie)).statusCode).toBe(401);
    await service.app.close();
  });

  it("A3: refuses a sign-out with no CSRF token, and leaves the session usable", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const person = await signIn(service, CODE_A);

    const out = await signOut(service, person.cookie, undefined);
    expect(out.statusCode).toBe(403);
    expect(JSON.parse(out.payload)).toEqual({ error: "csrf_token_required" });

    // A forged sign-out must not sign anybody out.
    expect((await me(service, person.cookie)).statusCode).toBe(200);
    await service.app.close();
  });

  it("A3b: refuses a sign-out whose CSRF token is wrong, including another session's", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const person = await signIn(service, CODE_A);
    const other = await signIn(service, CODE_B);

    expect((await signOut(service, person.cookie, "not-the-token")).statusCode).toBe(403);
    // Another live session's token is a real token, but not this session's.
    expect((await signOut(service, person.cookie, other.csrf)).statusCode).toBe(403);
    expect((await me(service, person.cookie)).statusCode).toBe(200);
    await service.app.close();
  });

  it("A4: refuses an expired session, before any store is consulted", async () => {
    const sessions = new InMemorySessionRevocations();
    const { service } = buildInstance({ sessions });
    // Signed by us, correctly shaped, and already past its expiry.
    const expired = signSession(SECRET, newSession("person-a", -1_000));
    expect(verifySession(SECRET, expired)).toBeNull();
    expect((await me(service, `shipcheck_session=${expired}`)).statusCode).toBe(401);
    expect((await history(service, `shipcheck_session=${expired}`)).statusCode).toBe(401);
    await service.app.close();
  });

  it("A5: a revocation survives the service being recreated, because the store is durable", async () => {
    const db = new FirestoreDouble();
    const sessions = new FirestoreSessionRevocations(db);
    const runs = new InMemoryRunStore();

    const first = buildInstance({ sessions, runs });
    const person = await signIn(first.service, CODE_A);
    expect((await me(first.service, person.cookie)).statusCode).toBe(200);
    expect((await signOut(first.service, person.cookie, person.csrf)).statusCode).toBe(200);
    await first.service.app.close();

    // A new service object, as after a restart or a new revision. Only the
    // store carried over, which is exactly what a real deployment keeps.
    const second = buildInstance({ sessions: new FirestoreSessionRevocations(db), runs });
    expect((await me(second.service, person.cookie)).statusCode).toBe(401);
    expect((await history(second.service, person.cookie)).statusCode).toBe(401);
    await second.service.app.close();
  });

  it("A6: another instance sharing the store honours a sign-out it did not handle", async () => {
    const db = new FirestoreDouble();
    const runs = new InMemoryRunStore();
    const one = buildInstance({ sessions: new FirestoreSessionRevocations(db), runs });
    const two = buildInstance({ sessions: new FirestoreSessionRevocations(db), runs });

    const person = await signIn(one.service, CODE_A);
    // The cookie works on both, because the signing secret is the deployment's.
    expect((await me(one.service, person.cookie)).statusCode).toBe(200);
    expect((await me(two.service, person.cookie)).statusCode).toBe(200);

    // Signed out on instance one only.
    expect((await signOut(one.service, person.cookie, person.csrf)).statusCode).toBe(200);

    // Instance two never saw the request, and refuses the cookie anyway.
    expect((await me(two.service, person.cookie)).statusCode).toBe(401);
    expect((await history(two.service, person.cookie)).statusCode).toBe(401);

    await one.service.app.close();
    await two.service.app.close();
  });

  it("A7: one person signing out leaves another person signed in", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const personA = await signIn(service, CODE_A);
    const personB = await signIn(service, CODE_B);

    expect((await signOut(service, personA.cookie, personA.csrf)).statusCode).toBe(200);

    expect((await me(service, personA.cookie)).statusCode).toBe(401);
    expect((await me(service, personB.cookie)).statusCode).toBe(200);
    expect((await history(service, personB.cookie)).statusCode).toBe(200);
    await service.app.close();
  });

  it("A7b: signing out of one device leaves that person's other device signed in", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    // The same credential twice: one person, two sessions.
    const laptop = await signIn(service, CODE_A);
    const phone = await signIn(service, CODE_A);
    expect(laptop.cookie).not.toBe(phone.cookie);

    expect((await signOut(service, laptop.cookie, laptop.csrf)).statusCode).toBe(200);

    expect((await me(service, laptop.cookie)).statusCode).toBe(401);
    // Revocation names one session, not one person.
    expect((await me(service, phone.cookie)).statusCode).toBe(200);
    await service.app.close();
  });

  it("A8: signing out twice is not an error, and the cookies are cleared either way", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const person = await signIn(service, CODE_A);

    const first = await signOut(service, person.cookie, person.csrf);
    expect(first.statusCode).toBe(200);
    const cleared = first.headers["set-cookie"];
    expect(JSON.stringify(cleared)).toContain("shipcheck_session=;");

    // The cookie no longer verifies as live, so this is the no-session path:
    // still 200, still clears, and still says nothing about which it was.
    const second = await signOut(service, person.cookie, person.csrf);
    expect(second.statusCode).toBe(200);
    expect(JSON.parse(second.payload)).toEqual({ signedIn: false });
    await service.app.close();
  });

  it("A9: a sign-out with no cookie at all clears the browser and reveals nothing", async () => {
    const { service } = buildInstance({ sessions: new InMemorySessionRevocations() });
    const response = await service.app.inject({ method: "DELETE", url: "/api/auth/session" });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.payload)).toEqual({ signedIn: false });
    await service.app.close();
  });
});

describe("the revocation record itself", () => {
  it("B1: writes a Firestore timestamp, not a string, so the TTL policy can act on it", async () => {
    const db = new FirestoreDouble();
    const sessions = new FirestoreSessionRevocations(db);
    const expiresAt = Date.now() + 60_000;
    await sessions.revoke({ sid: "session-id-aaaaaaaaaaaaaaaa", userId: "person-a", expiresAt });

    const record = db.documents.get("sessions/session-id-aaaaaaaaaaaaaaaa");
    expect(record).toBeDefined();
    // Firestore's own documentation: "Using any other data type or not setting
    // the TTL field value will disable the TTL for the individual document."
    // A string here would mean these records were never cleaned up.
    expect(record?.["expiresAt"]).toBeInstanceOf(Date);
    expect((record?.["expiresAt"] as Date).getTime()).toBe(expiresAt);
    expect(record?.["revokedAt"]).toBeInstanceOf(Date);
    expect(record?.["userId"]).toBe("person-a");
  });

  it("B2: holds no credential — the record names the session without authenticating it", async () => {
    const db = new FirestoreDouble();
    const { service } = buildInstance({ sessions: new FirestoreSessionRevocations(db) });
    const person = await signIn(service, CODE_A);
    await signOut(service, person.cookie, person.csrf);

    const cookieValue = person.cookie.split("=").slice(1).join("=");
    const signature = cookieValue.slice(cookieValue.lastIndexOf(".") + 1);
    const stored = JSON.stringify([...db.documents.values()]);
    expect(stored).not.toContain(signature);
    expect(stored).not.toContain(person.csrf);
    expect(stored).not.toContain(SECRET);
    await service.app.close();
  });

  it("B3: forgets a record once the session it revoked has expired, so memory stays bounded", async () => {
    let now = 1_000_000;
    const sessions = new InMemorySessionRevocations(() => now);
    await sessions.revoke({ sid: "short-lived-session-aaaaaaaa", userId: "person-a", expiresAt: now + 1_000 });
    expect(await sessions.isRevoked("short-lived-session-aaaaaaaa")).toBe(true);

    now += 2_000;
    // Past its expiry the cookie is refused by verifySession on its own, so the
    // record is redundant and is dropped rather than kept for ever.
    expect(await sessions.isRevoked("short-lived-session-aaaaaaaa")).toBe(false);
    expect(sessions.size).toBe(0);
  });

  it("B4: an unrevocable cookie — one with no session id — is refused rather than trusted", () => {
    const session = newSession("person-a", 60_000);
    const { sid: _sid, ...withoutSid } = session;
    void _sid;
    const forged = signSession(SECRET, withoutSid as never);
    // Correctly signed by us, unexpired, and still refused: a session that
    // cannot be revoked could outlive a sign-out.
    expect(verifySession(SECRET, forged)).toBeNull();
  });
});
