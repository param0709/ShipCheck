import { useEffect, useState } from "react";

/**
 * Where this page is running.
 * - checking: a loopback page still waiting for the local agent to answer
 * - hosted: no local agent behind this page, so only the demo can run
 * - locked: the local agent is there, but this tab lacks its launch capability
 * - connected: the local agent accepted this tab's capability
 * - cloud: the hosted service runs tests itself, and this person is signed in
 * - signin: the hosted service runs tests itself, but nobody is signed in here
 */
export type RuntimeState = "checking" | "hosted" | "locked" | "connected" | "cloud" | "signin";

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
  // Every page asks the server what it is talking to. A hosted page may be the
  // cloud service, which executes runs itself, or the static public site,
  // which executes nothing.
  void hostname;
  return "checking";
}

/** Asks the server itself. A loopback address alone does not prove the agent is there. */
export async function detectRuntime(
  hostname: string,
  capability: string | null,
  request: typeof fetch = fetch,
): Promise<RuntimeState> {
  void hostname;
  let runtime: string | undefined;
  try {
    const health = await request("/api/health");
    const body = (await health.json()) as { service?: string; runtime?: string };
    if (!health.ok) return "hosted";
    runtime = body.runtime ?? (body.service === "shipcheck-local" ? "desktop" : undefined);
    if (runtime === undefined) return "hosted";
  } catch {
    // A static server answers with the page itself, which is not JSON.
    return "hosted";
  }

  if (runtime === "cloud") {
    // The hosted service runs the test itself. Whether this person may start
    // one is a question about their session, not about this machine.
    try {
      const me = await request("/api/auth/me", { headers: { accept: "application/json" } });
      return me.ok ? "cloud" : "signin";
    } catch {
      return "signin";
    }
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
 * Where "Test My Website" and "Get Started" lead: the workspace, wherever you
 * are. The hosted site prepares the whole run and hands the run itself to the
 * local app, which is the only place that can drive another website.
 */
export function startHref(): string {
  return localHref("/workspace");
}

/** A section of the public page, reachable from any route. */
export function sectionHref(section: "features" | "how-it-works"): string {
  const home = localHref("/");
  return `${home}${home.includes("?") ? "" : ""}#${section}`;
}
