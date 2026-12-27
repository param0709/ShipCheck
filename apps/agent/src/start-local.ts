import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { buildServer, WEB_DIST } from "./server.js";

async function freePort(preferred: number): Promise<number> {
  return new Promise((resolvePort) => {
    const probe = createServer();
    probe.once("error", () => {
      probe.close(() => {
        resolvePort(0);
      });
    });
    probe.listen(preferred, "127.0.0.1", () => {
      probe.close(() => {
        resolvePort(preferred);
      });
    });
  });
}

function openBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  try {
    const child = spawn(command, [url], { stdio: "ignore", detached: true });
    child.on("error", () => {
      /* printed URL is the fallback */
    });
    child.unref();
  } catch {
    /* printed URL is the fallback */
  }
}

async function main(): Promise<void> {
  if (!existsSync(WEB_DIST)) {
    console.error("The web build is missing. Run `npm run start:local`, which builds it.");
    process.exitCode = 1;
    return;
  }
  const port = await freePort(4317);
  if (port === 0) {
    console.log("Port 4317 is busy, perhaps with an earlier ShipCheck. Using another port.");
  }
  const { app, capability } = buildServer(port === 0 ? 0 : port);
  const address = await app.listen({ port, host: "127.0.0.1" });
  const url = `${address}/?cap=${capability.value}`;
  console.log(`ShipCheck is running locally at ${url}`);
  console.log("If the browser did not open, paste that address into Chrome.");
  console.log("Press Control+C to stop. Nothing is sent off this machine.");
  openBrowser(url);

  const shutdown = (): void => {
    void app.close().then(() => {
      process.exit(0);
    });
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

await main();
