import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";

import { codeForError, codeForRefusal } from "@shipcheck/core";
import { PlaywrightAdapter } from "../apps/agent/src/playwright-adapter.js";

/* A secret a real shopper might type. It must never leave the browser. */
const SECRET = "SECRET-TOKEN-7F3A9C21";
const OTHER_SECRET = "SECRET-TOKEN-0000BBBB";

function page(body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fixture</title></head><body>${body}</body></html>`;
}

/** The approved shop, plus one route that never answers. */
function shopServer(offsiteUrl: () => string): Server {
  return createServer((request, response) => {
    const url = request.url ?? "/";
    if (url.startsWith("/hang")) return; // headers are never sent
    if (url.startsWith("/inner")) {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        page('<label for="inner-note">Note</label><input id="inner-note" value="inner-placeholder">'),
      );
      return;
    }
    if (url.startsWith("/private")) {
      // Every kind of thing a person types into, including one inside a frame.
      response.writeHead(200, { "content-type": "text/html" });
      response.end(
        page(`
          <h1>Account</h1>
          <label for="pw">Password</label><input id="pw" type="password" value="">
          <label for="note">Order note</label><textarea id="note"></textarea>
          <label for="addr">Address</label>
          <div id="addr" contenteditable="true">placeholder address</div>
          <label for="title">Title</label>
          <select id="title"><option>Mr</option><option>Dr</option></select>
          <iframe title="Inner form" src="/inner" width="320" height="120"></iframe>
        `),
      );
      return;
    }
    if (url.startsWith("/away")) {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(page("<h1>Partner site</h1>"));
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(
      page(`
        <h1>Fixture shop</h1>
        <h3>Braided Cable</h3><p>₹499</p>
        <button>Add to cart</button>
        <button>Sign in</button>
        <label for="coupon">Coupon code</label>
        <input id="coupon" value="${SECRET}">
        <a href="${offsiteUrl()}">Continue to partner</a>
      `),
    );
  });
}

let shop: Server;
let offsite: Server;
let origin = "";
let offsiteOrigin = "";

beforeAll(async () => {
  offsite = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "text/html" });
    response.end(page("<h1>Another origin</h1>"));
  });
  await new Promise<void>((resolve) => {
    offsite.listen(0, "127.0.0.1", resolve);
  });
  offsiteOrigin = `http://127.0.0.1:${String((offsite.address() as AddressInfo).port)}`;

  shop = shopServer(() => `${offsiteOrigin}/`);
  await new Promise<void>((resolve) => {
    shop.listen(0, "127.0.0.1", resolve);
  });
  origin = `http://127.0.0.1:${String((shop.address() as AddressInfo).port)}`;
}, 30_000);

afterAll(async () => {
  await new Promise<void>((resolve) => {
    shop.close(() => {
      resolve();
    });
  });
  await new Promise<void>((resolve) => {
    offsite.close(() => {
      resolve();
    });
  });
});

function adapterFor(approved: string): PlaywrightAdapter {
  return new PlaywrightAdapter(
    {
      approvedOrigin: approved,
      allowedActions: ["observe", "add_to_cart", "fill_field", "capture_evidence"],
    },
    { headless: true },
  );
}

