/**
 * The one function that forwards /api/cloud/* and /api/auth/* to the private
 * backend. vercel.json rewrites both trees here, because a `[...path]` file
 * outside Next.js matches a single segment only: /api/cloud/runs would reach it
 * and /api/cloud/runs/<id>/events would answer 404.
 */
import { gatewayResponse, requestedPath } from "./_gateway.js";

export const config = { runtime: "nodejs" };

export default {
  async fetch(request: Request): Promise<Response> {
    return gatewayResponse(request, requestedPath(request));
  },
};
