import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import fastifyStatic from "@fastify/static";
import { LaunchCapability, isLoopbackOrigin } from "./session.js";

const here = dirname(fileURLToPath(import.meta.url));
export const WEB_DIST = resolve(here, "../../web/dist");

export interface LocalServer {
  readonly app: FastifyInstance;
  readonly capability: LaunchCapability;
}

export function buildServer(port: number): LocalServer {
  const capability = new LaunchCapability();
  const app = Fastify({ logger: false });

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
    sprint: "01",
    implemented: ["workspace", "contracts", "local server"],
    pending: ["intake", "planner", "runner", "results", "assistant", "pdf"],
  }));

  app.register(fastifyStatic, { root: WEB_DIST, wildcard: false });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith("/api/")) {
      await reply.code(404).send({ error: "unknown_endpoint" });
      return;
    }
    await reply.sendFile("index.html");
  });

  return { app, capability };
}
