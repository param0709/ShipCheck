/**
 * Verifies a built ShipCheck image from inside it.
 *
 * Cloud Build mounts this file into the image it has just built and runs it
 * with `service` or `worker`. Everything here is about the image itself: that
 * the production modules import, that the model is complete and really embeds,
 * that the backend starts and answers, that Chromium starts under its own
 * sandbox as the unprivileged user, that a page can actually be driven, and
 * that nothing is left behind afterwards.
 *
 * What it cannot check is named at the end and belongs to the first
 * deployment: the service's own identity, Firestore and bucket access, and
 * whether Cloud Run's own sandbox permits Chromium's.
 */
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";

const target = process.argv[2];
if (target !== "service" && target !== "worker") {
  console.error("usage: node image-verify.mjs service|worker");
  process.exit(64);
}

const results = [];
let failed = 0;

async function check(name, run) {
  const started = Date.now();
  try {
    const detail = await run();
    results.push({ name, ok: true, ms: Date.now() - started, detail: detail ?? "" });
  } catch (error) {
    failed += 1;
    results.push({
      name,
      ok: false,
      ms: Date.now() - started,
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

function listProfiles() {
  const base = process.env["SHIPCHECK_TMPDIR"] ?? tmpdir();
  try {
    return readdirSync(base).filter((entry) => entry.startsWith("shipcheck-"));
  } catch {
    return [];
  }
}

await check("production modules import", async () => {
  const names =
    target === "service"
      ? ["container-config.js", "server.js", "run-service.js", "cloud/wiring.js", "cloud/routes.js", "cloud/orchestrator.js"]
      : ["container-config.js", "worker.js", "worker-io.js", "playwright-adapter.js", "cloud/cloud-worker.js", "cloud/wiring.js"];
  for (const name of names) {
    await import(`/app/apps/agent/dist/${name}`);
  }
  return names.join(", ");
});

await check("the model files are complete", async () => {
  const { checkModelAssets } = await import("/app/apps/agent/dist/model-assets.js");
  const { path, problems } = checkModelAssets("/app/models");
  if (problems.length > 0) throw new Error(`${path}: ${problems.join(" ")}`);
  return path;
});

await check("semantic embedding really runs", async () => {
  const { createRanker } = await import("/app/packages/intelligence/dist/index.js");
  const ranker = await createRanker({ modelPath: "/app/models" });
  if (ranker.mode !== "semantic") {
    await ranker.dispose();
    throw new Error(`the ranker came up in ${ranker.mode} mode, not semantic`);
  }
  const ranked = await ranker.rank(
    "add the item to the basket",
    [
      { id: "a", text: "Add to cart" },
      { id: "b", text: "Privacy policy" },
    ],
    (candidate) => candidate.text,
  );
  await ranker.dispose();
  const best = ranked[0];
  if (best?.item.id !== "a") throw new Error(`the nearest control was ${String(best?.item.id)}, not the cart control`);
  return `nearest "Add to cart" at ${best.score.toFixed(3)}`;
});

if (target === "service") {
  await check("the backend starts and answers", async () => {
    const child = spawn("node", ["/app/apps/agent/dist/serve-container.js"], {
      env: {
        ...process.env,
        PORT: "8080",
        SHIPCHECK_SERVICE_TOKEN: "image-verification-token-not-a-secret",
        SHIPCHECK_LOG_LEVEL: "error",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    try {
      let health = null;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (child.exitCode !== null) throw new Error(`the service exited with ${String(child.exitCode)}: ${output}`);
        try {
          const response = await fetch("http://127.0.0.1:8080/api/health");
          if (response.ok) {
            health = await response.json();
            break;
          }
        } catch {
          /* not listening yet */
        }
      }
      if (health === null) throw new Error(`no answer from /api/health: ${output}`);
      if (health.status !== "ok") throw new Error(`health said ${JSON.stringify(health)}`);
      const ready = await fetch("http://127.0.0.1:8080/readyz");
      if (!ready.ok) throw new Error(`/readyz answered ${String(ready.status)}`);
      // An unauthenticated call to a real route must be refused.
      const guarded = await fetch("http://127.0.0.1:8080/api/internal/runs");
      if (guarded.status !== 401) throw new Error(`/api/internal/runs answered ${String(guarded.status)}, not 401`);
      return `${String(health.service)} / ${String(health.runtime)}, ready and guarded`;
    } finally {
      child.kill("SIGTERM");
      await new Promise((resolve) => setTimeout(resolve, 500));
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  });
}

if (target === "worker") {
  await check("the production adapter starts Chromium with its own sandbox", async () => {
    if (process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] === "true") {
      throw new Error("SHIPCHECK_ALLOW_UNSANDBOXED is set in this image, which would defeat the check");
    }
    const before = listProfiles().length;
    const { PlaywrightAdapter } = await import("/app/apps/agent/dist/playwright-adapter.js");
    const page = `data:text/html,${encodeURIComponent(
      '<!doctype html><title>image check</title><h1>Harbour</h1><button type="button">Add to cart</button><p>US$12.50</p>',
    )}`;
    const adapter = new PlaywrightAdapter({ approvedOrigin: page, allowedActions: ["observe"] });
    let summary = "";
    try {
      await adapter.open(page, "desktop");
      if (adapter.sandboxed !== true) throw new Error("the browser started without its own sandbox");
      const observation = await adapter.observe();
      const controls = observation.controls?.length ?? 0;
      if (controls < 1) throw new Error("the page was opened but nothing on it could be read");
      summary = `sandboxed, ${String(controls)} controls read`;
    } finally {
      await adapter.close();
    }
    // Resource cleanup: the browser profile the run used is gone.
    const after = listProfiles().length;
    if (after > before) throw new Error(`${String(after - before)} browser profile directories were left behind`);
    return summary;
  });

  await check("the worker refuses a job with no run and no input", async () => {
    const child = spawn("node", ["/app/apps/agent/dist/worker-main.js"], {
      env: { ...process.env, SHIPCHECK_LOG_LEVEL: "error" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const code = await new Promise((resolve) => child.on("exit", (value) => resolve(value ?? -1)));
    if (code === 0) throw new Error("the worker exited 0 with nothing to do");
    return `exited ${String(code)}`;
  });
}

for (const result of results) {
  console.log(`${result.ok ? "ok  " : "FAIL"} ${result.name} (${String(result.ms)} ms) ${result.detail}`);
}
console.log(
  "not checked here, and only a deployment can: the service account's own identity, " +
    "Firestore and bucket access, and whether Cloud Run's sandbox permits Chromium's.",
);
process.exit(failed === 0 ? 0 : 1);
