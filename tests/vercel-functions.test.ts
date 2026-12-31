/**
 * The functions Vercel actually builds from api/, called the way Vercel calls
 * them. A preview answered 500 because a bare default export is given Node's
 * (request, response) pair, where request.headers.get does not exist; only a
 * Web Standard export is given a Request.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getTransformedRoutes } from "@vercel/routing-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import authAndCloud from "../api/gateway.js";
import health from "../api/health.js";
import { requestedPath } from "../api/_gateway.js";

const API = join(process.cwd(), "api");
const routeFiles = (readdirSync(API, { recursive: true }) as string[]).filter(
  (name) => name.endsWith(".ts") && !name.startsWith("_") && !name.endsWith(".d.ts") && !name.startsWith("dist-types"),
);

describe("every function in api/", () => {
  it("is one of the known routes", () => {
    expect([...routeFiles].sort()).toEqual(["assistant.ts", "gateway.ts", "health.ts", "intent.ts"]);
  });

  it.each([
    ["assistant.ts", () => import("../api/assistant.js")],
    ["gateway.ts", () => import("../api/gateway.js")],
    ["health.ts", () => import("../api/health.js")],
    ["intent.ts", () => import("../api/intent.js")],
  ] as const)("%s exports a Web Standard handler", async (_name, load) => {
    const module = (await load()) as Record<string, unknown>;
    const fallback = module["default"] as { fetch?: unknown } | undefined;
    // A bare default function is Node's convention, not the Web Standard one.
    expect(typeof fallback).not.toBe("function");
    const named = ["GET", "POST"].some((method) => typeof module[method] === "function");
    expect(named || typeof fallback?.fetch === "function").toBe(true);
  });
});

/** The destination Vercel's own rewrite compiler gives a path, as a request URL. */
function rewritten(path: string): string {
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { rewrites: { source: string; destination: string }[] };
  const { routes, error } = getTransformedRoutes({ rewrites: vercel.rewrites });
  expect(error).toBeNull();
  const [pathname = "", query] = path.split("?");
  for (const route of routes ?? []) {
    if (!("src" in route) || route.src === undefined || route.dest === undefined) continue;
    const match = new RegExp(route.src).exec(pathname);
    if (match === null) continue;
    const dest = route.dest.replace(/\$(\d+)/gu, (_, index: string) => match[Number(index)] ?? "");
    const joined = query === undefined ? dest : `${dest}${dest.includes("?") ? "&" : "?"}${query}`;
    return `https://preview.example${joined}`;
  }
  return `https://preview.example${path}`;
}

describe("routing to the gateway", () => {
  it.each([
    "/api/auth/me",
    "/api/auth/session",
    "/api/cloud",
    "/api/cloud/features",
    "/api/cloud/runs",
    "/api/cloud/runs?limit=5",
    "/api/cloud/runs/run_1/events?since=-1",
    "/api/cloud/runs/run_1/report",
    "/api/cloud/runs/run_1/cancel",
    "/api/cloud/runs/run_1/evidence/shot-1",
  ])("%s reaches the backend under the same path", (path) => {
    const url = rewritten(path);
    expect(new URL(url).pathname).toBe("/api/gateway");
    expect(requestedPath(new Request(url))).toBe(path);
    // A platform that hands the function the original address works too.
    expect(requestedPath(new Request(`https://preview.example${path}`))).toBe(path);
  });

  it("leaves the model endpoints to their own functions", () => {
    for (const path of ["/api/intent", "/api/assistant", "/api/health"]) {
      expect(new URL(rewritten(path)).pathname).toBe(path);
    }
  });

  it("refuses to be walked out of the two public trees", () => {
    for (const query of [
      "__route=cloud&__path=../internal/reconcile",
      "__route=cloud&__path=%2e%2e/internal/reconcile",
      "__route=internal&__path=reconcile",
    ]) {
      expect(requestedPath(new Request(`https://preview.example/api/gateway?${query}`))).toBeNull();
    }
    expect(requestedPath(new Request("https://preview.example/api/gateway"))).toBeNull();
  });
});

const BACKEND = "https://backend.example.run.app";
const ENV = {
  SHIPCHECK_BACKEND_URL: `${BACKEND}/`,
  SHIPCHECK_WIF_AUDIENCE: "//iam.googleapis.com/projects/1/locations/global/workloadIdentityPools/p/providers/v",
  SHIPCHECK_INVOKER_SA: "invoker@example.iam.gserviceaccount.com",
};

