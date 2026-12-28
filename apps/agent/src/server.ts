import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { LaunchCapability, isLoopbackOrigin, matchesToken } from "./session.js";
import { RunService, startRunSchema } from "./run-service.js";

const here = dirname(fileURLToPath(import.meta.url));
export const WEB_DIST = resolve(here, "../../web/dist");

export interface LocalServer {
  readonly app: FastifyInstance;
  readonly capability: LaunchCapability;
  readonly runs: RunService;
}

/**
 * How a caller proves it may use this server.
 *
 * `local` is the desktop arrangement, unchanged: one capability per launch,
 * carried in the launch address, and every request must come from this
 * machine's own loopback origin.
 *
 * `token` is for a container, where there is no loopback origin to check and
 * no address bar to carry a capability: a bearer token, compared in constant
 * time, is required on every route but the health checks. A container started
 * without a token still serves health and refuses everything else, which is
 * the closed state rather than an open one.
 */
export type AccessMode =
  | { readonly kind: "local" }
  | { readonly kind: "token"; readonly token: string | undefined };

export interface ServerOptions {
  readonly port: number;
  readonly access?: AccessMode;
  /** Whether the built web page is served alongside the API. */
  readonly serveWeb?: boolean;
}

export function buildServer(input: number | ServerOptions): LocalServer {
  const options: ServerOptions = typeof input === "number" ? { port: input } : input;
  const port = options.port;
  const access: AccessMode = options.access ?? { kind: "local" };
  const capability = new LaunchCapability();
  const serviceToken = access.kind === "token" ? access.token : undefined;
  const runs = new RunService();
  const app = Fastify({ logger: false, bodyLimit: 2_000_000 });

  // When the preferred port is taken the system picks one, so the origin check
  // uses the port actually bound rather than the one asked for.
  const boundPort = (): number => {
    const address = app.server.address();
    return address !== null && typeof address === "object" ? address.port : port;
  };

  // No CORS headers at all, in either mode: the local UI is same-origin, and a
  // container's API is for a named caller holding a token, never for a page.
  app.addHook("onRequest", async (request, reply) => {
    // The launch address carries the capability, so it must never leave as a referrer.
    reply.header("referrer-policy", "no-referrer");
    const open = request.url === "/api/health" || request.url === "/healthz" || request.url === "/readyz";
    if (access.kind === "local") {
      const origin = request.headers.origin;
      if (!isLoopbackOrigin(typeof origin === "string" ? origin : undefined, boundPort())) {
        await reply.code(403).send({ error: "origin_not_allowed" });
        return;
      }
      if (request.url.startsWith("/api/") && !open) {
        const presented = request.headers["x-shipcheck-capability"];
        if (!capability.matches(typeof presented === "string" ? presented : undefined)) {
          await reply.code(401).send({ error: "capability_required" });
        }
      }
      return;
    }

    // Token mode. Health is answered for the platform's own probes; everything
    // else needs the token, and a service with no token configured refuses
    // every one of those routes rather than serving them to anyone.
    if (open) return;
    if (serviceToken === undefined) {
      await reply.code(503).send({ error: "service_not_configured" });
      return;
    }
    const header = request.headers.authorization;
    const presented = typeof header === "string" && header.startsWith("Bearer ")
      ? header.slice("Bearer ".length)
      : undefined;
    if (!matchesToken(serviceToken, presented)) {
      await reply.code(401).send({ error: "authorisation_required" });
    }
  });

  // Liveness: the process is up. Readiness: it is up and not already busy with
  // a run. Neither opens a browser, so a probe costs nothing.
  app.get("/healthz", async () => ({ status: "alive" }));
  app.get("/readyz", async (_request, reply) => {
    if (runs.busy) {
      await reply.code(503).send({ status: "busy", detail: "a run is already going" });
      return;
    }
    return { status: "ready" };
  });

  app.get("/api/health", async () => ({
    status: "ok",
    service: "shipcheck-local",
    node: process.version,
    release: "mvp",
    implemented: [
      "workspace",
      "contracts",
      "local server",
      "intake",
      "planner",
      "runner",
      "execution",
      "results",
      "assistant",
      "pdf",
    ],
    // Known limits of this build, not work in progress.
    limits: ["one run at a time", "e-commerce only", "no project is stored"],
  }));

  /** Answers only a tab that holds this launch's capability; the guard above decides. */
  app.get("/api/session", async () => ({ connected: true }));

  /** Starts the one run this machine may have going. */
  app.post("/api/run", async (request, reply) => {
    const parsed = startRunSchema.safeParse(request.body);
    if (!parsed.success) {
      await reply.code(400).send({ error: "invalid_run_request", detail: parsed.error.issues[0]?.message ?? "" });
      return;
    }
    try {
      return await runs.start(parsed.data);
    } catch (error) {
      await reply
        .code(409)
        .send({ error: "run_refused", detail: error instanceof Error ? error.message : "unknown" });
      return;
    }
  });

  /** Ordered events since the one the page last saw, with the live counts. */
  app.get("/api/run/events", async (request) => {
    const since = Number((request.query as { since?: string }).since ?? "-1");
    return runs.since(Number.isFinite(since) ? since : -1);
  });

  app.post("/api/run/control", async (request, reply) => {
    const action = (request.body as { action?: string } | undefined)?.action;
    if (action !== "pause" && action !== "resume" && action !== "cancel") {
      await reply.code(400).send({ error: "unknown_action" });
      return;
    }
    try {
      return { progress: runs.control(action) };
    } catch (error) {
      await reply
        .code(409)
        .send({ error: "no_run", detail: error instanceof Error ? error.message : "unknown" });
      return;
    }
  });

  if (options.serveWeb !== false) {
    app.register(fastifyStatic, { root: WEB_DIST, wildcard: false });
  }

  app.setNotFoundHandler(async (request, reply) => {
    // A missing script answered with the page would fail in a confusing way.
    if (request.url.startsWith("/api/") || request.url.startsWith("/assets/")) {
      await reply.code(404).send({ error: "unknown_endpoint" });
      return;
    }
    if (options.serveWeb === false) {
      await reply.code(404).send({ error: "unknown_endpoint" });
      return;
    }
    await reply.sendFile("index.html");
  });

  return { app, capability, runs };
}
