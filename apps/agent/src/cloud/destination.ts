import type { PageContextPolicy } from "./page-context.js";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

/**
 * Where a cloud run may point a browser.
 *
 * A document under test is written by the customer, and the origin comes with
 * it, so the origin is untrusted input that decides where a browser inside our
 * own network will connect. Two things follow. First, only a publicly
 * reachable http(s) address is allowed. Second, the name must be resolved and
 * every address it resolves to checked, because a public name can point at
 * 169.254.169.254 or at a private range.
 *
 * This is one layer of several. It does not replace an egress control on the
 * network itself, and the runbook states what that control has to be.
 */

export interface DestinationRefusal {
  readonly reason: string;
  /** A sentence for the person, naming no internal detail. */
  readonly detail: string;
}

const BLOCKED_NAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata",
  "metadata.google.internal",
  "metadata.goog",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

const BLOCKED_SUFFIXES = [".internal", ".local", ".localdomain", ".svc", ".cluster.local", ".onion"];

/** Whether one address is somewhere a public website could never legitimately be. */
export function isRestrictedAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const parts = address.split(".").map((part) => Number.parseInt(part, 10));
    const [a = 0, b = 0] = parts;
    if (a === 0) return true; // this network
    if (a === 10) return true; // private
    if (a === 127) return true; // loopback
    if (a === 169 && b === 254) return true; // link-local, including the metadata endpoint
    if (a === 172 && b >= 16 && b <= 31) return true; // private
    if (a === 192 && b === 168) return true; // private
    if (a === 192 && b === 0) return true; // protocol assignments and documentation
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
    if (a >= 224) return true; // multicast and reserved
    return false;
  }
  if (version === 6) {
    const value = address.toLowerCase();
    if (value === "::" || value === "::1") return true;
    if (value.startsWith("fe80")) return true; // link-local
    if (value.startsWith("fc") || value.startsWith("fd")) return true; // unique local
    if (value.startsWith("ff")) return true; // multicast
    // An IPv4 address wearing an IPv6 coat is still that address.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/u.exec(value);
    if (mapped?.[1] !== undefined) return isRestrictedAddress(mapped[1]);
    return false;
  }
  return false;
}

export function isRestrictedHostname(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/u, "");
  if (BLOCKED_NAMES.has(name)) return true;
  if (BLOCKED_SUFFIXES.some((suffix) => name.endsWith(suffix))) return true;
  // A bare name with no dot is an internal service name inside a cluster.
  if (!name.includes(".") && isIP(name) === 0) return true;
  return isRestrictedAddress(name.replace(/^\[|\]$/gu, ""));
}

/**
 * Whether a cloud run may be pointed at this address, checked without any
 * network access. Name resolution is a second step, because it can fail and
 * because a name can change what it answers.
 */
export function checkDestinationShape(target: string): DestinationRefusal | null {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { reason: "unparseable", detail: "That is not a web address." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { reason: "scheme", detail: "Only http and https addresses can be tested." };
  }
  if (url.username !== "" || url.password !== "") {
    return {
      reason: "credentials_in_url",
      detail: "Remove the username and password from the address; ShipCheck will not carry credentials in a URL.",
    };
  }
  if (isRestrictedHostname(url.hostname)) {
    return {
      reason: "restricted_destination",
      detail:
        "A cloud run can only reach a publicly available website. This address is a local, private or internal one — run it with the local ShipCheck app instead.",
    };
  }
  return null;
}

/**
 * The same check, after resolving the name. Every address the name answers
 * with must be acceptable: one private answer among several is enough to
 * refuse, because that is the one a browser might use.
 */
export async function checkDestination(
  target: string,
  resolve: (hostname: string) => Promise<readonly string[]> = defaultResolve,
): Promise<DestinationRefusal | null> {
  const shape = checkDestinationShape(target);
  if (shape !== null) return shape;
  const hostname = new URL(target).hostname.replace(/^\[|\]$/gu, "");
  if (isIP(hostname) !== 0) return null;
  let addresses: readonly string[];
  try {
    addresses = await resolve(hostname);
  } catch {
    return {
      reason: "unresolvable",
      detail: "That address could not be resolved, so ShipCheck will not point a browser at it.",
    };
  }
  if (addresses.length === 0) {
    return { reason: "unresolvable", detail: "That address resolves to nothing." };
  }
  if (addresses.some((address) => isRestrictedAddress(address))) {
    return {
      reason: "restricted_destination",
      detail:
        "That name resolves to a private or internal address, so a cloud run will not open it. Use the local ShipCheck app for a site on your own machine or network.",
    };
  }
  return null;
}

async function defaultResolve(hostname: string): Promise<readonly string[]> {
  const answers = await lookup(hostname, { all: true, verbatim: true });
  return answers.map((answer) => answer.address);
}

/**
 * The deployment's own gate on who may be tested.
 *
 * Until the infrastructure's egress restrictions have been verified on the
 * running deployment, arbitrary customer addresses stay disabled and only the
 * origins this deployment explicitly authorises may be targeted. That is what
 * makes a deployment verifiable — a fixture of one's own can be tested — without
 * making it a general-purpose fetcher for anybody with a session.
 *
 * Both the service and the worker call this, so a run that somehow reached a
 * worker without passing the gate is refused there too.
 */
export interface ExecutionPolicy {
  readonly externalExecutionEnabled: boolean;
  readonly authorisedOrigins: readonly string[];
  /** Whether page content may go to a model. Absent means no. */
  readonly pageContext?: PageContextPolicy;
}

export function parseAuthorisedOrigins(value: string): readonly string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .map((entry) => {
      try {
        return new URL(entry).origin;
      } catch {
        return "";
      }
    })
    .filter((entry) => entry !== "");
}

export function checkExecutionPolicy(url: string, policy: ExecutionPolicy): DestinationRefusal | null {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    return { reason: "scheme", detail: "That is not an address ShipCheck can open." };
  }
  if (policy.authorisedOrigins.includes(origin)) return null;
  if (policy.externalExecutionEnabled) return null;
  return {
    reason: "not_authorised",
    detail:
      "This deployment is not yet cleared to test addresses of its own choosing. " +
      "Until its network isolation has been verified it can only test the sites it is " +
      "explicitly authorised for, so this run was not started.",
  };
}
