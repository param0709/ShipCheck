import { describe, expect, it } from "vitest";

import * as config from "../apps/web/src/site/config.js";

describe("the public build settings", () => {
  it("carry a real repository address with no build-time setting at all", () => {
    // Vercel builds from a clean checkout and ignores the repository's .env
    // files, so a deployed build must get this from the source itself.
    expect(config.REPO_URL).toMatch(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/);
  });

  it("publishes no commands for running the product somewhere else", () => {
    expect(Object.keys(config)).toEqual(["REPO_URL"]);
  });
});
