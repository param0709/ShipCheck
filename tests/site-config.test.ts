import { describe, expect, it } from "vitest";

import { CLONE_COMMANDS, REPO_URL } from "../apps/web/src/site/config.js";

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
  it("carry a real repository address with no build-time setting at all", () => {
    // Vercel builds from a clean checkout and ignores the repository's .env
    // files, so a deployed build must get this from the source itself.
    expect(REPO_URL).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
    expect(CLONE_COMMANDS(REPO_URL ?? "")[0]).toContain("github.com");
  });
});
