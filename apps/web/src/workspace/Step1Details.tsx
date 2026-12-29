import { useState } from "react";
import { CloudRuns } from "./CloudRuns.js";
import { readSiteUrl } from "./site-url.js";
import { assessCapability, reviewAddress } from "./capability.js";
import { readPlanFile } from "./plan-file.js";
import { useRuntime } from "../local/runtime.js";
import { useSession } from "./session.js";

/**
 * Picks up a plan reviewed somewhere this page could not run it. The hosted
 * site can read a document and plan a run but cannot drive another website, so
 * without this the person had to upload the same document again here and
 * review the same requirements a second time.
 */
function OpenReviewedPlan(): JSX.Element {
  const session = useSession();
  const [problem, setProblem] = useState<string | null>(null);
  const [notes, setNotes] = useState<readonly string[]>([]);

  return (
    <section className="mt-10 rounded-card border border-hairline p-5">
      <h2 className="text-lg font-bold">Open a reviewed plan</h2>
      <p className="mt-2 text-sm text-muted">
        Already reviewed this document somewhere else? Open the plan file instead of starting
        again. Your requirements, tests and preferences come with it. Your permission to test the
        site does not: you confirm that here, before anything runs.
      </p>
      <input
        type="file"
        accept=".json,application/json"
        aria-label="Plan file"
        className="mt-3 block w-full text-sm"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file === undefined) return;
          setProblem(null);
          setNotes([]);
          void readPlanFile(file).then((result) => {
            if (!result.ok) {
              setProblem(result.remedy);
              return;
            }
            setNotes(result.notes);
            session.importPlan(result.plan);
          });
        }}
      />
      {problem === null ? null : (
        <p role="alert" className="mt-3 text-sm text-[#B42318]">
          {problem}
        </p>
      )}
      {notes.map((note) => (
        <p key={note} role="status" className="mt-2 text-sm text-[#B54708]">
          {note}
        </p>
      ))}
    </section>
  );
}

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
  // What can actually happen with this address, decided here rather than after
  // the person has uploaded a document and approved a plan.
  const normalised = session.mode === "external" ? readSiteUrl(session.url) : null;
  const address = reviewAddress(normalised?.ok === true ? normalised.url : session.url);
  const capability = assessCapability({
    runtime,
    mode: session.mode,
    url: normalised?.ok === true ? normalised.url : "",
  });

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
            // The path, fragment and ordinary query parameters the person
            // typed are kept exactly: a run that starts at the front page when
            // the requirement is about /careers tests the wrong page.
            const reviewed = reviewAddress(site.url);
            session.setField({
              url: reviewed.url,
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
          <div
            className={`rounded-card border p-4 text-sm ${
              capability.place === "blocked"
                ? "border-[#FDA29B] bg-[#FEF3F2] text-[#B42318]"
                : "border-hairline text-muted"
            }`}
            role={capability.place === "blocked" ? "alert" : "status"}
          >
            <p className="font-semibold">{capability.summary}</p>
            {capability.action === null ? null : <p className="mt-1">{capability.action}</p>}
            {capability.detail === null ? null : <p className="mt-1">{capability.detail}</p>}
            <p className="mt-2">
              Testing a site needs your permission to test it, not an account on it. You confirm
              that once, when you approve the plan.
            </p>
            {address.removedParameters.length > 0 ? (
              <p className="mt-2 text-[#B54708]">
                {address.removedParameters.join(", ")} looks like a credential, so it was taken out
                of the address. The run opens{" "}
                <span className="font-mono">{address.url}</span>.
              </p>
            ) : null}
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
      {session.mode === "external" ? <OpenReviewedPlan /> : null}
      {runtime === "cloud" ? <CloudRuns /> : null}
    </div>
  );
}
