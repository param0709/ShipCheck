import { useState } from "react";

import { WorkspaceFrame } from "./WorkspaceFrame.js";

/**
 * Signing in to the hosted service.
 *
 * Nothing secret reaches this page. The credential is whatever the deployment
 * is configured to accept — a Google identity token, or an invite code for a
 * trial — and it is checked by the server, which answers with an HttpOnly
 * session cookie that no script can read. The service's own token never
 * appears here, in the bundle, in the address or in storage.
 */
export function CloudSignIn(): JSX.Element {
  const [credential, setCredential] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "failed" | "unavailable">("idle");

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault();
    setState("sending");
    try {
      const response = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ credential }),
      });
      if (response.ok) {
        // The cookie is set; the workspace asks the server again from scratch.
        globalThis.location.reload();
        return;
      }
      setState(response.status === 503 ? "unavailable" : "failed");
    } catch {
      setState("failed");
    }
  };

  return (
    <WorkspaceFrame projectName="New project" mode="external" step={1} completed={[]}>
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight">Sign in to run a test</h1>
        <p className="mt-3 text-muted">
          ShipCheck runs your test in its own isolated browser, so a run belongs to the person who
          started it. Signing in is what ties your runs, their reports and their evidence to you.
        </p>
        <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-3">
          <label htmlFor="credential" className="block text-sm font-medium">
            Access credential
          </label>
          <input
            id="credential"
            type="password"
            autoComplete="one-time-code"
            value={credential}
            onChange={(event) => {
              setCredential(event.target.value);
            }}
            className="w-full rounded-card border border-hairline px-3 py-2 font-mono text-sm"
            placeholder="Paste the code or identity token for this deployment"
          />
          <button
            type="submit"
            disabled={credential.trim() === "" || state === "sending"}
            className="rounded-card bg-action px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {state === "sending" ? "Checking…" : "Sign in"}
          </button>
        </form>
        {state === "failed" ? (
          <p role="alert" className="mt-4 text-sm text-muted">
            That was not accepted. Check the credential for this deployment and try again.
          </p>
        ) : null}
        {state === "unavailable" ? (
          <p role="alert" className="mt-4 text-sm text-muted">
            This deployment has no sign-in configured yet, so nobody can start a hosted run. An
            operator sets the session secret and the sign-in method on the service.
          </p>
        ) : null}
      </div>
    </WorkspaceFrame>
  );
}
