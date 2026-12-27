import { useState } from "react";
import { localHref, startHref, useRuntime } from "../local/runtime.js";
import { Accordion, Badge, LinkButton, SampleLabel, Section } from "../ui/primitives.js";
import { Preview } from "./Preview.js";
import { Samples } from "./Samples.js";

const CAPABILITIES = [
  {
    title: "PRD understanding",
    body: "Reads a text PDF page by page, keeps each requirement next to the wording it came from, and shows you what it could not resolve.",
  },
  {
    title: "Autonomous testing",
    body: "Works the site the way a person would, choosing controls by what is visible rather than by a selector written for one shop.",
  },
  {
    title: "Business rules",
    body: "Checks thresholds, caps and totals in exact amounts, so ₹500 or more stays distinct from above ₹500.",
  },
  {
    title: "Fulfilment scoring",
    body: "Reports what the original PRD asked for and what the approved scope covered, separately, with unchecked work named.",
  },
  {
    title: "PDF reports",
    body: "Exports one report on request, with evidence, reproduction steps and the reasons anything stayed unverified.",
  },
] as const;

const STEPS = [
  { title: "Connect website", body: "Name the site you are authorised to test and confirm the permission." },
  { title: "Upload PRD", body: "One English text PDF, up to five pages and 5 MB." },
  { title: "Execute tests", body: "Approve the plan once, then watch the run as it happens." },
  { title: "Review findings", body: "Trace each conclusion to the requirement and the evidence behind it." },
] as const;

const INDUSTRIES = [
  {
    id: "ecommerce",
    name: "E-commerce",
    supported: true,
    body: "Catalogue search, cart behaviour, discounts and checkout constraints. This is the only domain ShipCheck can execute against.",
  },
  {
    id: "quick-commerce",
    name: "Quick commerce",
    supported: false,
    body: "Delivery windows and slot rules. Sample requirements only.",
  },
  {
    id: "travel",
    name: "Travel",
    supported: false,
    body: "Fare rules and passenger forms. Sample requirements only.",
  },
  {
    id: "food-delivery",
    name: "Food delivery",
    supported: false,
    body: "Menu availability and order totals. Sample requirements only.",
  },
] as const;

const FAQ = [
  {
    question: "Which sites can ShipCheck test?",
    answer:
      "Authorised e-commerce sites that are reachable over HTTP or HTTPS without signing in, including a site running on your own machine. ShipCheck never signs in, pays, buys or submits a form with real effects.",
  },
  {
    question: "Why does external testing need a local install?",
    answer:
      "Driving a real browser needs a real browser. The hosted site runs the demo in your tab; testing your own site runs Chrome on your Mac, so nothing about your product leaves your machine.",
  },
  {
    question: "What is in the PDF report?",
    answer:
      "The measured summary, both scores, the requirement crosswalk, every test outcome, grouped defects with reproduction steps, masked evidence and the reasons anything stayed unchecked. No release recommendation and no raw logs.",
  },
  {
    question: "What happens to my data?",
    answer:
      "Your PRD is parsed in your own browser or on your own machine. Nothing is stored in a database, written to persistent browser storage or sent to an external AI provider. Reloading the page ends the session.",
  },
  {
    question: "Can I download the report later?",
    answer:
      "No. The report is generated on request from the session you are in, and the file is yours once downloaded. ShipCheck keeps no history.",
  },
] as const;

function Capabilities(): JSX.Element {
  return (
    <div className="grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
      {CAPABILITIES.map((item) => (
        <div key={item.title}>
          <h3 className="text-lg font-bold">{item.title}</h3>
          <p className="mt-2 text-muted">{item.body}</p>
        </div>
      ))}
    </div>
  );
}

function Steps(): JSX.Element {
  return (
    <ol className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
      {STEPS.map((step, index) => (
        <li key={step.title}>
          <span className="font-mono text-sm text-action">{String(index + 1).padStart(2, "0")}</span>
          <h3 className="mt-2 text-lg font-bold">{step.title}</h3>
          <p className="mt-2 text-muted">{step.body}</p>
        </li>
      ))}
    </ol>
  );
}

