import { useEffect, useState } from "react";

/**
 * Where this page is running.
 * - checking: a loopback page still waiting for the local agent to answer
 * - hosted: no local agent behind this page, so only the demo can run
 * - locked: the local agent is there, but this tab lacks its launch capability
 * - connected: the local agent accepted this tab's capability
 */
export type RuntimeState = "checking" | "hosted" | "locked" | "connected";

const LOOPBACK = new Set(["127.0.0.1", "localhost"]);

/**
 * The capability from the address the terminal printed. It is only ever read
 * from this tab's own URL: never stored, never fetched, never guessed.
 */
export function launchCapability(search: string = globalThis.location?.search ?? ""): string | null {
  const value = new URLSearchParams(search).get("cap");
  return value === null || value === "" ? null : value;
}

/** Keeps the capability on an internal link, so moving between pages keeps the session. */
export function localHref(path: string, search?: string): string {
  const capability = launchCapability(search);
  return capability === null ? path : `${path}?cap=${encodeURIComponent(capability)}`;
}

export function initialRuntime(hostname: string): RuntimeState {
  return LOOPBACK.has(hostname) ? "checking" : "hosted";
}

/** Asks the server itself. A loopback address alone does not prove the agent is there. */
export async function detectRuntime(
  hostname: string,
  capability: string | null,
  request: typeof fetch = fetch,
): Promise<RuntimeState> {
  if (initialRuntime(hostname) === "hosted") return "hosted";
  try {
    const health = await request("/api/health");
    const body = (await health.json()) as { service?: string };
    if (!health.ok || body.service !== "shipcheck-local") return "hosted";
  } catch {
    // A static server answers with the page itself, which is not JSON.
    return "hosted";
  }
  if (capability === null) return "locked";
  try {
    const session = await request("/api/session", { headers: { "x-shipcheck-capability": capability } });
    return session.ok ? "connected" : "locked";
  } catch {
    return "locked";
  }
}

export function useRuntime(): RuntimeState {
  const [state, setState] = useState<RuntimeState>(() => initialRuntime(window.location.hostname));
  useEffect(() => {
    let current = true;
    void detectRuntime(window.location.hostname, launchCapability()).then((next) => {
      if (current) setState(next);
    });
    return () => {
      current = false;
    };
  }, []);
  return state;
}

/**
 * Where "Test My Website" and "Get Started" lead. Testing a site of your own
 * runs on your Mac, so the hosted site sends you to the install; running
 * locally, it opens the workspace. The demo has its own button beside it.
 */
export function startHref(state: RuntimeState): string {
  return state === "hosted" ? localHref("/install") : localHref("/workspace");
}

/** A section of the public page, reachable from any route. */
export function sectionHref(section: "features" | "how-it-works"): string {
  const home = localHref("/");
  return `${home}${home.includes("?") ? "" : ""}#${section}`;
}
