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
   * A hosted page is no longer necessarily a page with nothing behind it: the
   * cloud service serves the same bundle and does run tests. So the page asks
   * its own server what it is, and a static host — which answers with the page
   * itself rather than JSON — is still "hosted" and still offers no agent.
   */
  it("asks its own server what it is, and treats a static host as hosted", async () => {
    const page = vi.fn(async () => new Response("<!doctype html>")) as unknown as typeof fetch;
    expect(await detectRuntime("shipcheck-woad.vercel.app", "anything", page)).toBe("hosted");
    expect(page).toHaveBeenCalledWith("/api/health");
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

  it("treats a loopback static server as hosted", async () => {
    const page = (() => Promise.resolve(new Response("<!doctype html>"))) as typeof fetch;
    expect(await detectRuntime("127.0.0.1", null, page)).toBe("hosted");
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
    // Preparing a run works anywhere; only the run itself needs the local app.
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
