import { timingSafeEqual } from "node:crypto";

import { PAGE_CONTEXT_CONSENT_VERSION, PAGE_CONTEXT_DISCLOSURE, PAGE_CONTEXT_OFF } from "./page-context.js";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";

import { redact } from "@shipcheck/core";
import {
  ASSISTANT_INSTRUCTION,
  PROPOSAL_INSTRUCTION,
  buildAssistantPrompt,
  buildIntentPrompt,
  createProviderTextChain,
  hasConsent,
  parseAssistantRequest,
  parseIntentRequest,
  type ModelAnswer,
  type ProviderChainConfig,
} from "@shipcheck/intelligence";

import type { Logger } from "../logging.js";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_COOKIE,
  cookieHeader,
  newSession,
  type Session,
  readCookie,
  signSession,
  verifySession,
  type IdentityVerifier,
  noMachineVerifier,
  type MachineVerifier,
} from "./identity.js";
import type { SessionRevocations } from "./session-store.js";
import { PlanningBudgets } from "./planning-budgets.js";
import type { SharedPlanningBudget } from "./shared-planning-budget.js";
import { describeState, isTerminal } from "./lifecycle.js";
import { idleProgress, type Orchestrator } from "./orchestrator.js";
import type { RunRecord } from "./run-store.js";

/**
 * The API a browser talks to.
 *
 * Every route here is authenticated by the person's own session cookie, and
 * every one of them checks that the run belongs to the person asking. A run
 * identifier is not a capability: knowing one gets you nothing.
 *
 * The container's bearer token still guards the internal routes, which is what
 * cloud verification and the reconciler use. It never reaches a browser.
 */

export interface CloudRouteOptions {
  readonly orchestrator: Orchestrator;
  readonly identity: IdentityVerifier;
  /**
   * Where a person is sent to sign in, where the deployment uses an identity
   * provider. ShipCheck does not run one; the deployment's own sign-in page
   * issues the token and returns the person here.
   */
  readonly signInUrl?: string;
  readonly sessionSecret: string | undefined;
  /**
   * Where sign-outs are recorded. Without it a signed cookie stays usable until
   * it expires, however many times the person signs out.
   */
  readonly sessions: SessionRevocations;
  readonly sessionHours: number;
  readonly cookieSecure: boolean;
  readonly log: Logger;
  /** Provider keys, used only with the person's explicit consent. */
  readonly providers: ProviderChainConfig;
  /** What the health endpoint should say about this deployment. */
  readonly describe: () => Record<string, unknown>;
  /**
   * Who may call reconciliation. A scheduler's own identity token is verified
   * here; the service token is still accepted, for an operator with it.
   */
  readonly machine?: MachineVerifier;
  /** The service token, where the reconciliation route should also accept it. */
  readonly serviceToken?: string | undefined;
  /**
   * The per-owner external-planning allowance for the HTTP planning routes.
   * Normally left unset — the route makes its own — but a test may inject one
   * with a short window or a tiny limit to prove requests cannot reset it.
   */
  readonly planningBudgets?: PlanningBudgets;
  /**
   * Authoritative, shared enforcement of the external-planning allowance across
   * instances. When set, external planning on `/api/intent` and `/api/assistant`
   * is enabled and every call is reserved against this shared store first; when
   * unset, external planning on those routes is DISABLED and interpretation
   * stays local-first, because a per-instance counter cannot authoritatively
   * bound spend across a multi-instance deployment.
   */
  readonly sharedPlanning?: SharedPlanningBudget;
}

/** What a page is told about a run. No internal detail, no owner, no reference. */
export function publicRun(record: RunRecord): Record<string, unknown> {
  return {
    runId: record.runId,
    state: record.state,
    stateDetail: describeState(record.state),
    origin: record.origin,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    progress: record.progress ?? idleProgress(),
    lastSequence: record.lastSequence,
    cancelRequested: record.cancelRequestedAt !== null,
    counts: record.result?.counts ?? null,
    rankerMode: record.result?.rankerMode ?? null,
    evidenceIncluded: record.result?.evidenceIncluded ?? false,
    failureReason: record.failureReason,
    hasReport: record.result !== null && (record.result.snapshot !== null || record.result.snapshotRef !== null),
  };
}

