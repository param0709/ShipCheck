import { useEffect, useState } from "react";

import { refreshRuntime } from "../local/runtime.js";
import { ServiceUnavailable } from "./ServiceUnavailable.js";
import { WorkspaceFrame } from "./WorkspaceFrame.js";

/**
 * Signing in to the hosted service.
 *
 * Nothing secret reaches this page. The credential is whatever the deployment
 * is configured to accept, it is checked by the server, and the server answers
 * with an HttpOnly session cookie that no script can read. The service's own
 * token never appears here, in the bundle, in the address or in storage.
 *
 * What the person is shown depends on how the deployment is configured. A box
 * asking them to "paste the code or identity token" was wrong for everybody: a
 * Google identity token is not something a product manager has, and an
 * invitation code is not a token. The page asks the server which it is.
 */
type Method = "google" | "invite" | "none" | "unknown";

export function CloudSignIn(): JSX.Element {
  const [credential, setCredential] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "failed" | "unconfigured" | "unavailable">("idle");
  const [method, setMethod] = useState<Method>("unknown");
  /** Where this deployment sends a person to sign in, where it has one. */
  const [signInUrl, setSignInUrl] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void fetch("/api/auth/me", { headers: { accept: "application/json" } })
      .then(async (response) => {
        const body = (await response.json().catch(() => ({}))) as {
          signInMethod?: string;
          signInUrl?: string;
        };
        if (!current) return;
        setSignInUrl(typeof body.signInUrl === "string" ? body.signInUrl : null);
        const reported = body.signInMethod;
        setMethod(
          reported === "google" || reported === "invite" || reported === "none"
            ? reported
            : "unknown",
        );
      })
      .catch(() => {
        if (current) setMethod("unknown");
      });
    return () => {
      current = false;
    };
  }, []);

  const send = async (value: string): Promise<void> => {
    setState("sending");
    try {
      const response = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credential: value }),
      });
      if (response.ok) {
        // The cookie is set; asking the server again moves on to the workspace
        // without a reload, so nothing already prepared in this tab is lost.
        await refreshRuntime();
        setState("idle");
        return;
      }
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (body.error === "sign_in_not_configured") setState("unconfigured");
      else setState(response.status >= 500 ? "unavailable" : "failed");
    } catch {
      setState("unavailable");
    }
  };

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    await send(credential);
  };

  return (
    <WorkspaceFrame projectName="New project" mode="external" step={1} completed={[]}>
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight">Sign in to run a test</h1>
        <p className="mt-3 text-muted">
          ShipCheck runs your test in its own isolated browser, so a run belongs to the person who
          started it. Signing in is what ties your runs, their reports and their evidence to you,
          and it is what lets you pick a run up again after you close the tab.
        </p>

        {method === "none" ? (
          <p role="alert" className="mt-6 rounded-card border border-hairline px-4 py-3 text-sm text-[#B54708]">
            This deployment has no sign-in configured, so nobody can start a hosted run yet. Whoever
            runs it sets the session secret and the sign-in method on the service. You can still use
            the demo.
          </p>
        ) : null}

        {method === "google" ? (
          <div className="mt-6 space-y-3">
            <p className="text-sm text-muted">
              This deployment signs you in with your Google account. Nothing is pasted here: the
              sign-in happens with Google and ShipCheck only ever sees the result.
            </p>
            {signInUrl === null ? (
              <p role="alert" className="text-sm text-[#B54708]">
                Sign-in is not finished being set up on this deployment: it expects a Google
                identity but has no sign-in page to send you to. Whoever runs it sets that address.
                You can still use the demo.
              </p>
            ) : (
              <a
                href={signInUrl}
                className="inline-block rounded-card bg-action px-4 py-2 text-sm font-medium text-white"
              >
                Continue with Google
              </a>
            )}
          </div>
        ) : null}

        {method === "invite" || method === "unknown" ? (
          <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-3">
            <label htmlFor="credential" className="block text-sm font-medium">
              Your invitation code
            </label>
            <p className="text-sm text-muted">
              Whoever set this deployment up gave you a code. It is checked by the server and never
              stored, here or there.
            </p>
            <input
              id="credential"
              type="password"
              autoComplete="one-time-code"
              value={credential}
              onChange={(event) => {
                setCredential(event.target.value);
              }}
              className="w-full rounded-card border border-hairline px-3 py-2 font-mono text-sm"
              placeholder="Your invitation code"
            />
            <button
              type="submit"
              disabled={credential.trim() === "" || state === "sending"}
              className="rounded-card bg-action px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {state === "sending" ? "Checking…" : "Sign in"}
            </button>
          </form>
        ) : null}

        {state === "failed" ? (
          <p role="alert" className="mt-4 text-sm text-[#B42318]">
            That was not accepted. Check the code you were given and try again. If it has expired,
            ask for a new one — nothing you have prepared is lost.
          </p>
        ) : null}
        {state === "unavailable" ? (
          <div className="mt-4">
            <ServiceUnavailable
              message="Your code could not be checked because ShipCheck could not reach its cloud service. Press Retry."
              retrying={false}
              onRetry={() => void send(credential)}
            />
          </div>
        ) : null}
        {state === "unconfigured" ? (
          <p role="alert" className="mt-4 text-sm text-[#B54708]">
            This deployment has no sign-in configured yet, so nobody can start a hosted run. Whoever
            runs it sets the session secret and the sign-in method on the service.
          </p>
        ) : null}
      </div>
    </WorkspaceFrame>
  );
}
