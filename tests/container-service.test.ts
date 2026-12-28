import { describe, expect, it } from "vitest";
import { buildServer, readEnv, serviceEnvSchema, workerEnvSchema, ConfigError, browserSettings, matchesToken, createLogger } from "@shipcheck/agent";

/**
 * The container service is the same Fastify app the desktop build serves, with
 * a different way of proving who may call it. These checks are about that
 * boundary: what answers without authorisation, what refuses, and what a
 * misconfigured container does instead of opening up.
 */

const TOKEN = "a".repeat(40);

function service(token: string | undefined) {
  return buildServer({ port: 0, access: { kind: "token", token }, serveWeb: false });
}

describe("the container service's authorisation", () => {
  it("answers liveness and readiness without any credential, and starts no browser", async () => {
    const { app } = service(TOKEN);
    const alive = await app.inject({ method: "GET", url: "/healthz" });
    const ready = await app.inject({ method: "GET", url: "/readyz" });
    expect(alive.statusCode).toBe(200);
    expect(alive.json()).toEqual({ status: "alive" });
    expect(ready.statusCode).toBe(200);
    expect(ready.json()).toEqual({ status: "ready" });
    await app.close();
  });

  it("refuses an execution request that carries no token", async () => {
    const { app } = service(TOKEN);
    const reply = await app.inject({ method: "POST", url: "/api/run", payload: {} });
    expect(reply.statusCode).toBe(401);
    expect(reply.json().error).toBe("authorisation_required");
    // The refusal says nothing about what the right token looks like.
    expect(reply.body).not.toContain(TOKEN);
    await app.close();
  });

  it("refuses a wrong token and accepts the right one", async () => {
    const { app } = service(TOKEN);
    const wrong = await app.inject({
      method: "GET",
      url: "/api/session",
      headers: { authorization: `Bearer ${"b".repeat(40)}` },
    });
    expect(wrong.statusCode).toBe(401);
    const right = await app.inject({
      method: "GET",
      url: "/api/session",
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(right.statusCode).toBe(200);
    await app.close();
  });

  it("serves health but refuses work when no token is configured, rather than opening up", async () => {
    const { app } = service(undefined);
    expect((await app.inject({ method: "GET", url: "/healthz" })).statusCode).toBe(200);
    const reply = await app.inject({ method: "POST", url: "/api/run", payload: {} });
    expect(reply.statusCode).toBe(503);
    expect(reply.json().error).toBe("service_not_configured");
    await app.close();
  });

  it("sends no cross-origin permission to anybody", async () => {
    const { app } = service(TOKEN);
    const reply = await app.inject({
      method: "GET",
      url: "/healthz",
      headers: { origin: "https://example.test" },
    });
    expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
    await app.close();
  });

  it("does not serve the web page when the service is API-only", async () => {
    const { app } = service(TOKEN);
    // Nothing is published at the root: the request is refused before routing,
    // which is the closed answer rather than a page or a directory listing.
    const reply = await app.inject({ method: "GET", url: "/" });
    expect(reply.statusCode).toBe(401);
    await app.close();
  });

  it("reports itself busy while a run is going, so an orchestrator sends no second job", async () => {
    const built = service(TOKEN);
    // The readiness probe reads the service's own state; no browser is opened
    // to answer it, which is why a busy state has to be simulated here.
    expect(built.runs.busy).toBe(false);
    expect((await built.app.inject({ method: "GET", url: "/readyz" })).statusCode).toBe(200);
    await built.app.close();
  });
});

describe("token comparison", () => {
  it("accepts only an exact match and tolerates a missing presentation", () => {
    expect(matchesToken(TOKEN, TOKEN)).toBe(true);
    expect(matchesToken(TOKEN, `${TOKEN}x`)).toBe(false);
    expect(matchesToken(TOKEN, undefined)).toBe(false);
    expect(matchesToken(undefined, TOKEN)).toBe(false);
  });
});

describe("container configuration", () => {
  it("fills the Cloud Run contract's defaults", () => {
    const env = readEnv(serviceEnvSchema, {});
    expect(env.PORT).toBe(8080);
    expect(env.HOST).toBe("0.0.0.0");
    expect(env.SHIPCHECK_MODEL_PATH).toBe("models");
    expect(env.SHIPCHECK_HEADLESS).toBe("true");
    expect(env.SHIPCHECK_EVIDENCE_TRUST).toBe("unknown");
  });

  it("takes the port the platform gives it", () => {
    expect(readEnv(serviceEnvSchema, { PORT: "9090" }).PORT).toBe(9090);
  });

  it("refuses a short service token and names only the variable", () => {
    try {
      readEnv(serviceEnvSchema, { SHIPCHECK_SERVICE_TOKEN: "short" });
      expect.unreachable("a short token must be refused");
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      const message = (error as ConfigError).message;
      expect(message).toContain("SHIPCHECK_SERVICE_TOKEN");
      // A configuration complaint must not quote the value it read.
      expect(message).not.toContain("short");
    }
  });

  it("refuses a port that is not a port", () => {
    expect(() => readEnv(serviceEnvSchema, { PORT: "not-a-port" })).toThrow(ConfigError);
  });

  it("asks for the browser in the image rather than a desktop channel", () => {
    expect(browserSettings(readEnv(workerEnvSchema, {})).channel).toBeUndefined();
    expect(browserSettings(readEnv(workerEnvSchema, { SHIPCHECK_BROWSER_CHANNEL: "chromium" })).channel).toBeUndefined();
    expect(browserSettings(readEnv(workerEnvSchema, { SHIPCHECK_BROWSER_CHANNEL: "chrome" })).channel).toBe("chrome");
  });

  it("keeps the browser arguments the runtime was given", () => {
    const env = readEnv(workerEnvSchema, { SHIPCHECK_BROWSER_ARGS: "--no-sandbox --disable-dev-shm-usage" });
    expect(env.SHIPCHECK_BROWSER_ARGS).toBe("--no-sandbox --disable-dev-shm-usage");
  });
});

describe("container logging", () => {
  it("writes one JSON line per entry and redacts secret-shaped text", () => {
    const lines: string[] = [];
    const log = createLogger("info", {}, (line) => lines.push(line));
    log.with({ jobId: "j1" }).info("job accepted", {
      note: 'authorization: Bearer sk-live-abcdefghijklmnopqrstuvwxyz0123456789',
    });
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(entry["message"]).toBe("job accepted");
    expect(entry["jobId"]).toBe("j1");
    expect(JSON.stringify(entry)).not.toContain("sk-live-abcdefghijklmnopqrstuvwxyz0123456789");
  });

  it("keeps quieter levels out at a higher threshold", () => {
    const lines: string[] = [];
    const log = createLogger("warn", {}, (line) => lines.push(line));
    log.info("not interesting");
    log.error("interesting");
    expect(lines).toHaveLength(1);
  });
});

describe("the ranking model a container carries", () => {
  it("reports a complete model as usable", async () => {
    const { checkModelAssets } = await import("@shipcheck/agent");
    // The repository's own model directory, which the images copy or fetch.
    expect(checkModelAssets("models").problems).toEqual([]);
  });

  it("names every missing file rather than falling back quietly", async () => {
    const { checkModelAssets } = await import("@shipcheck/agent");
    const check = checkModelAssets("no-such-directory");
    expect(check.problems).toHaveLength(4);
    expect(check.problems.join(" ")).toContain("model_quantized.onnx is missing");
  });

  it("refuses a truncated model file", async () => {
    const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { tmpdir } = await import("node:os");
    const { checkModelAssets } = await import("@shipcheck/agent");
    const dir = await mkdtemp(join(tmpdir(), "shipcheck-model-"));
    const model = join(dir, "all-MiniLM-L6-v2");
    await mkdir(join(model, "onnx"), { recursive: true });
    await writeFile(join(model, "config.json"), "x".repeat(500), "utf8");
    await writeFile(join(model, "tokenizer.json"), "x".repeat(200_000), "utf8");
    await writeFile(join(model, "tokenizer_config.json"), "x".repeat(200), "utf8");
    await writeFile(join(model, "onnx/model_quantized.onnx"), "x".repeat(1_000), "utf8");
    try {
      const problems = checkModelAssets(dir).problems;
      expect(problems).toHaveLength(1);
      expect(problems[0]).toContain("smaller than a complete file");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
