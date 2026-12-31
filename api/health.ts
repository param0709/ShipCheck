/**
 * Forwards GET /api/health to the private backend, so the page can ask what it
 * is talking to. Without this the hosted page cannot tell that a cloud service
 * stands behind it.
 */
import { gatewayResponse } from "./_gateway.js";

export const config = { runtime: "nodejs" };

export default {
  async fetch(request: Request): Promise<Response> {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { allow: "GET, HEAD" } });
    }
    return gatewayResponse(request, "/api/health");
  },
};