function Industries(): JSX.Element {
  const [open, setOpen] = useState<string>("ecommerce");
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {INDUSTRIES.map((industry) => {
        const expanded = open === industry.id;
        return (
          <div key={industry.id} className="rounded-card border border-hairline p-5">
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls={`industry-${industry.id}`}
              onClick={() => {
                setOpen(industry.id);
              }}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <span className="text-lg font-bold">{industry.name}</span>
              {industry.supported ? (
                <span className="rounded-full bg-[#ECFDF3] px-3 py-1 text-xs font-semibold text-[#027A48]">
                  Testing supported
                </span>
              ) : (
                <span className="rounded-full bg-[#F2F4F7] px-3 py-1 text-xs font-semibold text-muted">
                  Reference only · testing unavailable
                </span>
              )}
            </button>
            <p id={`industry-${industry.id}`} hidden={!expanded} className="mt-3 text-muted">
              {industry.body}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function Home(): JSX.Element {
  const runtime = useRuntime();
  return (
    <main>
      <div className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-1/2 top-[-120px] h-[320px] w-[760px] -translate-x-1/2 rounded-full bg-[#0055FF]/10 blur-3xl"
        />
        <div className="relative mx-auto max-w-shell px-6 pb-8 pt-16 text-center sm:pt-24">
          <Badge>
            <span aria-hidden="true">✦</span> Agentic AI for Product Managers
          </Badge>
          <h1 className="mx-auto mt-8 max-w-4xl text-[2.75rem] font-bold leading-[1.05] tracking-tight sm:text-6xl lg:text-[4.25rem]">
            Your AI-powered{" "}
            <br />
            product validation agent<span className="text-action">.</span>
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-lg text-muted">
            Upload your PRD, connect your website and let ShipCheck automatically test your product
            against its requirements.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            {runtime === "hosted" ? (
              <>
                <LinkButton href={localHref("/demo")}>
                  <span aria-hidden="true">▷</span> Try Interactive Demo
                </LinkButton>
                <LinkButton href={localHref("/install")} variant="secondary">
                  Install for Mac
                </LinkButton>
              </>
            ) : (
              <>
                <LinkButton href={startHref(runtime)}>
                  Test My Website <span aria-hidden="true">→</span>
                </LinkButton>
                <LinkButton href={localHref("/demo")} variant="secondary">
                  <span aria-hidden="true">▷</span> Try Interactive Demo
                </LinkButton>
              </>
            )}
          </div>
          <p className="mt-6 text-sm text-muted">
            For authorised e-commerce sites. External testing runs on your Mac.
          </p>
        </div>
        <div className="mx-auto mt-10 max-w-shell px-6 pb-16 text-left">
          <Preview />
        </div>
      </div>

      <Section
        title="Checking a PRD by hand does not scale"
        lead="A written requirement and a shipped page drift apart quietly. Reading both, clicking through every rule and writing down what you saw takes a day you do not have before a launch, and the parts you skip are the parts that break."
      >
        <p className="max-w-3xl text-muted">
          ShipCheck does the reading and the clicking, keeps the evidence, and says plainly which
          requirements it could not verify. You still make the call.
        </p>
      </Section>

      <Section id="features" title="What it does">
        <Capabilities />
      </Section>

      <Section id="how-it-works" title="How it works">
        <Steps />
      </Section>

      <Section
        title="Where it applies"
        lead="E-commerce is the only domain ShipCheck can execute against. The others show example requirements so you can see the shape of the work."
      >
        <Industries />
      </Section>

      <Section title="About">
        <div className="max-w-3xl space-y-4 text-muted">
          <p>
            ShipCheck was built to answer one question a product manager asks before every launch:
            does the thing we shipped do what we wrote down?
          </p>
          <p>
            It is deliberately narrow. One domain, one browser, a bounded run, and a report that
            stops at what was observed. Anything it could not check is named rather than rounded up.
          </p>
          <SampleLabel>
            ShipCheck reports observations, never a go or no-go verdict. The launch decision is
            yours.
          </SampleLabel>
        </div>
      </Section>

      <Section
        title="Sample documents"
        lead="Download one of these to see what ShipCheck reads. The VoltCart PRD matches the demo shop."
      >
        <Samples />
      </Section>

      <Section title="Questions">
        <Accordion items={FAQ} />
      </Section>
    </main>
  );
}
