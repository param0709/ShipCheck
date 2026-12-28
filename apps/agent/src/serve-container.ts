import { existsSync } from "node:fs";

import { buildServer, WEB_DIST } from "./server.js";
import { readEnv, serviceEnvSchema, ConfigError } from "./container-config.js";
import { createLogger } from "./logging.js";
import { checkModelAssets } from "./model-assets.js";

/**
 * The HTTP entrypoint for a container: the same API the desktop build serves,
 * bound to every interface inside the container on the port the platform asks
 * for, with a bearer token in place of the desktop's launch capability.
 *
 * It opens no desktop browser, needs no graphical environment, answers the
 * platform's liveness and readiness probes without touching Chromium, and
 * shuts down when it is asked to: new work is refused, anything running is
 * cancelled, and Chromium is closed before the process leaves.
 */
async function main(): Promise<void> {
  let env;
  try {
    env = readEnv(serviceEnvSchema, process.env);
  } catch (error) {
    // A configuration problem is reported by name, never by value, and the
    // process stops rather than serving something half-configured.
    process.stderr.write(`${error instanceof ConfigError ? error.message : String(error)}\n`);
    process.exit(78); // EX_CONFIG
  }

  const log = createLogger(env.LOG_LEVEL, { component: "service" });

  // A container carries the ranking model inside its image, so a missing or
  // truncated model is a misconfigured container, not a degraded one. It stops
  // here rather than ranking by keyword and reporting results as though a
  // model had been used.
  const model = checkModelAssets(env.SHIPCHECK_MODEL_PATH);
  if (model.problems.length > 0) {
    log.error("the ranking model is not usable", {
      modelPath: env.SHIPCHECK_MODEL_PATH,
      problems: model.problems,
    });
    process.exit(78); // EX_CONFIG
  }

  const served = existsSync(WEB_DIST);
  const { app, runs } = buildServer({
    port: env.PORT,
    access: { kind: "token", token: env.SHIPCHECK_SERVICE_TOKEN },
    serveWeb: served,
  });

  await app.listen({ port: env.PORT, host: env.HOST });
  log.info("service listening", {
    port: env.PORT,
    host: env.HOST,
    web: served,
    // Whether a token is set, never the token itself.
    authorised: env.SHIPCHECK_SERVICE_TOKEN !== undefined,
    modelPath: env.SHIPCHECK_MODEL_PATH,
    evidenceTrust: env.SHIPCHECK_EVIDENCE_TRUST,
  });
  if (env.SHIPCHECK_SERVICE_TOKEN === undefined) {
    log.warn("no service token is configured, so every route but the health checks is refused");
  }

  let closing = false;
  const shutdown = (signal: string): void => {
    if (closing) return;
    closing = true;
    log.info("shutting down", { signal });
    const started = Date.now();
    void (async () => {
      try {
        // Stop taking work first, then end what is running and close Chromium.
        await app.close();
        await runs.stop();
      } catch (error) {
        log.error("shutdown did not finish cleanly", { detail: error });
      } finally {
        log.info("stopped", { ms: Date.now() - started });
        process.exit(0);
      }
    })();
  };
  process.on("SIGTERM", () => {
    shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    shutdown("SIGINT");
  });
}

await main();
