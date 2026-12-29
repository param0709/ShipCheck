import { localHref } from "../local/runtime.js";
import { Section } from "../ui/primitives.js";
import { CLONE_COMMANDS, REPO_URL } from "./config.js";

function Commands(): JSX.Element {
  if (REPO_URL === null) {
    return (
      <p
        role="status"
        className="rounded-card border border-hairline bg-[#FFFAEB] px-4 py-3 text-sm text-[#B54708]"
      >
        This build was not given the address of a public repository, so there is nothing honest to
        copy here yet. No untested command is shown in the meantime, and the hosted demo at{" "}
        <a className="font-semibold underline" href={localHref("/demo")}>
          /demo
        </a>{" "}
        runs the whole product in this browser without any install.
      </p>
    );
  }
  return (
    <pre className="overflow-x-auto rounded-card bg-[#101828] p-5 font-mono text-sm text-white">
      <code>{CLONE_COMMANDS(REPO_URL).join("\n")}</code>
    </pre>
  );
}

export function Install(): JSX.Element {
  return (
    <main>
      <div className="mx-auto max-w-shell px-6 py-16">
        <h1 className="max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
          Run ShipCheck on your own computer
        </h1>
        <p className="mt-4 max-w-2xl text-lg text-muted">
          Testing your own site drives a real Chrome window, so it runs on your machine rather than
          on this site. The demo here needs no install at all.
        </p>
        <p className="mt-6 text-sm text-muted">
          On a phone you can read this page and run the demo. The local controls are desktop-only,
          because there is no browser here for them to drive.
        </p>
      </div>

      <Section title="Before you start">
        <ul className="max-w-3xl list-disc space-y-2 pl-5 text-muted">
          <li>
            macOS, Windows or Linux, with Google Chrome already installed. Nothing downloads
            another browser. ShipCheck has been tested on Linux; the commands are the same
            everywhere, and anything macOS-specific is noted where it applies.
          </li>
          <li>Node.js 24.x with npm, and Git.</li>
          <li>
            About 750 MB of disk once installed, measured on a clean checkout: 21 MB of source and
            721 MB of dependencies. The optional ranking model adds 23 MB and is never downloaded
            for you.
          </li>
          <li>A site you own or have written permission to test, reachable without signing in.</li>
        </ul>
      </Section>

      <Section title="Install and start">
        <div className="max-w-3xl space-y-4">
          <Commands />
          <p className="text-muted">
            The start command builds what it needs, serves ShipCheck on a loopback address that only
            your machine can reach, and prints that address. Press Control+C in the same terminal to
            stop it.
          </p>
          <p className="text-muted">
            One thing is optional and it is not downloaded for you.{" "}
            <code className="rounded bg-[#F2F4F7] px-1 font-mono text-sm">npm run fetch:model</code>{" "}
            fetches the 23 MB ranking model, after which controls are matched by meaning rather than
            by wording alone.
          </p>
        </div>
      </Section>

      <Section title="What runs locally">
        <ul className="max-w-3xl list-disc space-y-2 pl-5 text-muted">
          <li>
            Your PDF is read on your machine and never uploaded. A run with the local runner keeps
            the screenshots and the report there too, and nothing is written to a database.
          </li>
          <li>Chrome opens in a fresh, isolated profile, never your own.</li>
          <li>Testing stays inside the origin you authorised. Redirects away from it stop the run.</li>
          <li>Nothing is written to a database, to persistent browser storage or to analytics.</li>
          <li>Closing ShipCheck deletes the temporary files it made, and nothing else.</li>
        </ul>
      </Section>

      <Section title="Limits worth knowing">
        <ul className="max-w-3xl list-disc space-y-2 pl-5 text-muted">
          <li>No sign-in, no CAPTCHA solving, no purchases, no payments, no real submissions.</li>
          <li>Up to 25 tests in a run, 60 seconds per test and 15 minutes of active time.</li>
          <li>Viewports are simulated at 1440 × 900 and 390 × 844. That is not a physical device.</li>
          <li>A requirement ShipCheck cannot test is reported as unchecked, with the reason.</li>
        </ul>
      </Section>

      <Section title="If something goes wrong">
        <ul className="max-w-3xl list-disc space-y-2 pl-5 text-muted">
          <li>Nothing opened: paste the printed address into Chrome yourself.</li>
          <li>The port is busy: stop the other ShipCheck window, or start it again for a new port.</li>
          <li>Chrome is not found: install Chrome, then start ShipCheck again.</li>
          <li>
            You would rather see it working first: <a className="text-action" href={localHref("/demo")}>try the demo</a>.
          </li>
        </ul>
      </Section>
    </main>
  );
}
