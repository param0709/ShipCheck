import { afterEach, describe, expect, it, vi } from "vitest";
import { buildServer } from "@shipcheck/agent";
import { detectRuntime, launchCapability, localHref, sectionHref, startHref } from "../apps/web/src/local/runtime.js";
import { readSiteUrl } from "../apps/web/src/workspace/site-url.js";

const servers: ReturnType<typeof buildServer>[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map(({ app }) => app.close()));
});

/** A real agent on a port the system chose, as when 4317 is already taken. */
async function agent() {
  const local = buildServer(0);
  servers.push(local);
  const address = await local.app.listen({ port: 0, host: "127.0.0.1" });
  const request = ((path: string, init?: RequestInit) => fetch(`${address}${path}`, init)) as typeof fetch;
  return { ...local, address, request };
}

describe("telling the local app from the hosted site", () => {
  /**
   * Anything short of a clear answer is an outage. The page never decides to
   * run somewhere else instead.
   */
  it("calls a server that does not answer clearly unavailable", async () => {
    const page = vi.fn(async () => new Response("<!doctype html>")) as unknown as typeof fetch;
    expect(await detectRuntime("shipcheck-woad.vercel.app", "anything", page)).toBe("unavailable");
    expect(page).toHaveBeenCalledWith("/api/health", expect.anything());

    const down = (async () => new Response("{}", { status: 502 })) as unknown as typeof fetch;
    expect(await detectRuntime("shipcheck.example", null, down)).toBe("unavailable");
    const offline = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await detectRuntime("shipcheck.example", null, offline)).toBe("unavailable");
  });

  it("does not ask a person to sign in when the session check itself fails", async () => {
    for (const status of [500, 502, 503, 504]) {
      const request = (async (input: string) =>
        input === "/api/health"
          ? Response.json({ runtime: "cloud" })
          : Response.json({ reason: "down" }, { status })) as unknown as typeof fetch;
      expect(await detectRuntime("shipcheck.example", null, request), String(status)).toBe("unavailable");
    }
  });

  it("never treats a hosted page as having a local app, whatever the server says", async () => {
    const desktop = (async () =>
      Response.json({ service: "shipcheck-local", runtime: "desktop" })) as unknown as typeof fetch;
    for (const capability of [null, "anything"]) {
      expect(await detectRuntime("shipcheck.example", capability, desktop)).toBe("unavailable");
    }
  });

  it("reports the cloud runtime, and whether this person is signed in", async () => {
    const health = JSON.stringify({ status: "ok", service: "shipcheck-cloud", runtime: "cloud" });
    const signedIn = (async (input: string) =>
      input === "/api/health"
        ? new Response(health, { headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ signedIn: true }), {
            headers: { "content-type": "application/json" },
          })) as unknown as typeof fetch;
    expect(await detectRuntime("shipcheck.example", null, signedIn)).toBe("cloud");

    const signedOut = (async (input: string) =>
      input === "/api/health"
        ? new Response(health, { headers: { "content-type": "application/json" } })
        : new Response(JSON.stringify({ error: "sign_in_required" }), { status: 401 })) as unknown as typeof fetch;
    // No capability, no local agent and no session: the person signs in. A run
    // id or a shared token would never do instead.
    expect(await detectRuntime("shipcheck.example", null, signedOut)).toBe("signin");
  });

  it("treats a loopback static server as unavailable", async () => {
    const page = (() => Promise.resolve(new Response("<!doctype html>"))) as typeof fetch;
    expect(await detectRuntime("127.0.0.1", null, page)).toBe("unavailable");
  });

  it("connects only with this launch's capability", async () => {
    const { request, capability } = await agent();
    expect(await detectRuntime("127.0.0.1", capability.value, request)).toBe("connected");
    expect(await detectRuntime("127.0.0.1", null, request)).toBe("locked");
    expect(await detectRuntime("127.0.0.1", buildServer(0).capability.value, request)).toBe("locked");
  });
});

describe("links", () => {
  it("carry the capability between pages, and nothing when there is none", () => {
    expect(launchCapability("?cap=a_b-c")).toBe("a_b-c");
    expect(localHref("/workspace", "?cap=a_b-c")).toBe("/workspace?cap=a_b-c");
    expect(localHref("/workspace", "")).toBe("/workspace");
  });

  it("sends the main action to the workspace, wherever it is read", () => {
    // Preparing a run works in the page; only the run itself needs the service.
    expect(startHref()).toBe("/workspace");
  });

  it("point section links at the home page, so they work from any route", () => {
    expect(sectionHref("features")).toBe("/#features");
    expect(sectionHref("how-it-works")).toBe("/#how-it-works");
  });
});

describe("the agent on a fallback port", () => {
  it("accepts its own origin, refuses others, and still needs the capability", async () => {
    const { request, address, capability } = await agent();
    const headers = { "x-shipcheck-capability": capability.value };
    const own = await request("/api/session", { headers: { ...headers, origin: address } });
    expect(own.status).toBe(200);
    expect(own.headers.get("referrer-policy")).toBe("no-referrer");
    const other = await request("/api/session", { headers: { ...headers, origin: "http://127.0.0.1:1" } });
    expect(other.status).toBe(403);
    expect((await request("/api/session", { headers: { origin: address } })).status).toBe(401);
  });
});

describe("the website address", () => {
  it("accepts what people type", () => {
    expect(readSiteUrl(" shop.example.com/sale ")).toEqual({ ok: true, url: "https://shop.example.com/sale" });
    expect(readSiteUrl("localhost:3000")).toEqual({ ok: true, url: "http://localhost:3000/" });
    expect(readSiteUrl("http://127.0.0.1:4325")).toEqual({ ok: true, url: "http://127.0.0.1:4325/" });
  });

  it.each(["", "shop", "not a site", "file:///etc/passwd", "ftp://a.example.com", "javascript:alert(1)", "https://me:pw@shop.example.com"])(
    "refuses %j with a remedy",
    (typed) => {
      expect(readSiteUrl(typed).ok).toBe(false);
    },
  );
});
