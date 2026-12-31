/**
 * Forwards GET /api/health to the private backend, so the page can ask what it
 * is talking to. Without this the hosted page cannot tell that a cloud service
 * stands behind it and offers the demonstration only.
 */
import { forwardToBackend, tokenMinterFromEnv } from "./_gateway.js";

export const config = { runtime: "nodejs" };

export default async function handler(request: Request): Promise<Response> {
  if (request.method !== "GET") return new Response(null, { status: 405 });
  const oidc = request.headers.get("x-vercel-oidc-token") ?? process.env["VERCEL_OIDC_TOKEN"] ?? undefined;
  const mint = await tokenMinterFromEnv(process.env, oidc);
  if (mint === null) {
    return new Response(JSON.stringify({ reason: "The backend is not configured for this deployment." }), {
      status: 503,
      headers: { "content-type": "application/json; charset=utf-8" },
    });
  }
  return forwardToBackend(request, { backendBase: process.env["SHIPCHECK_BACKEND_URL"] ?? "", path: "/api/health", mint });
}
