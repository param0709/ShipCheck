import { describe, expect, it } from "vitest";
import { LaunchCapability, isLoopbackOrigin, buildServer } from "@shipcheck/agent";

describe("local server guards", () => {
  it("only accepts its own launch capability", () => {
    const capability = new LaunchCapability();
    expect(capability.matches(capability.value)).toBe(true);
    expect(capability.matches(new LaunchCapability().value)).toBe(false);
    expect(capability.matches(undefined)).toBe(false);
    expect(capability.matches("not base64url!!")).toBe(false);
  });

  it("only accepts loopback origins on its own port", () => {
    expect(isLoopbackOrigin("http://127.0.0.1:4317", 4317)).toBe(true);
    expect(isLoopbackOrigin("http://localhost:4317", 4317)).toBe(true);
    expect(isLoopbackOrigin("http://127.0.0.1:4318", 4317)).toBe(false);
    expect(isLoopbackOrigin("https://shipcheck.vercel.app", 4317)).toBe(false);
    expect(isLoopbackOrigin("http://evil.example", 4317)).toBe(false);
  });

  it("refuses an API call from another origin and one without a capability", async () => {
    const { app, capability } = buildServer(4317);
    await app.ready();

    const foreign = await app.inject({
      method: "GET",
      url: "/api/health",
      headers: { origin: "https://example.com" },
    });
    expect(foreign.statusCode).toBe(403);

    const health = await app.inject({ method: "GET", url: "/api/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: "ok" });

    const unknown = await app.inject({ method: "GET", url: "/api/run" });
    expect(unknown.statusCode).toBe(401);

    const authorised = await app.inject({
      method: "GET",
      url: "/api/run",
      headers: { "x-shipcheck-capability": capability.value },
    });
    expect(authorised.statusCode).toBe(404);

    await app.close();
  });
});
