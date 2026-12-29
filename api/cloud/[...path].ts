/**
 * Forwards /api/cloud/* to the private backend. The path the browser called is
 * rebuilt from the catch-all segments and handed to the shared gateway, which
 * mints the Google ID token and relays the backend's answer unchanged.
 */
import { forwardToBackend, tokenMinterFromEnv } from "../_gateway.js";

export const config = { runtime: "nodejs" };

export default async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname; // Vercel preserves the real path, e.g. /api/cloud/runs
  const oidc = request.headers.get("x-vercel-oidc-token") ?? process.env["VERCEL_OIDC_TOKEN"] ?? undefined;
  const mint = await tokenMinterFromEnv(process.env, oidc);
  if (mint === null) {
    return new Response(JSON.stringify({ reason: "The backend is not configured for this deployment." }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  return forwardToBackend(request, {
    backendBase: process.env["SHIPCHECK_BACKEND_URL"] ?? "",
    path: path + url.search,
    mint,
  });
}
