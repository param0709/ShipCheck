import { localHref, useRuntime } from "../local/runtime.js";
import { CloudSignIn } from "./CloudSignIn.js";
import { Workspace } from "./Workspace.js";
import { WorkspaceFrame } from "./WorkspaceFrame.js";

/**
 * The external workspace. Everything up to the run itself works in the page;
 * the run needs the testing service, and when that cannot be reached the
 * workspace says so and offers a retry.
 */
export function LocalWorkspace(): JSX.Element | null {
  const runtime = useRuntime();

  if (runtime === "connected" || runtime === "unavailable" || runtime === "cloud") {
    return <Workspace mode="external" />;
  }
  // The hosted service can run the test itself, but a run belongs to a person.
  if (runtime === "signin") return <CloudSignIn />;
  if (runtime !== "locked") return null;

  return (
    <WorkspaceFrame projectName="New project" mode="external" step={1} completed={[]}>
      <div className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight">Open the current link</h1>
        <p role="alert" className="mt-3 text-muted">
          ShipCheck is running, but this tab does not hold the key for this launch. Copy the whole
          address the local app gave you, including the part after{" "}
          <code className="font-mono text-sm">?cap=</code>, and open it in Chrome. Each start gives a
          new address, and older ones stop working.
        </p>
        <p className="mt-4 text-sm text-muted">
          The key keeps other programs and websites from starting tests on your machine.{" "}
          <a href={localHref("/demo")} className="text-action underline">
            Try the demo
          </a>{" "}
          needs no key.
        </p>
      </div>
    </WorkspaceFrame>
  );
}