describe("the real Playwright adapter against a local fixture", () => {
  it("refuses a sign-in control and the refusal becomes an authentication code", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/`, "desktop");
      const result = await adapter.click({ role: "button", name: "Sign in" });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("the adapter signed in");
      expect(result.refusal).toBe("credential_prompt");
      expect(codeForRefusal(result.refusal)).toBe("AUTHENTICATION_REQUIRED");
      // Nothing was typed and the page did not move.
      const after = await adapter.observe();
      expect(after.origin.startsWith(origin)).toBe(true);
    } finally {
      await adapter.close();
    }
  }, 120_000);

  it("stops a link that leaves the approved origin and reports it as blocked navigation", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/`, "desktop");
      const result = await adapter.click({ role: "link", name: "Continue to partner" });
      expect(result.ok).toBe(false);
      if (result.ok) throw new Error("the adapter followed the link");
      expect(result.refusal).toBe("out_of_scope_origin");
      expect(codeForRefusal(result.refusal)).toBe("NAVIGATION_BLOCKED");
      expect(result.detail).toContain("outside the approved origin");
      // It came back, so the run can carry on inside the approved origin.
      const after = await adapter.observe();
      expect(after.origin.startsWith(origin)).toBe(true);
    } finally {
      await adapter.close();
    }
  }, 120_000);

  it("turns a page that never loads into a page-load timeout", async () => {
    const browser: Browser = await chromium.launch({
      channel: process.env["SHIPCHECK_BROWSER_CHANNEL"] ?? "chrome",
      headless: true,
    });
    const adapter = adapterFor(origin);
    try {
      const own = await browser.newPage();
      own.setDefaultNavigationTimeout(2_000);
      adapter.attach(own, "desktop");
      const failure = await adapter.open(`${origin}/hang`, "desktop").catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(codeForError(failure)).toBe("PAGE_LOAD_TIMEOUT");
    } finally {
      await browser.close();
    }
  }, 120_000);

  it("says the browser is not open instead of throwing when the page has gone", async () => {
    const adapter = adapterFor(origin);
    await adapter.open(`${origin}/`, "desktop");
    const before = await adapter.captureMasked();
    expect("ref" in before).toBe(true);

    await adapter.close();
    const after = await adapter.captureMasked();
    expect("ref" in after).toBe(false);
    if ("ref" in after) throw new Error("a closed browser produced a screenshot");
    expect(after.unavailableReason).toContain("The browser is not open");
    expect(codeForError(new Error("The browser is not open"))).toBe("UNKNOWN_EXECUTION_ERROR");
  }, 120_000);

  it("masks what was typed, so two different secrets give the same picture", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/`, "desktop");
      const blur = async (): Promise<void> => {
        await adapter.page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur();
        });
      };

      // The field already holds one secret; fill it with another.
      await blur();
      const first = await adapter.captureMasked();
      const typed = await adapter.fill({ role: "textbox", name: "Coupon code" }, OTHER_SECRET);
      expect(typed.ok).toBe(true);
      await blur();
      const second = await adapter.captureMasked();
      if (!("ref" in first) || !("ref" in second)) throw new Error("no screenshot was taken");

      // The field is covered before the shot, so its contents cannot change it.
      expect(second.ref === first.ref).toBe(true);
      expect(first.ref.length).toBeGreaterThan(1_000);

      // Two controls, so the comparison above is not vacuous. An unmasked shot
      // of the very same page differs, which is the mask itself…
      const unmasked = await adapter.page.screenshot({ type: "jpeg", quality: 55 });
      expect(`data:image/jpeg;base64,${unmasked.toString("base64")}` === first.ref).toBe(false);

      // …and a change outside a masked field does change the picture.
      await adapter.page.evaluate(() => {
        document.querySelector("h1")?.append(" — changed");
      });
      await blur();
      const third = await adapter.captureMasked();
      if (!("ref" in third)) throw new Error("no screenshot was taken");
      expect(third.ref === first.ref).toBe(false);
    } finally {
      await adapter.close();
    }
  }, 120_000);

  it("keeps a typed secret out of everything a diagnostic carries", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/`, "desktop");
      await adapter.fill({ role: "textbox", name: "Coupon code" }, OTHER_SECRET);
      const observation = await adapter.observe();
      const { pageDiagnosticsFrom } = await import("@shipcheck/core");
      const diagnostics = pageDiagnosticsFrom(observation, {
        products: 1,
        candidates: observation.roles.slice(0, 3).map((entry) => ({ ...entry, score: 0.5 })),
      });
      const serialised = JSON.stringify(diagnostics);
      expect(serialised).not.toContain(OTHER_SECRET);
      expect(serialised).not.toContain(SECRET);
      // The observation itself still holds the value, which is why the
      // diagnostic is built from counts and names rather than from controls.
      expect(JSON.stringify(observation.controls)).toContain(OTHER_SECRET);
    } finally {
      await adapter.close();
    }
  }, 120_000);
});

/**
 * Every kind of editable thing on a page, in the page itself and in a frame it
 * holds, is covered before the shutter. The proof is the same each time: two
 * different secrets must give the same picture, and a change outside anything
 * masked must still change it.
 */
