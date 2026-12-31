import { createServer, type Server, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  backendUrl,
  forwardToBackend,
  isForwardablePath,
  mintViaServiceAccountKey,
  type TokenMinter,
} from "../api/_gateway.js";

/**
 * A controlled backend: it records what reached it and answers with whatever a
 * test set up. This stands in for the private Cloud Run service, so the gateway
 * is proved end to end without any Google credential — exactly the "local
 * gateway and backend" the work order allows, labelled as such.
 */
interface Seen {
  method: string;
  url: string;
  authorization: string | undefined;
  cookie: string | undefined;
  csrf: string | undefined;
  body: string;
}

let server: Server;
let base: string;
let seen: Seen;
let answer: (response: ServerResponse) => void;

beforeAll(async () => {
  server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      seen = {
        method: request.method ?? "",
        url: request.url ?? "",
        authorization: request.headers["authorization"],
        cookie: request.headers["cookie"],
        csrf: request.headers["x-shipcheck-csrf"] as string | undefined,
        body: Buffer.concat(chunks).toString("utf8"),
      };
      answer(response);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${String(port)}`;
});

afterAll(() => {
  server.close();
});

const stubMint: TokenMinter = { idTokenFor: () => Promise.resolve("minted-id-token") };

function cloudRequest(path: string, init?: RequestInit): Request {
  return new Request(`https://app.example.com${path}`, init);
}

describe("the gateway only forwards person-facing routes", () => {
  it("forwards the cloud and auth routes, and refuses the scheduler and admin routes", () => {
    expect(isForwardablePath("/api/cloud/runs")).toBe(true);
    expect(isForwardablePath("/api/cloud/runs/abc/report")).toBe(true);
    expect(isForwardablePath("/api/auth/session")).toBe(true);
    expect(isForwardablePath("/api/health")).toBe(true);
    expect(isForwardablePath("/api/healthz")).toBe(false);
    expect(isForwardablePath("/api/internal/reconcile")).toBe(false);
    expect(isForwardablePath("/api/internal/runs")).toBe(false);
    expect(isForwardablePath("/api/assistant")).toBe(false);
    expect(isForwardablePath("/api/intent")).toBe(false);
  });

  it("joins the backend base and the path with exactly one slash", () => {
    expect(backendUrl("https://b.run.app", "/api/cloud/runs")).toBe("https://b.run.app/api/cloud/runs");
    expect(backendUrl("https://b.run.app/", "/api/cloud/runs")).toBe("https://b.run.app/api/cloud/runs");
  });

  it("refuses an internal route without ever calling the backend", async () => {
    let called = false;
    const response = await forwardToBackend(cloudRequest("/api/internal/reconcile", { method: "POST" }), {
      backendBase: base,
      path: "/api/internal/reconcile",
      mint: stubMint,
      fetch: (...args) => {
        called = true;
        return fetch(...args);
      },
    });
    expect(response.status).toBe(404);
    expect(called).toBe(false);
  });

  it("answers 503 when no backend is configured", async () => {
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs"), {
      backendBase: "",
      path: "/api/cloud/runs",
      mint: stubMint,
    });
    expect(response.status).toBe(503);
  });
});

