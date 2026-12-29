import { describe, expect, it } from "vitest";
import {
  assessCapability,
  isLoopback,
  isPrivateAddress,
  reviewAddress,
} from "../apps/web/src/workspace/capability.js";

/**
 * A product manager used to be able to type an address, upload a document,
 * review requirements and approve a plan before being told the run happens
 * somewhere else. What this page can do with an address is knowable at the
 * first screen, so these tests fix it there.
 */
describe("what this page can do with the address", () => {
  it("says a hosted page plans but does not run, before anything is uploaded", () => {
    const assessment = assessCapability({
      runtime: "hosted",
      mode: "external",
      url: "https://shop.example.com/",
    });
    expect(assessment.place).toBe("plan_only");
    expect(assessment.runsHere).toBe(false);
    expect(assessment.summary).toContain("cannot run a browser");
    expect(assessment.action).toContain("local runner");
    // And it promises the work is not thrown away.
    expect(assessment.detail).toContain("no second upload");
  });

  it("says the cloud runs it and nothing needs installing", () => {
    const assessment = assessCapability({
      runtime: "cloud",
      mode: "external",
      url: "https://shop.example.com/",
    });
    expect(assessment.place).toBe("cloud");
    expect(assessment.runsHere).toBe(true);
    expect(assessment.action).toBeNull();
  });

  it("refuses a private address in the cloud rather than failing later", () => {
    for (const url of [
      "http://localhost:3000/",
      "http://127.0.0.1:8080/",
      "http://192.168.1.4/",
      "http://10.0.0.5/",
      "http://172.16.0.9/",
      "http://staging.internal/",
    ]) {
      const assessment = assessCapability({ runtime: "cloud", mode: "external", url });
      expect(assessment.place, url).toBe("blocked");
      expect(assessment.runsHere, url).toBe(false);
      expect(assessment.action, url).toContain("local runner");
    }
  });

  it("runs a local address with the local runner, which is where it belongs", () => {
    const assessment = assessCapability({
      runtime: "connected",
      mode: "external",
      url: "http://localhost:3000/",
    });
    expect(assessment.place).toBe("local");
    expect(assessment.runsHere).toBe(true);
  });

  it("asks for sign-in without hiding that a private address still will not work", () => {
    const signedOut = assessCapability({
      runtime: "signin",
      mode: "external",
      url: "https://shop.example.com/",
    });
    expect(signedOut.place).toBe("plan_only");
    expect(signedOut.action).toContain("Sign in");

    const andPrivate = assessCapability({
      runtime: "signin",
      mode: "external",
      url: "http://localhost:3000/",
    });
    expect(andPrivate.detail).toContain("private network");
  });

  it("never sends the demo anywhere", () => {
    const assessment = assessCapability({ runtime: "hosted", mode: "demo", url: "/voltcart" });
    expect(assessment.place).toBe("demo");
    expect(assessment.runsHere).toBe(true);
  });

  it("knows a loopback and a private address when it sees one", () => {
    expect(isLoopback("http://localhost/")).toBe(true);
    expect(isLoopback("http://127.0.0.9/")).toBe(true);
    expect(isLoopback("https://shop.example.com/")).toBe(false);
    expect(isPrivateAddress("http://169.254.169.254/")).toBe(true);
    expect(isPrivateAddress("https://shop.example.com/")).toBe(false);
  });
});

describe("the address a run actually opens", () => {
  it("keeps the path, the query and the fragment the person typed", () => {
    const reviewed = reviewAddress("https://careers.example.com/openings?city=pune&page=2#list");
    expect(reviewed.url).toBe("https://careers.example.com/openings?city=pune&page=2#list");
    expect(reviewed.removedParameters).toEqual([]);
  });

  it("takes out a parameter that carries a credential, and says which", () => {
    const reviewed = reviewAddress(
      "https://app.example.com/dashboard?view=week&access_token=abc123&api_key=zzz",
    );
    expect(reviewed.url).toBe("https://app.example.com/dashboard?view=week");
    expect(reviewed.removedParameters).toEqual(["access_token", "api_key"]);
    expect(reviewed.url).not.toContain("abc123");
  });
});
