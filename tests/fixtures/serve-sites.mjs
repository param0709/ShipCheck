/** Serves the cross-site fixtures on one origin, for tests only. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env["SITES_PORT"] ?? "4326");

/** Only these pages are served, by exact name. */
const PAGES = new Set([
  "usd",
  "eur",
  "js",
  "info",
  "ambiguous",
  "shop",
  "broken",
  "listing",
  // Sites G to I: a jobs directory, a help centre and a course catalogue,
  // none of which sells anything.
  "careers",
  "help",
  "courses",
  // 7C.3A: an unfamiliar portal whose jobs and role detail are reached only by
  // following discovered navigation, and a page where no recovery can succeed.
  "journey-home",
  "journey-jobs",
  "journey-role",
  "journey-about",
  "journey-help",
  "stuck",
  // 7C.3B: verdict-integrity fixtures. Each listing opens a role detail that
  // either shows a salary value, omits it, or shows the label with no value;
  // plus a listing that opens the wrong page (an About page that happens to
  // mention a salary) and a navigation-only flow with no required content.
  "vr-jobs-full",
  "vr-jobs-missing",
  "vr-jobs-empty",
  "vr-jobs-wrong",
  "vr-role-full",
  "vr-role-missing",
  "vr-role-empty",
  "vr-about",
  "vr-nav-home",
  "vr-nav-positions",
]);

createServer(async (request, response) => {
  const path = new URL(request.url ?? "/", `http://127.0.0.1:${String(port)}`).pathname;
  const name = path.replace(/^\/+/, "").replace(/\/+$/, "");
  if (!PAGES.has(name)) {
    response.writeHead(404, { "content-type": "text/plain" }).end("not found");
    return;
  }
  try {
    const body = await readFile(join(here, "sites", `${name}.html`));
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(body);
  } catch {
    response.writeHead(404, { "content-type": "text/plain" }).end("not found");
  }
// Loopback by default, which is what the test suite wants. A container that
// serves these fixtures to a sibling container sets SITES_HOST=0.0.0.0; it is
// never set outside that controlled local setup.
}).listen(port, process.env["SITES_HOST"] ?? "127.0.0.1", () => {
  console.log(`cross-site fixtures on http://127.0.0.1:${String(port)}`);
});
