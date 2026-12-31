import { existsSync } from "node:fs";

import { buildServer, WEB_DIST } from "./server.js";
import { readEnv, serviceEnvSchema, ConfigError } from "./container-config.js";
import { createLogger } from "./logging.js";
import { checkModelAssets } from "./model-assets.js";
import { buildCloudServices } from "./cloud/wiring.js";
import { Orchestrator } from "./cloud/orchestrator.js";
import { parseAuthorisedOrigins } from "./cloud/destination.js";
import { parseTesters } from "./cloud/page-context.js";
import {
  googleIdentityVerifier,
  inviteCodeVerifier,
  noIdentityVerifier,
  type IdentityVerifier,
  machineVerifier,
  noMachineVerifier,
} from "./cloud/identity.js";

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

  // Durable orchestration. A deployment with a project gets Firestore, the
  // private bucket and the Cloud Run Jobs dispatcher; one without them keeps
  // runs in memory and can dispatch nothing, which it says plainly rather
  // than quietly running a browser in this process.
  const services = await buildCloudServices(env, log);
  // Who this deployment may test. Closed until its own network isolation has
  // been verified; the authorised origins are how it is verified meanwhile.
  const policy = {
    externalExecutionEnabled: env.SHIPCHECK_EXTERNAL_EXECUTION_ENABLED,
    authorisedOrigins: parseAuthorisedOrigins(env.SHIPCHECK_AUTHORISED_ORIGINS),
    pageContext: { mode: env.SHIPCHECK_AI_PAGE_CONTEXT, testers: parseTesters(env.SHIPCHECK_AI_PAGE_CONTEXT_TESTERS) },
  };
  if (!policy.externalExecutionEnabled) {
    log.warn("external execution is disabled on this deployment", {
      authorisedOrigins: policy.authorisedOrigins.length,
    });
  }
  const orchestrator = new Orchestrator({
    policy,
    runs: services.runs,
    evidence: services.evidence,
    dispatcher: services.dispatcher,
    log,
    limits: {
      maxActiveRuns: env.SHIPCHECK_MAX_ACTIVE_RUNS,
      maxActiveRunsPerUser: env.SHIPCHECK_MAX_ACTIVE_RUNS_PER_USER,
      runDeadlineMs: env.SHIPCHECK_RUN_DEADLINE_MINUTES * 60 * 1000,
    },
  });

  const identity = identityFor(env);
  if (env.SHIPCHECK_SESSION_SECRET === undefined) {
    log.warn("no session secret is configured, so no browser can sign in to this service");
  }

  const { app, runs } = buildServer({
    port: env.PORT,
    access: { kind: "token", token: env.SHIPCHECK_SERVICE_TOKEN },
    serveWeb: served,
    cloud: {
      orchestrator,
      identity,
      sessions: services.sessions,
      ...(env.SHIPCHECK_SIGNIN_URL === undefined
        ? {}
        : { signInUrl: env.SHIPCHECK_SIGNIN_URL }),
      sessionSecret: env.SHIPCHECK_SESSION_SECRET,
      sessionHours: env.SHIPCHECK_SESSION_HOURS,
      cookieSecure: env.SHIPCHECK_COOKIE_SECURE !== "false",
      log,
      // Reconciliation: a scheduler's own identity token, verified here, or
      // the service token for an operator who holds it.
      machine:
        env.SHIPCHECK_RECONCILER_ACCOUNTS === ""
          ? noMachineVerifier()
          : machineVerifier({
              audience: env.SHIPCHECK_RECONCILE_AUDIENCE ?? env.SHIPCHECK_IDENTITY_AUDIENCE ?? "",
              allowed: env.SHIPCHECK_RECONCILER_ACCOUNTS.split(","),
            }),
      serviceToken: env.SHIPCHECK_SERVICE_TOKEN,
      sharedPlanning: services.sharedPlanning,
      providers: {
        geminiKey: process.env["GEMINI_API_KEY"] ?? "",
        ...(process.env["GEMINI_MODEL"] === undefined ? {} : { geminiModel: process.env["GEMINI_MODEL"] }),
        groqKey: process.env["GROQ_API_KEY"] ?? "",
        ...(process.env["GROQ_MODEL"] === undefined ? {} : { groqModel: process.env["GROQ_MODEL"] }),
      },
      describe: () => services.describe(),
    },
    health: () => ({
      status: "ok",
      service: "shipcheck-cloud",
      runtime: "cloud",
      node: process.version,
      // What this deployment can really do, and where it really keeps things.
      implemented: [
        "workspace",
        "intake",
        "planner",
        "approval",
        "cloud execution",
        "durable progress",
        "results",
        "assistant",
        "pdf",
      ],
      execution: {
        engine: "cloud run job",
        ranking: "local MiniLM, offline",
        providers: hasAnyProviderKey() ? "configured, used only with consent" : "none configured",
        browserInThisProcess: false,
      },
      storage: services.describe(),
      signIn: identity.describe(),
      externalExecution: policy.externalExecutionEnabled
        ? "enabled"
        : `disabled — ${String(policy.authorisedOrigins.length)} authorised origin(s)`,
      limits: [
        `${String(env.SHIPCHECK_MAX_ACTIVE_RUNS)} run at a time across this deployment`,
        "publicly reachable http and https sites only",
        "screenshots are withheld unless a capture policy allows them",
      ],
    }),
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

/** How a person proves who they are in this deployment. Closed by default. */
function identityFor(env: {
  readonly SHIPCHECK_SIGNIN_MODE: "none" | "google" | "invite";
  readonly SHIPCHECK_IDENTITY_AUDIENCE?: string | undefined;
  readonly SHIPCHECK_INVITE_DIGESTS: string;
}): IdentityVerifier {
  if (env.SHIPCHECK_SIGNIN_MODE === "google" && env.SHIPCHECK_IDENTITY_AUDIENCE !== undefined) {
    return googleIdentityVerifier({ audience: env.SHIPCHECK_IDENTITY_AUDIENCE });
  }
  if (env.SHIPCHECK_SIGNIN_MODE === "invite") {
    return inviteCodeVerifier(env.SHIPCHECK_INVITE_DIGESTS.split(",").map((part) => part.trim()));
  }
  return noIdentityVerifier();
}

function hasAnyProviderKey(): boolean {
  return (process.env["GEMINI_API_KEY"] ?? "") !== "" || (process.env["GROQ_API_KEY"] ?? "") !== "";
}
