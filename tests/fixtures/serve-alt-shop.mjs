/** Serves the alternate storefront on its own origin, for tests only. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env["ALT_SHOP_PORT"] ?? "4325");

createServer(async (request, response) => {
  if (request.url === "/slow-redirect") {
    response.writeHead(302, { location: "http://127.0.0.1:4319/" });
    response.end();
    return;
  }
  try {
    const body = await readFile(join(here, "alt-shop/index.html"));
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(body);
  } catch {
    response.writeHead(404).end("not found");
  }
}).listen(port, "127.0.0.1", () => {
  console.log(`alt shop on http://127.0.0.1:${String(port)}`);
});
