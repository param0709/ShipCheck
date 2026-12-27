import { describe, expect, it } from "vitest";

import { CLONE_COMMANDS } from "../apps/web/src/site/config.js";

/**
 * The source link is a promise to a reader: these four commands, on a real
 * repository. A build without one must say so rather than invent an address.
 */
describe("the source link and its commands", () => {
  it("clones the configured repository, on its branch, in four commands", () => {
    expect(CLONE_COMMANDS("https://github.com/param0709/ShipCheck", "build/mvp")).toEqual([
      "git clone https://github.com/param0709/ShipCheck.git",
      "cd ShipCheck",
      "git checkout build/mvp",
      "npm ci",
      "npm run start:local",
    ]);
  });

  it("drops the checkout line once the code is on the default branch", () => {
    const commands = CLONE_COMMANDS("https://github.com/param0709/ShipCheck", null);
    expect(commands).toHaveLength(4);
    expect(commands.join(" ")).not.toContain("checkout");
  });
});

describe("the public build settings", () => {
  it("are tracked, so a deployed build shows the same commands as a local one", async () => {
    const { readFile } = await import("node:fs/promises");
    const { execFileSync } = await import("node:child_process");

    const file = await readFile("apps/web/.env.production", "utf8");
    expect(file).toContain("VITE_SHIPCHECK_REPO_URL=https://github.com/");
    const settings = file
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"))
      .join("\n");
    expect(settings).not.toMatch(/secret|token|key|password/i);

    // Git must actually carry it: Vercel builds from a clean checkout.
    const tracked = execFileSync("git", ["ls-files", "apps/web/.env.production"], {
      encoding: "utf8",
    });
    expect(tracked.trim()).toBe("apps/web/.env.production");
  });
});