describe("masking covers everything a person can type into", () => {
  async function shotOf(adapter: PlaywrightAdapter): Promise<string> {
    await adapter.page.evaluate(() => {
      (document.activeElement as HTMLElement | null)?.blur();
    });
    const shot = await adapter.captureMasked({ timeoutMs: 15_000 });
    if (!("ref" in shot)) throw new Error(`no screenshot: ${shot.unavailableReason}`);
    return shot.ref;
  }

  it("masks passwords, textareas, editable regions and chosen options alike", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/private`, "desktop");
      const page_ = adapter.page;

      const write = async (value: string): Promise<void> => {
        await page_.locator("#pw").fill(value);
        await page_.locator("#note").fill(`${value} ${value}`);
        await page_.locator("#addr").evaluate((node, text) => {
          node.textContent = text;
        }, `${value} street`);
        await page_.locator("#title").selectOption(value === SECRET ? "Mr" : "Dr");
      };

      await write(SECRET);
      const first = await shotOf(adapter);
      await write(OTHER_SECRET);
      const second = await shotOf(adapter);
      expect(second === first).toBe(true);
      expect(first.length).toBeGreaterThan(1_000);

      // The comparison is not vacuous: what is not masked still shows.
      await page_.locator("h1").evaluate((node) => {
        node.append(" — changed");
      });
      const third = await shotOf(adapter);
      expect(third === first).toBe(false);
    } finally {
      await adapter.close();
    }
  }, 180_000);

  it("masks a field inside a frame the page holds", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/private`, "desktop");
      const inner = adapter.page.frameLocator('iframe[title="Inner form"]').locator("#inner-note");
      await inner.fill(SECRET);
      const first = await shotOf(adapter);
      await inner.fill(OTHER_SECRET);
      const second = await shotOf(adapter);
      expect(second === first).toBe(true);
    } finally {
      await adapter.close();
    }
  }, 180_000);

  it("gives up inside the bound it was given rather than running on", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/private`, "desktop");
      const started = Date.now();
      const shot = await adapter.captureMasked({ timeoutMs: 1 });
      const spent = Date.now() - started;
      // Either it was quick enough, or it said why it stopped. It never hangs.
      expect(spent).toBeLessThan(10_000);
      if (!("ref" in shot)) expect(shot.unavailableReason).toMatch(/unavailable|withheld|skipped/i);
    } finally {
      await adapter.close();
    }
  }, 120_000);

  it("honours a bound smaller than a capture needs instead of rounding it up", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/private`, "desktop");
      const started = Date.now();
      const shot = await adapter.captureMasked({ timeoutMs: 10 });
      const spent = Date.now() - started;
      // A bound this small is refused at once: the case's time is not ours to
      // extend, so nothing is attempted and the reason says so.
      expect(spent).toBeLessThan(1_000);
      expect("ref" in shot).toBe(false);
      if ("ref" in shot) throw new Error("a 10 ms bound produced a screenshot");
      expect(shot.unavailableReason).toContain("not enough time");
    } finally {
      await adapter.close();
    }
  }, 120_000);

  it("says which origin the page is actually on, before anything is photographed", async () => {
    const adapter = adapterFor(origin);
    try {
      await adapter.open(`${origin}/private`, "desktop");
      expect(await adapter.currentOrigin()).toBe(new URL(origin).origin);
      await adapter.close();
      // A browser that has gone cannot vouch for a page, and says so.
      await expect(adapter.currentOrigin()).rejects.toThrow(/not open/i);
    } finally {
      await adapter.close();
    }
  }, 120_000);

  it("keeps saying the browser is not open, with a bound, once it has closed", async () => {
    const adapter = adapterFor(origin);
    await adapter.open(`${origin}/private`, "desktop");
    await adapter.close();
    const after = await adapter.captureMasked({ timeoutMs: 500 });
    expect("ref" in after).toBe(false);
    if ("ref" in after) throw new Error("a closed browser produced a screenshot");
    expect(after.unavailableReason).toContain("The browser is not open");
  }, 120_000);
});
