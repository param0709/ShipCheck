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
import { createRequire } from "node:module";

/**
 * Where the application lives. In the image that is `/app`; run against a
 * built checkout it is the repository root, so the same checks can be made
 * here as well as in Cloud Build.
 */
const ROOT = process.env["SHIPCHECK_IMAGE_ROOT"] ?? "/app";
const at = (path) => new URL(`file://${ROOT}/${path}`).href;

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
    await import(at(`apps/agent/dist/${name}`));
  }
  return names.join(", ");
});

await check("the production Google Cloud SDKs are installed", async () => {
  // `npm ci --omit=dev` must carry these: without them a cloud deployment
  // would fail at the first Firestore call, long after it looked healthy.
  // Resolve the module itself: @google-cloud/storage does not expose its own
  // package.json through `exports`, so asking for that file is not a test of
  // whether the package is installed.
  const require_ = createRequire(`${ROOT}/package.json`);
  const found = [];
  for (const name of ["@google-cloud/firestore", "@google-cloud/storage", "google-auth-library"]) {
    found.push(`${name} at ${require_.resolve(name).replace(`${ROOT}/`, "")}`);
  }
  // And they really load, not merely resolve.
  await import(at("apps/agent/dist/cloud/firestore-store.js"));
  await import(at("apps/agent/dist/cloud/storage-store.js"));
  return found.join(", ");
});

await check("an incomplete cloud configuration is refused, never served from memory", async () => {
  const { buildCloudServices, MisconfiguredCloud } = await import(at("apps/agent/dist/cloud/wiring.js"));
  try {
    // A project, but no bucket: a deployment that would otherwise have kept
    // every screenshot and report in RAM and lost them on the next request.
    await buildCloudServices(
      { SHIPCHECK_GCP_PROJECT: "a-project", SHIPCHECK_STORAGE_BUCKET: "" },
      { info() {}, warn() {}, error() {}, child: () => ({ info() {}, warn() {}, error() {} }) },
    );
  } catch (error) {
    if (error instanceof MisconfiguredCloud || /bucket/i.test(String(error))) {
      return "refused, with the missing setting named";
    }
    throw error;
  }
  throw new Error("an incomplete cloud configuration was accepted");
});

await check("the model files are complete", async () => {
  const { checkModelAssets } = await import(at("apps/agent/dist/model-assets.js"));
  const { path, problems } = checkModelAssets(`${ROOT}/models`);
  if (problems.length > 0) throw new Error(`${path}: ${problems.join(" ")}`);
  return path;
});

await check("semantic embedding really runs", async () => {
  const { createRanker } = await import(at("packages/intelligence/dist/index.js"));
  const ranker = await createRanker({ modelPath: `${ROOT}/models` });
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
    const child = spawn("node", [`${ROOT}/apps/agent/dist/serve-container.js`], {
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
  await check("Chromium starts under its own sandbox, as the unprivileged user", async () => {
    if (process.env["SHIPCHECK_ALLOW_UNSANDBOXED"] === "true") {
      throw new Error("SHIPCHECK_ALLOW_UNSANDBOXED is set in this image, which would defeat the check");
    }
    const { browserArguments } = await import(at("apps/agent/dist/playwright-adapter.js"));
    const chosen = browserArguments(process.env["SHIPCHECK_BROWSER_ARGS"] ?? "", false);
    if (chosen.refusal !== null) throw new Error(chosen.refusal);
    if (chosen.sandbox !== true) throw new Error("this image is configured to run without the sandbox");

    // The same launch the production adapter makes, with the same options, so
    // that what starts here is what starts in a run. The page's content is set
    // in the browser rather than navigated to, because the destination policy
    // refuses every address a build container could serve — which is itself
    // checked below.
    const require_ = createRequire(`${ROOT}/package.json`);
    const { chromium } = require_("playwright");
    let browser;
    try {
      browser = await chromium.launch({
        ...(process.env["SHIPCHECK_BROWSER_CHANNEL"] === undefined
          ? {}
          : { channel: process.env["SHIPCHECK_BROWSER_CHANNEL"] }),
        headless: true,
        chromiumSandbox: true,
        ...(chosen.args.length === 0 ? {} : { args: [...chosen.args] }),
      });
    } catch (error) {
      // Two different failures, and they must not be confused. Measured:
      // under Docker's default seccomp profile Chromium cannot launch at all,
      // because its zygote needs clone/unshare for a user namespace; with
      // seccomp=unconfined the same image launches sandboxed. So a failure
      // here is about the container this check runs in at least as often as
      // it is about the image.
      throw new Error(
        `Chromium would not launch with its own sandbox: ${
          error instanceof Error ? error.message.split("\n")[0] : String(error)
        }. If this container has Docker's default seccomp profile, that is the cause — ` +
          "run the verification container with --security-opt seccomp=unconfined. " +
          "Do not answer this by disabling the browser's sandbox in the image.",
      );
    }
    try {
      const page = await browser.newPage();
      await page.setContent("<!doctype html><h1>Harbour</h1><button type=button>Add to cart</button>");
      const label = await page.textContent("button");
      if (label?.trim() !== "Add to cart") throw new Error("the page rendered but could not be read");
      return `${String(browser.version())}, sandboxed, running as uid ${String(process.getuid?.() ?? -1)}`;
    } finally {
      await browser.close();
    }
  });

  await check("the production adapter refuses an address it was not approved for", async () => {
    const before = listProfiles().length;
    const { PlaywrightAdapter } = await import(at("apps/agent/dist/playwright-adapter.js"));
    const adapter = new PlaywrightAdapter({
      approvedOrigin: "https://shop.example",
      allowedActions: ["observe"],
    });
    const refusals = [];
    for (const address of [
      "data:text/html,<h1>no</h1>",
      "http://169.254.169.254/computeMetadata/v1/",
      "http://127.0.0.1:8080/",
      "https://somewhere-else.example/",
    ]) {
      try {
        await adapter.open(address, "desktop");
        throw new Error(`the adapter opened ${address}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (message.startsWith("the adapter opened")) throw error;
        refusals.push(`${address.slice(0, 32)} refused`);
      }
    }
    await adapter.close();
    // Nothing was started, so nothing was left behind.
    if (listProfiles().length > before) throw new Error("a browser profile was left behind");
    return refusals.join("; ");
  });

  await check("the worker refuses a job with no run and no input", async () => {
    const child = spawn("node", [`${ROOT}/apps/agent/dist/worker-main.js`], {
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
// What has just been checked was checked in a build container, under Cloud
// Build's own sandbox. That is not Cloud Run, and the difference matters.
console.log(
  "checked here, in the build: the modules, the SDKs, the model, the embedding, " +
    "the browser under its own sandbox, and the refusal of an incomplete configuration.",
);
console.log(
  "not checked here, and only a deployment can: the service account's own identity, " +
    "real Firestore and bucket access, VPC egress and metadata isolation, and the " +
    "browser's behaviour under Cloud Run's sandbox rather than Cloud Build's.",
);
process.exit(failed === 0 ? 0 : 1);
