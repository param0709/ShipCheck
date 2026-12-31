/**
 * The server-side gateway that lets the Vercel frontend reach the private
 * Cloud Run backend, as described in docs/runbook-cloud.md §15.
 *
 * The browser never holds a Google credential. It calls the Vercel app's own
 * `/api/cloud/*` and `/api/auth/*`; this function mints a short-lived Google
 * ID token for the backend's audience and forwards the request with it. The
 * person's own ShipCheck session cookie and CSRF token travel on unchanged, so
 * the backend still decides whose run is whose: the Google token proves which
 * machine may knock, the cookie proves which person is asking, and the backend
 * needs both.
 *
 * A file whose name begins with `_` is not a route, so this module is shared by
 * the `/api/cloud` and `/api/auth` handlers rather than served itself. The
 * scheduler and administrative routes (`/api/internal/*`) are never forwarded:
 * they have no function on Vercel, and this gateway refuses them as well.
 *
 * Nothing here is specific to a live Google project. The token minter is an
 * interface, so the forwarding is proved against a controlled backend and a
 * stub minter, and the real minter is exercised only where federation or a key
 * is actually configured.
 */

/** Mints a Google ID token for a Cloud Run audience, without a key in the browser. */
export interface TokenMinter {
  idTokenFor(audience: string, signal?: AbortSignal): Promise<string>;
}

/** What a gateway handler needs to forward one request. */
export interface GatewayOptions {
  /** The backend's base URL, e.g. https://shipcheck-xxxx.a.run.app. No trailing slash needed. */
  readonly backendBase: string;
  /** The path under the backend to call, beginning with a slash, e.g. /api/cloud/runs. */
  readonly path: string;
  /** Mints the Google ID token. The audience is the backend base. */
  readonly mint: TokenMinter;
  /** How long to wait for the backend before giving up. */
  readonly timeoutMs?: number;
  /** The largest request body to forward, in bytes. */
  readonly maxBodyBytes?: number;
  /** The fetch used to reach the backend; injected so a test can supply its own. */
  readonly fetch?: typeof fetch;
}

/** Vercel's default function body limit; the backend enforces its own tighter inline limit. */
const DEFAULT_MAX_BODY_BYTES = 4_500_000;
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Headers that belong to one hop and must not be forwarded, plus the ones this
 * gateway sets itself. Everything else the browser sent is passed through, so
 * the cookie, the CSRF header and the accepts travel unchanged.
 */
const DROP_FROM_REQUEST = new Set([
  "host",
  "connection",
  "keep-alive",
  "transfer-encoding",
  "upgrade",
  "proxy-authorization",
  "proxy-authenticate",
  "te",
  "trailer",
  // Set by this gateway, never taken from the browser.
  "authorization",
  "x-vercel-oidc-token",
  "content-length",
]);

/** Response headers that describe this hop and must not be relayed verbatim. */
const DROP_FROM_RESPONSE = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

/**
 * True for a path this gateway is allowed to forward. Only the person-facing
 * cloud and auth routes are proxied; the scheduler and admin routes stay
 * private, and the assistant and intent routes are served by their own Vercel
 * functions, not here.
 */
export function isForwardablePath(path: string): boolean {
  if (path.startsWith("/api/internal/")) return false;
  return path === "/api/health" || path.startsWith("/api/cloud/") || path === "/api/cloud" || path.startsWith("/api/auth/");
}

/** Joins the backend base and a path into one URL, with exactly one slash between. */
export function backendUrl(base: string, path: string): string {
  const root = base.replace(/\/+$/u, "");
  const tail = path.startsWith("/") ? path : `/${path}`;
  return `${root}${tail}`;
}

/** True when the path, as the backend will actually see it, may be forwarded. */
function resolvesInside(base: string, path: string): boolean {
  try {
    const root = new URL(base);
    const target = new URL(backendUrl(base, path));
    const prefix = root.pathname.replace(/\/+$/u, "");
    return target.origin === root.origin && isForwardablePath(target.pathname.slice(prefix.length));
  } catch {
    return false;
  }
}

/**
 * The backend path one request asks for, query included, or null when it asks
 * for nothing this gateway serves. A rewritten request carries the path in
 * `__route` and `__path`; an unrewritten one carries it in its own pathname.
 */
export function requestedPath(request: Request): string | null {
  // The base only matters if a runtime ever hands over a bare path.
  const url = new URL(request.url, "http://gateway.invalid");
  const route = url.searchParams.get("__route");
  const rest = url.searchParams.get("__path") ?? "";
  const query = new URLSearchParams(url.searchParams);
  for (const name of ["__route", "__path", "...path"]) query.delete(name);
  const search = query.size === 0 ? "" : `?${query.toString()}`;

  if (route === null) {
    if (url.pathname === "/api/gateway") return null;
    return url.pathname + search;
  }
  if (route !== "cloud" && route !== "auth") return null;
  const segments = rest.split("/").filter((segment) => segment !== "");
  // A "." or ".." would be resolved away before the backend saw it.
  if (segments.some((segment) => segment === "." || segment === "..")) return null;
  return ["/api", route, ...segments.map(encodeURIComponent)].join("/") + search;
}

