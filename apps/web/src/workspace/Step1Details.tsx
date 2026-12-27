import { readSiteUrl } from "./site-url.js";
import { useSession } from "./session.js";

export function Step1Details(): JSX.Element {
  const session = useSession();
  const ready =
    session.projectName.trim() !== "" &&
    session.url.trim() !== "" &&
    (session.mode === "demo" || session.authorised);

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
            session.setField({ url: site.url });
          }
          session.goTo(2);
        }}
      >
        <div>
          <label htmlFor="project-name" className="block text-sm font-medium">
            Website name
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
          <div className="flex items-start gap-3 rounded-card border border-hairline p-4">
            <input
              id="authorised"
              type="checkbox"
              checked={session.authorised}
              onChange={(event) => {
                session.setField({ authorised: event.target.checked });
              }}
              className="mt-1 h-4 w-4"
            />
            <label htmlFor="authorised" className="text-sm">
              I own this website or have written permission to test it.
            </label>
          </div>
        ) : null}

        <button
          type="submit"
          disabled={!ready}
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white disabled:opacity-40"
        >
          Continue to the document <span aria-hidden="true">→</span>
        </button>
      </form>
    </div>
  );
}