export function registerCloudRoutes(app: FastifyInstance, options: CloudRouteOptions): void {
  const { orchestrator, log } = options;
  const lifetimeMs = options.sessionHours * 60 * 60 * 1000;
  // One shared external-planning allowance per owner, enforced on the server.
  // A client cannot reset a run's allowance by issuing a fresh planning request:
  // every /api/intent and /api/assistant call by one owner draws on the same
  // budget within the window. Provided for the route to override in tests.
  const planningBudgets = options.planningBudgets ?? new PlanningBudgets();
  // External planning on the HTTP paths is authoritative-or-off: it runs only
  // when a shared store (Firestore in production) can enforce the owner's
  // allowance across every instance. The allowance is reserved before each
  // provider attempt inside the chain, so the provider-request count can never
  // exceed it, even across instances and through Gemini/Groq fallback.
  const planningDisabled: ModelAnswer = {
    kind: "unavailable",
    reason:
      "External planning is not enabled on this path because a shared allowance cannot be enforced here, " +
      "so interpretation stays local. ShipCheck interprets the requirement from its own rules and local model.",
  };

  /** The session on this request, or null. Never trusts a header alone. */
  const sessionOf = (cookieHeaderValue: string | undefined) => {
    if (options.sessionSecret === undefined) return null;
    return verifySession(options.sessionSecret, readCookie(cookieHeaderValue, SESSION_COOKIE));
  };

  /** Both cookies, expired. Used by every sign-out answer so they cannot drift apart. */
  const clearedSessionCookies = (): string[] => [
    cookieHeader(SESSION_COOKIE, "", { maxAgeSeconds: 0, httpOnly: true, secure: options.cookieSecure }),
    cookieHeader(CSRF_COOKIE, "", { maxAgeSeconds: 0, httpOnly: false, secure: options.cookieSecure }),
  ];

  /**
   * The signature says the cookie is ours and unexpired; the store says whether
   * it has since been signed out. Both must pass, and the order matters: an
   * unsigned cookie is rejected without touching the store, so an unauthenticated
   * caller cannot make us do a database read per request.
   */
  const liveSessionOf = async (cookieHeaderValue: string | undefined): Promise<Session | null> => {
    const session = sessionOf(cookieHeaderValue);
    if (session === null) return null;
    if (await options.sessions.isRevoked(session.sid)) return null;
    return session;
  };

  // Signing in. The credential is checked by the configured verifier; only an
  // opaque user id is kept, and the cookie that comes back is HttpOnly.
  app.post("/api/auth/session", async (request, reply) => {
    if (options.sessionSecret === undefined) {
      await reply.code(503).send({ error: "sign_in_not_configured" });
      return;
    }
    const credential = (request.body as { credential?: unknown } | undefined)?.credential;
    if (typeof credential !== "string" || credential.length < 8 || credential.length > 8_000) {
      await reply.code(400).send({ error: "credential_required" });
      return;
    }
    const userId = await options.identity.verify(credential);
    if (userId === null) {
      // Nothing about why: a sign-in page learns only that it failed.
      await reply.code(401).send({ error: "sign_in_refused" });
      return;
    }
    const session = newSession(userId, lifetimeMs);
    const cookie = signSession(options.sessionSecret, session);
    const maxAgeSeconds = Math.floor(lifetimeMs / 1000);
    await reply
      .header("set-cookie", [
        cookieHeader(SESSION_COOKIE, cookie, {
          maxAgeSeconds,
          httpOnly: true,
          secure: options.cookieSecure,
        }),
        // Readable by the page on purpose: it is echoed back on every write,
        // which a cross-site form cannot do.
        cookieHeader(CSRF_COOKIE, session.csrf, {
          maxAgeSeconds,
          httpOnly: false,
          secure: options.cookieSecure,
        }),
      ])
      .send({ signedIn: true, csrf: session.csrf });
    log.info("a person signed in");
  });

  /**
   * Signing out. Clearing the cookies is the small half; revoking the session
   * server-side is the half that makes it true, because the cookie is a signed
   * token that would otherwise stay valid until it expired.
   *
   * It is a write, so it carries the same CSRF requirement as every other
   * write: without it a cross-site page could sign a person out, which is a
   * denial of service rather than a disclosure, but it is still something
   * another site should not be able to do on their behalf.
   */
  app.delete("/api/auth/session", async (request, reply) => {
    const session = sessionOf(request.headers.cookie);
    if (session === null) {
      // No valid cookie: there is nothing to revoke. The cookies are cleared
      // anyway, so a stale or already-revoked cookie still leaves the browser
      // in a signed-out state, and the answer says nothing about which it was.
      await reply.header("set-cookie", clearedSessionCookies()).send({ signedIn: false });
      return;
    }
    const presented = request.headers[CSRF_HEADER];
    if (typeof presented !== "string" || presented !== session.csrf) {
      // Deliberately no cookie clearing here: answering a forged sign-out by
      // signing the person out would be doing the forgery's work.
      await reply.code(403).send({ error: "csrf_token_required" });
      return;
    }
    await options.sessions.revoke({
      sid: session.sid,
      userId: session.userId,
      expiresAt: session.expiresAt,
    });
    await reply.header("set-cookie", clearedSessionCookies()).send({ signedIn: false });
    log.info("a person signed out and their session was revoked");
  });

  app.get("/api/auth/me", async (request, reply) => {
    const session = await liveSessionOf(request.headers.cookie);
    if (session === null) {
      await reply.code(401).send({
        error: "sign_in_required",
        signIn: options.identity.describe(),
        // Which kind of sign-in this deployment uses, so the page can put the
        // right thing in front of a person rather than a box to paste a token
        // into.
        signInMethod: options.identity.method,
        ...(options.signInUrl === undefined ? {} : { signInUrl: options.signInUrl }),
      });
      return;
    }
    return { signedIn: true, expiresAt: new Date(session.expiresAt).toISOString(), csrf: session.csrf };
  });

  /** Every run route runs through this: a session, and for writes a CSRF token. */
  const require = async (
    request: { headers: Record<string, unknown> },
    reply: { code: (status: number) => { send: (body: unknown) => Promise<unknown> } },
    write: boolean,
  ): Promise<string | null> => {
    const session = await liveSessionOf(request.headers["cookie"] as string | undefined);
    if (session === null) {
      await reply.code(401).send({ error: "sign_in_required" });
      return null;
    }
    if (write) {
      const presented = request.headers[CSRF_HEADER];
      if (typeof presented !== "string" || presented !== session.csrf) {
        await reply.code(403).send({ error: "csrf_token_required" });
        return null;
      }
    }
    return session.userId;
  };

  app.post("/api/cloud/runs", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, true);
    if (ownerId === null) return;
    const body = request.body as
      | { run?: unknown; idempotencyKey?: unknown; attempt?: unknown }
      | undefined;
    // Identifiers a client supplies are checked before they are used for
    // anything: they decide whether a submission is a new execution or an
    // existing one, and they end up in a document id.
    const key = identifier(body?.idempotencyKey);
    const attempt = identifier(body?.attempt);
    if (key === "invalid" || attempt === "invalid") {
      await reply.code(400).send({
        error: "invalid_identifier",
        detail: "A run identifier must be 8 to 64 characters of letters, digits, hyphen or underscore.",
      });
      return;
    }
    const outcome = await orchestrator.submit({
      ownerId,
      ...(key === null ? {} : { idempotencyKey: key }),
      ...(attempt === null ? {} : { attempt }),
      request: body?.run,
    });
    switch (outcome.kind) {
      case "invalid":
        await reply.code(400).send({ error: "invalid_run_request", detail: outcome.detail });
        return;
      case "refused_destination":
        await reply
          .code(422)
          .send({ error: "restricted_destination", detail: outcome.refusal.detail });
        return;
      case "busy":
        await reply.code(429).send({ error: "busy", detail: outcome.detail });
        return;
      case "accepted":
        await reply.code(outcome.duplicate ? 200 : 201).send({
          run: publicRun(outcome.record),
          duplicate: outcome.duplicate,
        });
        return;
    }
  });

  /**
   * What this deployment lets the signed-in person do with AI, and the exact
   * wording and version they must agree to. The answer is about this person:
   * on a limited trial it says no to anyone who is not a named tester.
   */
  app.get("/api/cloud/features", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, false);
    if (ownerId === null) return;
    const policy = orchestrator.policy.pageContext ?? PAGE_CONTEXT_OFF;
    const available = policy.mode === "on" || (policy.mode === "allowlist" && policy.testers.includes(ownerId.toLowerCase()));
    return {
      pageContext: {
        available,
        ...(available ? { consentVersion: PAGE_CONTEXT_CONSENT_VERSION, disclosure: PAGE_CONTEXT_DISCLOSURE } : {}),
      },
    };
  });

  app.get("/api/cloud/runs", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, false);
    if (ownerId === null) return;
    const runs = await orchestrator.history(ownerId);
    return { runs: runs.map(publicRun) };
  });

  app.get<{ Params: { runId: string } }>("/api/cloud/runs/:runId", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, false);
    if (ownerId === null) return;
    const record = await orchestrator.owned(request.params.runId, ownerId);
    if (record === null) {
      // The same answer whether it does not exist or belongs to someone else.
      await reply.code(404).send({ error: "no_such_run" });
      return;
    }
    return { run: publicRun(record) };
  });

  /** The approved plan this run is carrying out, for the owner's own page. */
  app.get<{ Params: { runId: string } }>("/api/cloud/runs/:runId/plan", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, false);
    if (ownerId === null) return;
    const plan = await orchestrator.plan(request.params.runId, ownerId);
    if (plan === null) {
      await reply.code(404).send({ error: "no_such_run" });
      return;
    }
    return { plan };
  });

  app.get<{ Params: { runId: string }; Querystring: { since?: string } }>(
    "/api/cloud/runs/:runId/events",
    async (request, reply) => {
      const ownerId = await require(request as never, reply as never, false);
      if (ownerId === null) return;
      const since = Number(request.query.since ?? "-1");
      const window = await orchestrator.events(
        request.params.runId,
        ownerId,
        Number.isFinite(since) ? since : -1,
      );
      if (window === null) {
        await reply.code(404).send({ error: "no_such_run" });
        return;
      }
      const firstSequence = window.events[0]?.sequence ?? null;
      return {
        run: publicRun(window.record),
        events: window.events,
        // True when the first event available is past the one the page asked
        // for: retention has removed what sat between them, and the page is
        // told so rather than shown a list with a hole in it.
        gap: firstSequence !== null && firstSequence > (Number.isFinite(since) ? since : -1) + 1,
        // The cursor the page should send next time. Events carry their own
        // sequence, so a reconnecting or duplicated read is deduplicated.
        nextSequence:
          window.events.length === 0
            ? Math.max(since, -1)
            : (window.events[window.events.length - 1]?.sequence ?? since),
      };
    },
  );

  app.post<{ Params: { runId: string } }>("/api/cloud/runs/:runId/cancel", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, true);
    if (ownerId === null) return;
    const before = await orchestrator.owned(request.params.runId, ownerId);
    if (before === null) {
      await reply.code(404).send({ error: "no_such_run" });
      return;
    }
    if (isTerminal(before.state)) {
      // The run already ended. Saying so is more use than an answer that looks
      // as though something was stopped.
      await reply.code(409).send({ error: "already_finished", run: publicRun(before) });
      return;
    }
    const record = await orchestrator.cancel(request.params.runId, ownerId);
    if (record === null) {
      await reply.code(404).send({ error: "no_such_run" });
      return;
    }
    return { run: publicRun(record) };
  });

  app.get<{ Params: { runId: string } }>("/api/cloud/runs/:runId/report", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, false);
    if (ownerId === null) return;
    const record = await orchestrator.owned(request.params.runId, ownerId);
    if (record === null) {
      await reply.code(404).send({ error: "no_such_run" });
      return;
    }
    if (record.result === null) {
      await reply.code(409).send({ error: "not_finished", detail: describeState(record.state) });
      return;
    }
    if (record.result.snapshot !== null) {
      return { run: publicRun(record), snapshot: record.result.snapshot };
    }
    const reference = record.result.snapshotRef;
    if (reference === null) {
      await reply.code(410).send({ error: "report_unavailable" });
      return;
    }
    const stored = await orchestrator.object(record.runId, ownerId, reference);
    if (stored === null) {
      await reply
        .code(410)
        .send({ error: "report_unavailable", detail: "The stored report has expired or was removed." });
      return;
    }
    return { run: publicRun(record), snapshot: JSON.parse(stored.body.toString("utf8")) };
  });

  // A masked screenshot, where the evidence policy allowed one to be kept. The
  // path is derived from the run, so no client chooses what to read.
  app.get<{ Params: { runId: string; name: string } }>(
    "/api/cloud/runs/:runId/evidence/:name",
    async (request, reply) => {
      const ownerId = await require(request as never, reply as never, false);
      if (ownerId === null) return;
      const record = await orchestrator.owned(request.params.runId, ownerId);
      if (record === null) {
        await reply.code(404).send({ error: "no_such_run" });
        return;
      }
      const name = request.params.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const stored = await orchestrator.evidence(record.runId, ownerId, name);
      if (stored === null) {
        await reply.code(410).send({ error: "evidence_unavailable" });
        return;
      }
      await reply
        .header("content-type", stored.contentType)
        .header("cache-control", "private, no-store")
        .send(stored.body);
    },
  );

  /**
   * Intent planning, for a page that has the person's consent. The keys live
   * here; the page never sees one. The engine validates whatever comes back
   * before any of it is acted on.
   */
  /**
   * Intent proposals. The page sends the facts the engine assembled — one
   * approved requirement, the control names on the page, its headings and the
   * capabilities the engine permits — and the model policy stays here. An
   * instruction sent by a client is ignored, never passed on.
   */
  app.post("/api/intent", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, true);
    if (ownerId === null) return;
    if (!hasConsent(request.body)) {
      await reply.code(403).send({
        kind: "unavailable",
        error: "consent_required",
        reason: "Nothing is sent to a model provider without the person's own approval.",
        detail: "Nothing is sent to a model provider without the person's own approval.",
      });
      return;
    }
    const parsed = parseIntentRequest(request.body);
    if (parsed === null) {
      await reply.code(400).send({
        kind: "unavailable",
        error: "invalid_request",
        reason: "The request needs a requirement and the capabilities to choose from.",
      });
      return;
    }
    // When no shared store backs this deployment, external planning cannot be
    // enforced across instances, so it is disabled and interpretation stays
    // local. Where a store does back it, the allowance is reserved before EACH
    // provider attempt inside the chain (fallback and retries included), so the
    // number of provider requests can never exceed the owner's allowance,
    // across instances; issuing more requests cannot reset it.
    const sharedForIntent = options.sharedPlanning;
    if (sharedForIntent === undefined) {
      await reply.send(planningDisabled);
      return;
    }
    // The owner's per-request token ceiling is still applied to the call itself.
    const chain = createProviderTextChain(
      options.providers,
      { consent: true, reserveExternalCall: () => sharedForIntent.reserveCall(ownerId) },
      planningBudgets.for(ownerId),
    );
    const answer = await chain.ask({
      instruction: PROPOSAL_INSTRUCTION,
      prompt: buildIntentPrompt(parsed),
      json: true,
    });
    await reply.send(modelAnswer(answer));
  });

  /** The report assistant. Same contract, same consent, same answer shape. */
  app.route({ method: "POST", url: "/api/assistant", handler: assistant });
  app.route({ method: "POST", url: "/api/cloud/assistant", handler: assistant });

  async function assistant(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const ownerId = await require(request as never, reply as never, true);
    if (ownerId === null) return;
    if (!hasConsent(request.body)) {
      await reply.code(403).send({
        kind: "unavailable",
        error: "consent_required",
        reason: "Nothing is sent to a model provider without the person's own approval.",
        detail: "Nothing is sent to a model provider without the person's own approval.",
      });
      return;
    }
    const parsed = parseAssistantRequest(request.body);
    if (parsed === null) {
      await reply.code(400).send({
        kind: "unavailable",
        error: "invalid_request",
        reason: "The question and the records are both needed.",
      });
      return;
    }
    // Same owner, same shared allowance as /api/intent: the assistant and the
    // planner draw on one authoritative store, reserved before each provider
    // attempt, so neither route can be used to top the other back up, and
    // neither runs externally where the allowance cannot be enforced across
    // instances. A refused call falls back to the records alone.
    const sharedForAssistant = options.sharedPlanning;
    if (sharedForAssistant === undefined) {
      await reply.send(planningDisabled);
      return;
    }
    const chain = createProviderTextChain(
      options.providers,
      { consent: true, reserveExternalCall: () => sharedForAssistant.reserveCall(ownerId) },
      planningBudgets.for(ownerId),
    );
    const answer = await chain.ask({
      instruction: ASSISTANT_INSTRUCTION,
      prompt: buildAssistantPrompt(parsed),
      maxOutputTokens: 700,
      json: false,
    });
    await reply.send(modelAnswer(answer));
  }

  /**
   * Reconciliation. This is the part that must not depend on a request staying
   * open or on CPU after a response, so it is a route a scheduler calls with
   * the service's own credential, never a browser.
   */
  app.post("/api/internal/reconcile", async (request, reply) => {
    const header = request.headers.authorization;
    const presented =
      typeof header === "string" && header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
    const token = options.serviceToken;
    const byToken =
      token !== undefined &&
      token !== "" &&
      presented.length === token.length &&
      timingSafeEqual(Buffer.from(presented), Buffer.from(token));
    const machine = options.machine ?? noMachineVerifier();
    const caller = byToken ? "service-token" : await machine.verify(presented);
    if (caller === null) {
      // Neither the service's own token nor a service account this deployment
      // accepts. Nothing about the state of any run is revealed.
      log.warn("reconciliation refused a caller");
      await reply.code(401).send({ error: "reconciliation_not_authorised" });
      return;
    }
    const outcome = await orchestrator.reconcile();
    log.info("reconciliation ran", { ...outcome, caller });
    await reply.send({ ...outcome, caller });
  });

  app.get("/api/internal/runs", async (_request, reply) => {
    // For cloud verification: counts only, never anybody's data.
    const unclaimed = await orchestrator.unclaimed();
    await reply.send({ unclaimed: unclaimed.length, limits: orchestrator.limits });
  });

  void redact;
  void options.describe;
}

/** One answer shape for every model route, whichever provider answered. */
/**
 * A client-supplied identifier: absent, acceptable, or refused. Nothing is
 * repaired quietly — a malformed identifier means the caller is not the client
 * this service expects, and guessing would risk joining the wrong execution.
 */
const IDENTIFIER = /^[A-Za-z0-9_-]{8,64}$/u;

function identifier(value: unknown): string | null | "invalid" {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !IDENTIFIER.test(value)) return "invalid";
  return value;
}

function modelAnswer(
  answer:
    | { kind: "text"; text: string; provider: string; model: string }
    | { kind: "unavailable"; reason: string },
): ModelAnswer {
  return answer.kind === "text"
    ? { kind: "answer", text: answer.text, provider: answer.provider, model: answer.model }
    : { kind: "unavailable", reason: answer.reason };
}
