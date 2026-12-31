import { describe, expect, it, vi } from "vitest";
import { readAcrossNavigation } from "../apps/agent/src/navigation-read.js";

describe("reads interrupted by document navigation", () => {
  it("discards the interrupted read and returns a fresh reading", async () => {
    const read = vi.fn().mockRejectedValueOnce(new Error("page.evaluate: Execution context was destroyed, most likely because of a navigation")).mockResolvedValue("new document");
    const wait = vi.fn().mockResolvedValue(undefined);
    expect(await readAcrossNavigation(read, wait)).toBe("new document");
    expect(wait).toHaveBeenCalledTimes(1);
  });
  it("stops after three attempts when navigation keeps interrupting", async () => {
    const error = new Error("Execution context was destroyed");
    const read = vi.fn().mockRejectedValue(error);
    const wait = vi.fn().mockResolvedValue(undefined);
    await expect(readAcrossNavigation(read, wait)).rejects.toBe(error);
    expect(read).toHaveBeenCalledTimes(3);
    expect(wait).toHaveBeenCalledTimes(2);
  });
  it("does not retry a closed browser or an unrelated script error", async () => {
    for (const message of ["Target page, context or browser has been closed", "ReferenceError: broken script"]) {
      const error = new Error(message);
      const read = vi.fn().mockRejectedValue(error);
      const wait = vi.fn();
      await expect(readAcrossNavigation(read, wait)).rejects.toBe(error);
      expect(read).toHaveBeenCalledTimes(1);
      expect(wait).not.toHaveBeenCalled();
    }
  });
});

import type { Page } from "playwright";
import { PlaywrightAdapter } from "../apps/agent/src/playwright-adapter.js";

it("readiness recovers from a navigation during page inspection", async () => {
  const page = {
    evaluate: vi.fn().mockRejectedValueOnce(new Error("page.evaluate: Execution context was destroyed"))
      .mockResolvedValue({ state: "complete", loading: 0, length: 50, elements: 3 }),
    waitForTimeout: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } as unknown as Page;
  const adapter = new PlaywrightAdapter({ approvedOrigin: "https://example.com", allowedActions: ["observe"] });
  adapter.attach(page, "desktop");
  expect((await adapter.settle({ timeoutMs: 2000 })).settled).toBe(true);
});

it("readiness respects its deadline on repeated navigation", async () => {
  const page = {
    evaluate: vi.fn().mockRejectedValue(new Error("Execution context was destroyed")),
    waitForTimeout: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  } as unknown as Page;
  const adapter = new PlaywrightAdapter({ approvedOrigin: "https://example.com", allowedActions: ["observe"] });
  adapter.attach(page, "desktop");
  const result = await adapter.settle({ timeoutMs: 600 });
  expect(result.settled).toBe(false);
  expect(result.reason).toBe("document_navigating");
  expect(result.waitedMs).toBeLessThan(1500);
});
