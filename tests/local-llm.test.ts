import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  citationsAreKnown,
  generateGrounded,
  isLoopback,
  numbersAreGrounded,
  probeLocalModel,
} from "@shipcheck/intelligence";

/**
 * These exercise the optional path against a stub that speaks the llama.cpp
 * API. They are not a measurement of real inference: no weights are present
 * in this repository and none are downloaded.
 */

let server: Server | null = null;

function serve(handler: (path: string) => { status: number; body: unknown }): Promise<string> {
  return new Promise((resolve) => {
    server = createServer((request, response) => {
      const { status, body } = handler(request.url ?? "");
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server?.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      resolve(`http://127.0.0.1:${String(port)}`);
    });
  });
}

function reply(content: string): { status: number; body: unknown } {
  return { status: 200, body: { choices: [{ message: { content } }] } };
}

afterEach(() => {
  server?.close();
  server = null;
});

const facts = "TC07 expected ₹200 off a subtotal of ₹3,000 and observed ₹300 off. DEF-01 is high severity.";
const allowed = ["TC07", "R03", "DEF-01"];

describe("the optional local model", () => {
  it("refuses an endpoint that is not on this machine", async () => {
    expect(isLoopback("http://example.com:8080")).toBe(false);
    const status = await probeLocalModel({ endpoint: "http://example.com:8080" });
    expect(status.available).toBe(false);
    expect(status.detail).toMatch(/127\.0\.0\.1/);
  });

  it("reports plainly when no service is running", async () => {
    const status = await probeLocalModel({ endpoint: "http://127.0.0.1:1", timeoutMs: 400 });
    expect(status.available).toBe(false);
    expect(status.detail).toMatch(/No local model service|did not answer/);
  });

  it("finds a service that is running and names the model", async () => {
    const endpoint = await serve(() => ({ status: 200, body: { data: [{ id: "qwen2.5-1.5b-instruct" }] } }));
    const status = await probeLocalModel({ endpoint });
    expect(status.available).toBe(true);
    expect(status.model).toBe("qwen2.5-1.5b-instruct");
  });

  it("accepts an answer that stays inside the facts", async () => {
    const endpoint = await serve(() => reply("TC07 expected ₹200 off and observed ₹300 off, grouped as DEF-01."));
    const result = await generateGrounded({ endpoint, question: "What failed?", facts, allowedIds: allowed });
    expect(result.kind).toBe("generated");
  });

  it("drops an answer that invents a figure", async () => {
    const endpoint = await serve(() => reply("TC07 observed ₹450 off."));
    const result = await generateGrounded({ endpoint, question: "What failed?", facts, allowedIds: allowed });
    expect(result).toEqual({ kind: "rejected", reason: "The local model used a figure that was not measured." });
    expect(numbersAreGrounded("₹450 off", facts)).toBe(false);
  });

  it("drops an answer that cites something this project does not have", async () => {
    const endpoint = await serve(() => reply("See TC99 for the same problem."));
    const result = await generateGrounded({ endpoint, question: "What failed?", facts, allowedIds: allowed });
    expect(result.kind).toBe("rejected");
    expect(citationsAreKnown("See TC99", allowed)).toBe(false);
  });

  it("drops an answer that gives release advice", async () => {
    const endpoint = await serve(() => reply("DEF-01 is minor, so this is safe to release."));
    const result = await generateGrounded({ endpoint, question: "Can we ship?", facts, allowedIds: allowed });
    expect(result.kind).toBe("rejected");
  });

  it("falls back rather than waiting when the service hangs", async () => {
    const endpoint = await new Promise<string>((resolve) => {
      server = createServer(() => {
        // Never answers, which is what a stuck model looks like.
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server?.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        resolve(`http://127.0.0.1:${String(port)}`);
      });
    });
    const started = Date.now();
    const result = await generateGrounded({
      endpoint,
      question: "What failed?",
      facts,
      allowedIds: allowed,
      timeoutMs: 300,
    });
    expect(result).toEqual({ kind: "rejected", reason: "The local model did not answer in time." });
    expect(Date.now() - started).toBeLessThan(3000);
  });
});
