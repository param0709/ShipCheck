import { CloudRuns } from "./CloudRuns.js";
import { readSiteUrl } from "./site-url.js";
import { useRuntime } from "../local/runtime.js";
import { useSession } from "./session.js";

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function Step1Details(): JSX.Element {
  const session = useSession();
  const runtime = useRuntime();
  // The address is all this step needs. Permission is confirmed once, inside
  // the plan approval, so there is no second screen and no registration.
  const ready = session.url.trim() !== "";

  return (
    <div className="max-w-2xl">
      <h1 className="text-3xl font-bold tracking-tight">
        {session.mode === "demo" ? "Website details" : "Test my website"}
      </h1>
      <p className="mt-3 text-muted">
        {session.mode === "demo"
          ? "The demo tests VoltCart, a small shop that runs in this page. Nothing you do here reaches another site."
          : "Testing is temporary. ShipCheck opens a fresh browser, works through the plan you approve and keeps nothing afterwards."}
      </p>

      <form
        className="mt-8 space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          if (session.mode === "external") {
            const site = readSiteUrl(session.url);
            if (!site.ok) {
              session.setError(site.remedy);
              return;
            }
            // A name is a convenience, not a question worth asking: the host
            // the person typed is the obvious one.
            session.setField({
              url: site.url,
              ...(session.projectName.trim() === "" ? { projectName: hostOf(site.url) } : {}),
            });
          }
          session.goTo(2);
        }}
      >
        <div>
          <label htmlFor="project-name" className="block text-sm font-medium">
            Website name <span className="font-normal text-muted">(optional)</span>
          </label>
          <input
            id="project-name"
            value={session.projectName}
            onChange={(event) => {
              session.setField({ projectName: event.target.value });
            }}
            className="mt-1 w-full rounded-card border border-hairline px-3 py-2"
          />
        </div>

        <div>
          <label htmlFor="project-url" className="block text-sm font-medium">
            Address
          </label>
          <input
            id="project-url"
            value={session.url}
            readOnly={session.mode === "demo"}
            inputMode="url"
            placeholder="https://shop.example.com"
            onChange={(event) => {
              session.setField({ url: event.target.value });
            }}
            className="mt-1 w-full rounded-card border border-hairline px-3 py-2 font-mono text-sm read-only:bg-[#F9FAFB]"
          />
        </div>

        <div>
          <label htmlFor="project-description" className="block text-sm font-medium">
            What the site does <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea
            id="project-description"
            rows={3}
            value={session.description}
            onChange={(event) => {
              session.setField({ description: event.target.value });
            }}
            className="mt-1 w-full rounded-card border border-hairline px-3 py-2"
          />
        </div>

        {session.mode === "external" ? (
          <p className="rounded-card border border-hairline p-4 text-sm text-muted">
            Testing this shop needs your permission to test it, not an account on it. You confirm
            that once, when you approve the plan.
            {runtime === "hosted"
              ? " You can prepare the whole run here. The run itself drives a real Chrome window, so it happens on your own Mac."
              : ""}
            {runtime === "cloud"
              ? " ShipCheck runs this test in its own isolated browser in the cloud, so you need nothing installed. The site has to be reachable from the internet."
              : ""}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={!ready}
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          Continue to the document <span aria-hidden="true">→</span>
        </button>
      </form>
      {runtime === "cloud" ? <CloudRuns /> : null}
    </div>
  );
}
