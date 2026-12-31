import type { BrowserContext, Page, Request, Route } from "playwright";

import { checkDestinationShape } from "./cloud/destination.js";

/**
 * The network half of the safety rule: while ShipCheck is acting on a page,
 * nothing leaves the browser that could change something on the site, whatever
 * the pressed control is called. Control names are the first gate; this is the
 * one behind it, and it holds when a name is misleading or wrong.
 *
 * What is let through once armed:
 *  - GET, HEAD and OPTIONS requests;
 *  - a same-origin basket change (add to basket, apply a code), only while the
 *    control doing it says so and the address is not a commitment's;
 *  - a same-origin GraphQL read, which by specification changes nothing.
 * Everything else is stopped, including every message a page or one of its
 * workers tries to send over a WebSocket. WebRTC and WebTransport are removed.
 *
 * The page's own loading is not restricted: the guard is armed only after a
 * page has been opened and settled, immediately before ShipCheck touches it.
 */

const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const COMMIT_ADDRESS =
  /(?:order|checkout|pay|book|reserv|subscri|regist|sign-?up|donat|delete|destroy|transfer|confirm|cancel|enrol|apply-now|application)/iu;
/** Added to a worker's address so its script can be recognised; taken off again before it is fetched. */
const WORKER_MARK = "shipcheck-worker";

/** Runs in a worker before its own script: it may receive, never send. */
export const WORKER_PRELUDE =
  "try{if(self.WebSocket)self.WebSocket.prototype.send=function(){};self.WebTransport=undefined;self.RTCPeerConnection=undefined;self.Worker=undefined;}catch(e){}";

/** Runs in every frame before the site's scripts. Self-contained: its source is sent to the browser. */
function hardenPage(input: { readonly mark: string; readonly prelude: string }): void {
  const scope = globalThis as unknown as Record<string, unknown>;
  for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
    try {
      Object.defineProperty(scope, name, { value: undefined, configurable: false, writable: false });
    } catch {
      // Already fixed by the browser; nothing to take away.
    }
  }
  for (const name of ["Worker", "SharedWorker"]) {
    const Original = scope[name] as (new (url: string | URL, options?: unknown) => unknown) | undefined;
    if (Original === undefined) continue;
    const Guarded = function (url: string | URL, options?: unknown): unknown {
      const address = new URL(String(url), document.baseURI);
      // A worker built from text is not fetched, so it is wrapped here.
      if (address.protocol === "blob:" || address.protocol === "data:") {
        const module = typeof options === "object" && options !== null && (options as { type?: string }).type === "module";
        const body = module
          ? `${input.prelude}\nawait import(${JSON.stringify(address.href)});`
          : `${input.prelude}\nimportScripts(${JSON.stringify(address.href)});`;
        return new Original(URL.createObjectURL(new Blob([body], { type: "text/javascript" })), options);
      }
      address.searchParams.append(input.mark, "1");
      return new Original(address.href, options);
    };
    Guarded.prototype = Original.prototype;
    scope[name] = Guarded;
  }
}

/** True for a GraphQL request that only asks a question. */
export function isReadQuery(url: string, body: string | null): boolean {
  if (body === null || body.length > 100_000 || !/graphql/iu.test(new URL(url).pathname)) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return false;
  }
  const all = Array.isArray(parsed) ? parsed : [parsed];
  return all.length > 0 && all.every((entry) => {
    const query = (entry as { query?: unknown } | null)?.query;
    if (typeof query !== "string") return false;
    const text = query.replace(/#[^\n]*/gu, " ").replace(/"(?:[^"\\]|\\.)*"/gu, '""').trim();
    return /^(?:query\b|\{|fragment\b)/u.test(text) && !/\b(?:mutation|subscription)\b/u.test(text);
  });
}

export interface GuardedAction {
  /** Ends the action and says whether the site tried to send something during it. */
  end(): boolean;
}

export class MutationGuard {
  readonly #cloud: () => boolean;
  #armed = false;
  #acting = false;
  #basket = false;
  #stopped = false;
  readonly #installed = new WeakMap<BrowserContext, Promise<void>>();

  /** `cloud` says whether private and internal destinations are refused too. */
  constructor(cloud: () => boolean) {
    this.#cloud = cloud;
  }

  install(page: Page): Promise<void> {
    const context = page.context();
    let ready = this.#installed.get(context);
    if (ready === undefined) {
      ready = this.#install(context, page);
      this.#installed.set(context, ready);
    }
    return ready;
  }

  /** Stops watching while a page is loaded on its own account. */
  disarm(): void {
    this.#armed = false;
    this.#acting = false;
  }

  arm(): void {
    this.#armed = true;
  }

  /** `basket` allows the one kind of change a test makes: what is in the basket. */
  begin(basket: boolean): GuardedAction {
    this.#armed = true;
    this.#acting = true;
    this.#basket = basket;
    this.#stopped = false;
    return {
      end: (): boolean => {
        this.#acting = false;
        this.#basket = false;
        return this.#stopped;
      },
    };
  }

  async #install(context: BrowserContext, page: Page): Promise<void> {
    const source = { mark: WORKER_MARK, prelude: WORKER_PRELUDE };
    await context.addInitScript(hardenPage, source);
    // A page that is already open gets the same treatment from here on.
    await page.evaluate(hardenPage, source).catch(() => undefined);
    await context.route("**/*", (route) => this.#onRequest(route, page));
    await context.routeWebSocket(/.*/u, (socket) => {
      if (this.#cloud() && checkDestinationShape(socket.url().replace(/^ws/u, "http")) !== null) {
        void socket.close();
        return;
      }
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        if (!this.#armed) {
          server.send(message);
          return;
        }
        if (this.#acting) this.#stopped = true;
      });
    });
  }

  async #onRequest(route: Route, page: Page): Promise<void> {
    const request = route.request();
    const address = request.url();
    const inline = address.startsWith("data:") || address.startsWith("blob:") || address === "about:blank";
    if (this.#cloud() && !inline && checkDestinationShape(address) !== null) {
      await route.abort("blockedbyclient");
      return;
    }
    if (!READS.has(request.method()) && this.#armed && !this.#allowed(request, page)) {
      // A beacon is the site counting its visitors, not an entry being sent.
      if (this.#acting && request.resourceType() !== "ping") this.#stopped = true;
      // Answering a form post with "no content" leaves the page where it is.
      if (request.isNavigationRequest()) await route.fulfill({ status: 204 });
      else await route.abort("blockedbyclient");
      return;
    }
    if (address.includes(WORKER_MARK)) {
      try {
        const original = new URL(address);
        original.searchParams.delete(WORKER_MARK);
        const response = await route.fetch({ url: original.href });
        const body = await response.text();
        const strict = /^\s*(?:"use strict"|'use strict');?/u.exec(body)?.[0] ?? "";
        await route.fulfill({ response, body: `${strict}${WORKER_PRELUDE}\n${body.slice(strict.length)}` });
      } catch {
        await route.abort("failed");
      }
      return;
    }
    await route.fallback();
  }

  #allowed(request: Request, page: Page): boolean {
    let target: URL;
    let here: URL;
    try {
      target = new URL(request.url());
      here = new URL(page.url());
    } catch {
      return false;
    }
    if (target.origin !== here.origin) return false;
    if (request.method() === "POST" && isReadQuery(request.url(), request.postData())) return true;
    return this.#basket && !COMMIT_ADDRESS.test(`${target.pathname}${target.search}`);
  }
}
