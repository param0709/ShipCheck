import type { FastifyInstance } from "fastify";

import { redact } from "@shipcheck/core";
import { createProviderTextChain, type ProviderChainConfig } from "@shipcheck/intelligence";

import type { Logger } from "../logging.js";
import {
  CSRF_COOKIE,
  CSRF_HEADER,
  SESSION_COOKIE,
  cookieHeader,
  newSession,
  readCookie,
  signSession,
  verifySession,
  type IdentityVerifier,
} from "./identity.js";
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
  readonly sessionSecret: string | undefined;
  readonly sessionHours: number;
  readonly cookieSecure: boolean;
  readonly log: Logger;
  /** Provider keys, used only with the person's explicit consent. */
  readonly providers: ProviderChainConfig;
  /** What the health endpoint should say about this deployment. */
  readonly describe: () => Record<string, unknown>;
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
    hasReport: record.result !== null,
  };
}

export function registerCloudRoutes(app: FastifyInstance, options: CloudRouteOptions): void {
  const { orchestrator, log } = options;
  const lifetimeMs = options.sessionHours * 60 * 60 * 1000;

  /** The session on this request, or null. Never trusts a header alone. */
  const sessionOf = (cookieHeaderValue: string | undefined) => {
    if (options.sessionSecret === undefined) return null;
    return verifySession(options.sessionSecret, readCookie(cookieHeaderValue, SESSION_COOKIE));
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

  app.delete("/api/auth/session", async (_request, reply) => {
    await reply
      .header("set-cookie", [
        cookieHeader(SESSION_COOKIE, "", { maxAgeSeconds: 0, httpOnly: true, secure: options.cookieSecure }),
        cookieHeader(CSRF_COOKIE, "", { maxAgeSeconds: 0, httpOnly: false, secure: options.cookieSecure }),
      ])
      .send({ signedIn: false });
  });

  app.get("/api/auth/me", async (request, reply) => {
    const session = sessionOf(request.headers.cookie);
    if (session === null) {
      await reply.code(401).send({ error: "sign_in_required", signIn: options.identity.describe() });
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
    const session = sessionOf(request.headers["cookie"] as string | undefined);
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
    const body = request.body as { run?: unknown; idempotencyKey?: unknown } | undefined;
    const outcome = await orchestrator.submit({
      ownerId,
      ...(typeof body?.idempotencyKey === "string" ? { idempotencyKey: body.idempotencyKey } : {}),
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
        gap: firstSequence !== null && since >= 0 && firstSequence > since + 1,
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
  app.post("/api/intent", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, true);
    if (ownerId === null) return;
    const body = request.body as
      | { instruction?: unknown; prompt?: unknown; consent?: unknown }
      | undefined;
    if (typeof body?.instruction !== "string" || typeof body.prompt !== "string") {
      await reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (body.instruction.length + body.prompt.length > 12_000) {
      await reply.code(413).send({ error: "request_too_large" });
      return;
    }
    if (body.consent !== true) {
      await reply.code(403).send({
        error: "consent_required",
        detail: "Nothing is sent to a model provider without the person's own approval.",
      });
      return;
    }
    const chain = createProviderTextChain(options.providers, { consent: true });
    const reply_ = await chain.ask({ instruction: body.instruction, prompt: body.prompt, json: true });
    if (reply_.kind === "text") return { text: reply_.text, provider: reply_.provider, model: reply_.model };
    return { text: null, unavailable: reply_.reason };
  });

  /**
   * The assistant. It answers from the records the page sends and nothing else,
   * and when no provider answers it says so rather than inventing anything.
   */
  app.post("/api/assistant", async (request, reply) => {
    const ownerId = await require(request as never, reply as never, true);
    if (ownerId === null) return;
    const body = request.body as { question?: unknown; records?: unknown; consent?: unknown } | undefined;
    if (typeof body?.question !== "string" || typeof body.records !== "string") {
      await reply.code(400).send({ error: "invalid_request" });
      return;
    }
    if (body.question.length > 2_000 || body.records.length > 12_000) {
      await reply.code(413).send({ error: "request_too_large" });
      return;
    }
    if (body.consent !== true) {
      await reply.code(403).send({ error: "consent_required" });
      return;
    }
    const chain = createProviderTextChain(options.providers, { consent: true });
    const answer = await chain.ask({
      instruction: ASSISTANT_INSTRUCTION,
      prompt: [
        "=== PROJECT RECORDS ===",
        body.records,
        "=== END OF RECORDS ===",
        "",
        `Question: ${body.question}`,
      ].join("\n"),
      maxOutputTokens: 700,
      json: false,
    });
    if (answer.kind === "text") {
      return { text: answer.text, provider: answer.provider, model: answer.model };
    }
    return { text: null, unavailable: answer.reason };
  });

  /**
   * Reconciliation. This is the part that must not depend on a request staying
   * open or on CPU after a response, so it is a route a scheduler calls with
   * the service's own credential, never a browser.
   */
  app.post("/api/internal/reconcile", async (_request, reply) => {
    const outcome = await orchestrator.reconcile();
    log.info("reconciliation ran", outcome);
    await reply.send(outcome);
  });

  app.get("/api/internal/runs", async (_request, reply) => {
    // For cloud verification: counts only, never anybody's data.
    const unclaimed = await orchestrator.unclaimed();
    await reply.send({ unclaimed: unclaimed.length, limits: orchestrator.limits });
  });

  void redact;
  void options.describe;
}

const ASSISTANT_INSTRUCTION = [
  "You are ShipCheck's reporting assistant.",
  "Answer only from the project records given to you, and say plainly when the records do not say.",
  "Never give a go or no-go verdict, and never say whether something is ready to ship.",
  "Never offer to change anything, run anything or fix anything: you can only explain what is in the records.",
  "Write in plain British English, in short paragraphs. Use the identifiers from the records.",
  "Write plain text only: no Markdown, no asterisks, no headings, no bullet characters and no tables.",
].join(" ");