/** A small JSON reply, used only for the gateway's own errors. */
function gatewayError(status: number, reason: string): Response {
  return new Response(JSON.stringify({ reason }), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

/**
 * Forwards one browser request to the backend and returns the backend's answer
 * unchanged but for the hop-by-hop headers. The status, the content type, the
 * body bytes (a report PDF included) and every Set-Cookie are preserved, so the
 * browser cannot tell a gateway stands between it and the service.
 */
export async function forwardToBackend(request: Request, options: GatewayOptions): Promise<Response> {
  const path = options.path;
  if (!isForwardablePath(path)) {
    return gatewayError(404, "This route is not served here.");
  }
  if (options.backendBase.trim() === "") {
    return gatewayError(503, "The backend is not configured for this deployment.");
  }
  // The ID token's audience is the service URL exactly, without a trailing slash.
  const base = options.backendBase.trim().replace(/\/+$/u, "");
  if (!URL.canParse(base)) {
    return gatewayError(503, "The backend is not configured for this deployment.");
  }
  if (!resolvesInside(base, path)) {
    return gatewayError(404, "This route is not served here.");
  }

  const maxBody = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";

  let body: ArrayBuffer | undefined;
  if (hasBody) {
    const buffer = await request.arrayBuffer();
    if (buffer.byteLength > maxBody) {
      return gatewayError(413, "The request was larger than the gateway forwards.");
    }
    body = buffer;
  }

  // Use one deadline for authentication, backend headers and the complete body.
  const signal = AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const timedOut = (): Response => gatewayError(504, "The backend did not answer in time.");
  let token: string;
  try {
    token = await options.mint.idTokenFor(base, signal);
    signal.throwIfAborted();
  } catch (error) {
    if (signal.aborted) return timedOut();
    // The browser is told only that the gateway could not authenticate to the
    // backend; the detail goes to the server log, never to the browser.
    console.error(`[gateway] token minting failed: ${describe(error)}`);
    return gatewayError(502, "The gateway could not authenticate to the backend.");
  }

  const headers = new Headers();
  request.headers.forEach((value, name) => {
    if (!DROP_FROM_REQUEST.has(name.toLowerCase())) headers.set(name, value);
  });
  headers.set("authorization", `Bearer ${token}`);

  const call = options.fetch ?? fetch;

  const init: RequestInit = { method, headers, redirect: "manual", signal };
  if (body !== undefined) init.body = new Uint8Array(body);
  let upstream: Response;
  try {
    upstream = await call(backendUrl(base, path), init);
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "AbortError")) return timedOut();
    console.error(`[gateway] backend call failed: ${describe(error)}`);
    return gatewayError(502, "The backend could not be reached.");
  }

  // Cloud Run's own refusal is a web page, the application's is JSON. The
  // former means this gateway is not allowed in, which is an outage: passing it
  // on would ask a person to sign in again over a deployment mistake.
  const type = upstream.headers.get("content-type") ?? "";
  if ((upstream.status === 401 || upstream.status === 403) && !type.includes("json")) {
    console.error(`[gateway] the backend platform refused the gateway (${String(upstream.status)})`);
    return gatewayError(502, "The backend refused the gateway.");
  }

  const outHeaders = new Headers();
  upstream.headers.forEach((value, name) => {
    if (name.toLowerCase() === "set-cookie") return;
    if (!DROP_FROM_RESPONSE.has(name.toLowerCase())) outHeaders.set(name, value);
  });
  // Set-Cookie can appear more than once (session and CSRF), and must each be
  // relayed whole rather than folded into one comma-joined line.
  for (const cookie of readSetCookies(upstream)) outHeaders.append("set-cookie", cookie);

  let payload: ArrayBuffer;
  try {
    payload = await upstream.arrayBuffer();
  } catch {
    if (signal.aborted) return timedOut();
    return gatewayError(502, "The backend response was interrupted.");
  }
  return new Response(payload.byteLength === 0 ? null : payload, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}

/** Reads every Set-Cookie from a response, using getSetCookie where the runtime has it. */
function readSetCookies(response: Response): readonly string[] {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  const single = response.headers.get("set-cookie");
  return single === null ? [] : [single];
}

function describe(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/gu, " ").slice(0, 300);
}

/* ----------------------------------------------------------------------- */
/* Minting a Google ID token without a key in the browser                    */
/* ----------------------------------------------------------------------- */

/**
 * Exchanges Vercel's OIDC token for a short-lived Google ID token through
 * Workload Identity Federation, then has a read-nothing invoker service account
 * mint an ID token for the backend's audience. No key is created and nothing
 * long-lived is stored in Vercel. Every step is plain HTTPS, so the function
 * carries no heavy SDK.
 */