describe("the deployed handlers end to end", () => {
  const calls: { url: string; method: string; headers: Headers; body: string }[] = [];
  let backend: () => Response | Promise<Response>;

  beforeEach(() => {
    calls.length = 0;
    backend = () => Response.json({ status: "ok", runtime: "cloud" });
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    vi.stubEnv("SHIPCHECK_INVOKER_KEY", "");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      if (input.startsWith("https://sts.googleapis.com/")) return Response.json({ access_token: "federated" });
      if (input.startsWith("https://iamcredentials.googleapis.com/")) return Response.json({ token: "id-token" });
      calls.push({
        url: input,
        method: init?.method ?? "GET",
        headers: new Headers(init?.headers),
        body: init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : "",
      });
      return backend();
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const send = (path: string, init?: RequestInit): Promise<Response> => {
    const request = new Request(rewritten(path), init);
    request.headers.set("x-vercel-oidc-token", "vercel-oidc");
    return authAndCloud.fetch(request);
  };
  const ask = (): Promise<Response> =>
    health.fetch(new Request("https://preview.example/api/health", { headers: { "x-vercel-oidc-token": "o" } }));

  it("forwards health with a minted identity", async () => {
    const response = await ask();
    expect(response.status).toBe(200);
    expect(calls[0]?.url).toBe(`${BACKEND}/api/health`);
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer id-token");
    expect((await health.fetch(new Request("https://preview.example/api/health", { method: "POST" }))).status).toBe(405);
  });

  it("carries sign-in both ways: body, CSRF header and both cookies", async () => {
    backend = () => {
      const headers = new Headers({ "content-type": "application/json" });
      headers.append("set-cookie", "shipcheck_session=s; HttpOnly; Secure");
      headers.append("set-cookie", "shipcheck_csrf=c; Secure");
      return new Response('{"signedIn":true}', { headers });
    };
    const response = await send("/api/auth/session", {
      method: "POST",
      headers: { "content-type": "application/json", "x-shipcheck-csrf": "c", authorization: "Bearer forged" },
      body: '{"credential":"code"}',
    });
    expect(response.headers.getSetCookie()).toHaveLength(2);
    expect(calls[0]).toMatchObject({ url: `${BACKEND}/api/auth/session`, method: "POST", body: '{"credential":"code"}' });
    expect(calls[0]?.headers.get("x-shipcheck-csrf")).toBe("c");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer id-token");
  });

  it("forwards a nested cloud route with its query and the person's cookie", async () => {
    await send("/api/cloud/runs/run_1/events?since=3", { headers: { cookie: "shipcheck_session=s" } });
    expect(calls[0]?.url).toBe(`${BACKEND}/api/cloud/runs/run_1/events?since=3`);
    expect(calls[0]?.headers.get("cookie")).toBe("shipcheck_session=s");
  });

  it("passes the application's own refusal through, so the page can ask for sign-in", async () => {
    backend = () => Response.json({ error: "sign_in_required" }, { status: 401 });
    expect((await send("/api/auth/me")).status).toBe(401);
  });

  it("reports the platform refusing the gateway as an outage, not as signed out", async () => {
    backend = () => new Response("<html>Forbidden</html>", { status: 403, headers: { "content-type": "text/html" } });
    expect((await send("/api/auth/me")).status).toBe(502);
  });

  it("answers, rather than crashes, when the backend is down or unconfigured", async () => {
    backend = () => {
      throw new TypeError("connect ECONNREFUSED");
    };
    expect((await ask()).status).toBe(502);
    expect((await send("/api/cloud/runs")).status).toBe(502);

    vi.stubEnv("SHIPCHECK_BACKEND_URL", "");
    expect((await ask()).status).toBe(503);
    vi.stubEnv("SHIPCHECK_BACKEND_URL", "not a url");
    expect((await ask()).status).toBe(503);
    vi.stubEnv("SHIPCHECK_BACKEND_URL", BACKEND);
    vi.stubEnv("SHIPCHECK_WIF_AUDIENCE", "");
    expect((await ask()).status).toBe(503);
    vi.stubEnv("SHIPCHECK_INVOKER_KEY", "{not json");
    expect((await ask()).status).toBe(503);
  });
});