describe("the gateway forwards a request faithfully and relays the answer", () => {
  it("adds the Google token, keeps the cookie and CSRF, and preserves the body and status", async () => {
    answer = (response) => {
      response.statusCode = 201;
      response.setHeader("content-type", "application/json");
      response.setHeader("set-cookie", [
        "shipcheck_session=abc; HttpOnly; Path=/; SameSite=Lax",
        "shipcheck_csrf=def; Path=/; SameSite=Lax",
      ]);
      response.end(JSON.stringify({ runId: "r1" }));
    };
    const response = await forwardToBackend(
      cloudRequest("/api/cloud/runs", {
        method: "POST",
        headers: {
          cookie: "shipcheck_session=abc; shipcheck_csrf=def",
          "x-shipcheck-csrf": "def",
          "content-type": "application/json",
        },
        body: JSON.stringify({ origin: "https://site.example" }),
      }),
      { backendBase: base, path: "/api/cloud/runs", mint: stubMint },
    );

    // The backend saw the person's own cookie and CSRF, and a machine token
    // this gateway added.
    expect(seen.method).toBe("POST");
    expect(seen.url).toBe("/api/cloud/runs");
    expect(seen.authorization).toBe("Bearer minted-id-token");
    expect(seen.cookie).toContain("shipcheck_session=abc");
    expect(seen.csrf).toBe("def");
    expect(JSON.parse(seen.body)).toEqual({ origin: "https://site.example" });

    // The browser got the backend's status, body and both cookies back.
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ runId: "r1" });
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain("shipcheck_session=abc");
    expect(cookies[1]).toContain("shipcheck_csrf=def");
  });

  it("passes a report download through as bytes, with its content type and disposition", async () => {
    const pdf = Buffer.from("%PDF-1.4\nreport bytes\n%%EOF");
    answer = (response) => {
      response.statusCode = 200;
      response.setHeader("content-type", "application/pdf");
      response.setHeader("content-disposition", 'attachment; filename="report.pdf"');
      response.end(pdf);
    };
    const response = await forwardToBackend(
      cloudRequest("/api/cloud/runs/r1/report", { headers: { accept: "application/pdf" } }),
      { backendBase: base, path: "/api/cloud/runs/r1/report", mint: stubMint },
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="report.pdf"');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.equals(pdf)).toBe(true);
  });

  it("carries the query string through to the backend", async () => {
    answer = (response) => {
      response.statusCode = 200;
      response.end("[]");
    };
    await forwardToBackend(cloudRequest("/api/cloud/runs/r1/events?since=4"), {
      backendBase: base,
      path: "/api/cloud/runs/r1/events?since=4",
      mint: stubMint,
    });
    expect(seen.url).toBe("/api/cloud/runs/r1/events?since=4");
  });

  it("relays a backend error status unchanged, and never the Google token", async () => {
    answer = (response) => {
      response.statusCode = 403;
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ reason: "not your run" }));
    };
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs/other/report"), {
      backendBase: base,
      path: "/api/cloud/runs/other/report",
      mint: stubMint,
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ reason: "not your run" });
    // The token this gateway minted is never echoed to the browser.
    expect(response.headers.get("authorization")).toBeNull();
  });

  it("refuses a body larger than it will forward", async () => {
    const response = await forwardToBackend(
      cloudRequest("/api/cloud/runs", { method: "POST", body: "x".repeat(2048) }),
      { backendBase: base, path: "/api/cloud/runs", mint: stubMint, maxBodyBytes: 1024 },
    );
    expect(response.status).toBe(413);
  });

  it("answers 502 when the backend cannot be reached", async () => {
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs"), {
      backendBase: "http://127.0.0.1:9", // nothing listens here
      path: "/api/cloud/runs",
      mint: stubMint,
      timeoutMs: 1000,
    });
    expect([502, 504]).toContain(response.status);
  });

  it("keeps the deadline active while reading the response body", async () => {
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs"), {
      backendBase: base,
      path: "/api/cloud/runs",
      mint: stubMint,
      timeoutMs: 20,
      fetch: (_input, init) => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          const fallback = setTimeout(() => controller.close(), 300);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(fallback);
            controller.error(init.signal?.reason);
          });
        },
      }))),
    });
    expect(response.status).toBe(504);
  });

  it("returns a generic outage if a response stream breaks", async () => {
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs"), {
      backendBase: base,
      path: "/api/cloud/runs",
      mint: stubMint,
      fetch: () => Promise.resolve(new Response(new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("private upstream detail"));
        },
      }))),
    });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private upstream detail");
  });

  it("includes the token exchange in the gateway deadline", async () => {
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs"), {
      backendBase: base,
      path: "/api/cloud/runs",
      timeoutMs: 20,
      mint: mintViaServiceAccountKey({
        key: { client_email: "test@example.invalid", private_key: "fake" },
        sign: () => Promise.resolve("signature"),
        fetch: (_input, init) => new Promise<Response>((_resolve, reject) => {
          const fallback = setTimeout(() => reject(new Error("late exchange")), 300);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(fallback);
            reject(new Error("exchange stopped"));
          });
        }),
      }),
    });
    expect(response.status).toBe(504);
  });

  it("answers 502 when the token cannot be minted, and tells the browser nothing of why", async () => {
    const failing: TokenMinter = { idTokenFor: () => Promise.reject(new Error("STS down")) };
    const response = await forwardToBackend(cloudRequest("/api/cloud/runs"), {
      backendBase: base,
      path: "/api/cloud/runs",
      mint: failing,
    });
    expect(response.status).toBe(502);
    const text = await response.text();
    expect(text).not.toContain("STS");
  });
});

describe("the key-fallback minter builds a correct exchange", () => {
  it("signs a JWT for the backend audience and returns the id_token", async () => {
    let sentBody = "";
    const minter = mintViaServiceAccountKey({
      key: { client_email: "invoker@project.iam.gserviceaccount.com", private_key: "KEY" },
      sign: (payload) => Promise.resolve(`sig(${payload.length})`),
      fetch: ((_url: string, init?: RequestInit) => {
        sentBody = String(init?.body ?? "");
        return Promise.resolve(
          new Response(JSON.stringify({ id_token: "the-id-token" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }) as unknown as typeof fetch,
    });
    const token = await minter.idTokenFor("https://backend.run.app");
    expect(token).toBe("the-id-token");
    const params = new URLSearchParams(sentBody);
    expect(params.get("grant_type")).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
    const assertion = params.get("assertion") ?? "";
    const claims = JSON.parse(Buffer.from(assertion.split(".")[1] ?? "", "base64url").toString("utf8")) as {
      target_audience: string;
      iss: string;
    };
    expect(claims.target_audience).toBe("https://backend.run.app");
    expect(claims.iss).toBe("invoker@project.iam.gserviceaccount.com");
  });
});