export function mintViaWorkloadIdentity(config: {
  readonly oidcToken: string;
  readonly audience: string;
  readonly serviceAccount: string;
  readonly fetch?: typeof fetch;
}): TokenMinter {
  const call = config.fetch ?? fetch;
  return {
    async idTokenFor(audience: string, signal?: AbortSignal): Promise<string> {
      const sts = await call("https://sts.googleapis.com/v1/token", {
        method: "POST",
        signal: signal ?? null,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
          audience: config.audience,
          scope: "https://www.googleapis.com/auth/cloud-platform",
          requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
          subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
          subject_token: config.oidcToken,
        }).toString(),
      });
      const federated = (await sts.json()) as { access_token?: string };
      if (!sts.ok || typeof federated.access_token !== "string") {
        throw new Error(`STS exchange failed (${String(sts.status)})`);
      }
      const url = `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(
        config.serviceAccount,
      )}:generateIdToken`;
      const minted = await call(url, {
        method: "POST",
        signal: signal ?? null,
        headers: {
          authorization: `Bearer ${federated.access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ audience, includeEmail: true }),
      });
      const result = (await minted.json()) as { token?: string };
      if (!minted.ok || typeof result.token !== "string") {
        throw new Error(`generateIdToken failed (${String(minted.status)})`);
      }
      return result.token;
    },
  };
}

/**
 * The fallback, if federation is not set up: a service-account key in a Vercel
 * environment variable. It is a long-lived credential in a third party's store;
 * it is scoped to invoker-only, and recorded as a known weakness. Prefer
 * federation. The key signs a short JWT that Google's token endpoint exchanges
 * for an ID token with the backend as its audience.
 */
export function mintViaServiceAccountKey(config: {
  readonly key: { client_email: string; private_key: string; token_uri?: string };
  readonly fetch?: typeof fetch;
  readonly sign: (payload: string, privateKey: string) => Promise<string>;
}): TokenMinter {
  const call = config.fetch ?? fetch;
  return {
    async idTokenFor(audience: string, signal?: AbortSignal): Promise<string> {
      const tokenUri = config.key.token_uri ?? "https://oauth2.googleapis.com/token";
      const now = Math.floor(Date.now() / 1000);
      const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
      const claims = base64url(
        JSON.stringify({
          iss: config.key.client_email,
          aud: tokenUri,
          iat: now,
          exp: now + 3600,
          target_audience: audience,
        }),
      );
      const signature = await config.sign(`${header}.${claims}`, config.key.private_key);
      const assertion = `${header}.${claims}.${signature}`;
      const response = await call(tokenUri, {
        method: "POST",
        signal: signal ?? null,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
      });
      const result = (await response.json()) as { id_token?: string };
      if (!response.ok || typeof result.id_token !== "string") {
        throw new Error(`key exchange failed (${String(response.status)})`);
      }
      return result.id_token;
    },
  };
}

function base64url(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

/**
 * Chooses a minter from the environment: Workload Identity Federation when a
 * Vercel OIDC token and the federation settings are present, otherwise the key
 * fallback, otherwise none. Returns null when nothing is configured, so the
 * handler can answer 503 rather than pretend.
 */
export async function tokenMinterFromEnv(
  env: Record<string, string | undefined>,
  oidcToken: string | undefined,
): Promise<TokenMinter | null> {
  const audience = env["SHIPCHECK_WIF_AUDIENCE"]?.trim() ?? "";
  const serviceAccount = env["SHIPCHECK_INVOKER_SA"]?.trim() ?? "";
  if (oidcToken !== undefined && oidcToken.trim() !== "" && audience !== "" && serviceAccount !== "") {
    return mintViaWorkloadIdentity({ oidcToken, audience, serviceAccount });
  }
  const keyJson = env["SHIPCHECK_INVOKER_KEY"]?.trim() ?? "";
  if (keyJson !== "") {
    const key = JSON.parse(keyJson) as { client_email: string; private_key: string; token_uri?: string };
    const { createSign } = await import("node:crypto");
    return mintViaServiceAccountKey({
      key,
      sign: (payload, privateKey) =>
        Promise.resolve(createSign("RSA-SHA256").update(payload).sign(privateKey, "base64url")),
    });
  }
  return null;
}

/**
 * Forwards a request for one backend path using this deployment's settings.
 * Every way it can fail answers with a status and a plain reason, never a
 * crash, so the page can say the service is unavailable and offer a retry.
 */
export async function gatewayResponse(
  request: Request,
  path: string | null,
  env: Record<string, string | undefined> = process.env,
): Promise<Response> {
  if (path === null) return gatewayError(404, "This route is not served here.");
  const oidc = request.headers.get("x-vercel-oidc-token") ?? env["VERCEL_OIDC_TOKEN"] ?? undefined;
  let mint: TokenMinter | null;
  try {
    mint = await tokenMinterFromEnv(env, oidc);
  } catch (error) {
    console.error(`[gateway] the credential settings could not be read: ${describe(error)}`);
    mint = null;
  }
  if (mint === null) return gatewayError(503, "The backend is not configured for this deployment.");
  return forwardToBackend(request, { backendBase: env["SHIPCHECK_BACKEND_URL"] ?? "", path, mint });
}
