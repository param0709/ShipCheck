import { useEffect, useSyncExternalStore } from "react";

/**
 * Where this page is running.
 * - checking: waiting for the server to say what it is
 * - unavailable: the testing service could not be reached, so nothing can run
 * - locked: the local agent is there, but this tab lacks its launch capability
 * - connected: the local agent accepted this tab's capability
 * - cloud: the hosted service runs tests itself, and this person is signed in
 * - signin: the hosted service runs tests itself, but nobody is signed in here
 */
export type RuntimeState = "checking" | "unavailable" | "locked" | "connected" | "cloud" | "signin";

/**
 * The capability from the address the local app gave. It is only ever read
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

/** A cold start is slower than the gateway's own limit, so this waits a little longer. */
const PROBE_TIMEOUT_MS = 35_000;

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
}

/**
 * Asks the server itself. Anything short of a clear answer is "unavailable":
 * the page never falls back to running somewhere else. A loopback address alone
 * does not prove the local agent is there, and a page that is not on loopback
 * is never treated as one with a local agent, whatever the answer says.
 */
export async function detectRuntime(
  hostname: string,
  capability: string | null,
  request: typeof fetch = fetch,
): Promise<RuntimeState> {
  let runtime: string | undefined;
  try {
    const health = await request("/api/health", { signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
    if (!health.ok) return "unavailable";
    const body = (await health.json()) as { service?: string; runtime?: string };
    runtime = body.runtime ?? (body.service === "shipcheck-local" ? "desktop" : undefined);
  } catch {
    return "unavailable";
  }

  if (runtime === "cloud") {
    // The hosted service runs the test itself. Whether this person may start
    // one is a question about their session, not about this machine.
    try {
      const me = await request("/api/auth/me", {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      });
      if (me.ok) {
        await me.json();
        return "cloud";
      }
      return me.status === 401 || me.status === 403 ? "signin" : "unavailable";
    } catch {
      return "unavailable";
    }
  }

  if (runtime === undefined || !isLoopbackHost(hostname)) return "unavailable";
  if (capability === null) return "locked";
  try {
    const session = await request("/api/session", { headers: { "x-shipcheck-capability": capability } });
    return session.ok ? "connected" : "locked";
  } catch {
    return "locked";
  }
}

/*
 * One answer for the whole page, so that a retry on any screen updates every
 * screen. The previous answer stands while a retry is in flight, which keeps
 * the person's work on screen.
 */
let current: RuntimeState = "checking";
let probing: Promise<void> | null = null;
let asked = false;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notify(): void {
  for (const listener of listeners) listener();
}

/** Asks again. Calls made while one is in flight share it. */
export function refreshRuntime(): Promise<void> {
  asked = true;
  if (probing !== null) return probing;
  probing = detectRuntime(window.location.hostname, launchCapability())
    .then((next) => {
      current = next;
    })
    .finally(() => {
      probing = null;
      notify();
    });
  notify();
  return probing;
}

export function useRuntime(): RuntimeState {
  useEffect(() => {
    if (!asked) void refreshRuntime();
  }, []);
  return useSyncExternalStore(subscribe, () => current);
}

/** True while the server is being asked, for the retry button. */
export function useRuntimeProbing(): boolean {
  return useSyncExternalStore(subscribe, () => probing !== null);
}

/**
 * Where "Test My Website" and "Get Started" lead: the workspace, wherever you
 * are. The plan is prepared in this page and the run happens in the cloud.
 */
export function startHref(): string {
  return localHref("/workspace");
}

/** A section of the public page, reachable from any route. */
export function sectionHref(section: "features" | "how-it-works"): string {
  const home = localHref("/");
  return `${home}${home.includes("?") ? "" : ""}#${section}`;
}
