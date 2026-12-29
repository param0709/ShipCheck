/** Serves each held-out site on its own loopback port. */
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { SITES } from "./spec.mjs";

export async function serveSites() {
  const servers = await Promise.all(SITES.map((site) => new Promise((resolve, reject) => {
    const server = createServer(async (request, response) => {
      const path = new URL(request.url ?? "/", "http://localhost").pathname;
      const name = path === "/" ? "index.html" : path.startsWith("/vacancy/") ? "vacancy.html" : path.endsWith(".js") ? path.slice(1) : `${path.slice(1)}.html`;
      if (!/^[a-z]+\.(?:html|js)$/u.test(name)) return void response.writeHead(404).end("Not found");
      try {
        const body = await readFile(new URL(`./sites/${site.id}/${name}`, import.meta.url));
        response.writeHead(200, { "content-type": name.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8" }).end(body);
      } catch { response.writeHead(404).end("Not found"); }
    });
    server.on("error", reject);
    server.listen(site.port, "127.0.0.1", () => resolve(server));
  })));
  return () => servers.forEach((server) => { server.closeAllConnections(); server.close(); });
}
