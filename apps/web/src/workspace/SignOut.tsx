import { useState, type JSX } from "react";

import { useSession } from "./session.js";
import { writeHeaders } from "../run/cloud-transport.js";
import { localHref } from "../local/runtime.js";

/**
 * Signing out of the hosted service.
 *
 * Two things have to happen, and the order matters. The service revokes the
 * session, so the cookie it issued stops being accepted by every instance —
 * that is the half that makes a sign-out true rather than cosmetic. Then this
 * page throws away everything it was holding: the project, the requirements,
 * the plan, the report and every screenshot in it. A report left on screen
 * after a sign-out is a disclosure to whoever uses the machine next.
 *
 * It is a write, so it carries the CSRF token like every other write. If the
 * service refuses or cannot be reached, the local state is NOT cleared and the
 * person is told — telling them they are signed out while the session is still
 * live would be the one genuinely dangerous outcome.
 */
export function SignOut(): JSX.Element {
  const reset = useSession((state) => state.reset);
  const [state, setState] = useState<"idle" | "sending" | "failed">("idle");

  const signOut = async (): Promise<void> => {
    setState("sending");
    let response: Response;
    try {
      response = await fetch("/api/auth/session", { method: "DELETE", headers: writeHeaders() });
    } catch {
      setState("failed");
      return;
    }
    if (!response.ok) {
      setState("failed");
      return;
    }
    // The service has revoked it. Now nothing of this person's run stays on
    // the screen or in this tab.
    reset();
    // A full navigation, so no component keeps a copy of the report in a
    // closure and the runtime check runs again from the top.
    window.location.assign(localHref("/workspace"));
  };

  return (
    <span className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => {
          void signOut();
        }}
        disabled={state === "sending"}
        className="text-muted hover:text-ink disabled:opacity-40"
      >
        {state === "sending" ? "Signing out…" : "Sign out"}
      </button>
      {state === "failed" ? (
        <span role="alert" className="text-xs text-[#B42318]">
          Could not sign out. You are still signed in.
        </span>
      ) : null}
    </span>
  );
}
