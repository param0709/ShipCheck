import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { LaunchCapability, isLoopbackOrigin } from "./session.js";
import { RunService, startRunSchema } from "./run-service.js";

const here = dirname(fileURLToPath(import.meta.url));
export const WEB_DIST = resolve(here, "../../web/dist");

export interface LocalServer {
  readonly app: FastifyInstance;
  readonly capability: LaunchCapability;
  readonly runs: RunService;
}

export function buildServer(port: number): LocalServer {
  const capability = new LaunchCapability();
  const runs = new RunService();
  const app = Fastify({ logger: false, bodyLimit: 2_000_000 });

  // No CORS headers at all: the local UI is same-origin, and nothing else may call in.
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (!isLoopbackOrigin(typeof origin === "string" ? origin : undefined, port)) {
      await reply.code(403).send({ error: "origin_not_allowed" });
      return;
    }
    if (request.url.startsWith("/api/") && request.url !== "/api/health") {
      const presented = request.headers["x-shipcheck-capability"];
      if (!capability.matches(typeof presented === "string" ? presented : undefined)) {
        await reply.code(401).send({ error: "capability_required" });
      }
    }
  });

  app.get("/api/health", async () => ({
    status: "ok",
    node: process.version,
    sprint: "07",
    implemented: ["workspace", "contracts", "local server", "intake", "planner", "runner", "execution"],
    pending: ["results", "assistant", "pdf"],
  }));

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

  app.register(fastifyStatic, { root: WEB_DIST, wildcard: false });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      await reply.code(404).send({ error: "unknown_endpoint" });
      return;
    }
    await reply.sendFile("index.html");
  });

  return { app, capability, runs };
}
