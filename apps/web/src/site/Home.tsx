import { localHref, startHref } from "../local/runtime.js";
import { Accordion, Badge, LinkButton, Section } from "../ui/primitives.js";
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

const FAQ = [
  {
    question: "Which sites can ShipCheck test?",
    answer:
      "Any site you are authorised to test that is reachable over HTTP or HTTPS without signing in — a shop, a jobs board, a help centre, a course catalogue, a booking site — including one running on your own machine. ShipCheck never signs in, pays, buys or submits a form with real effects.",
  },
  {
    question: "Where does the test actually run?",
    answer:
      "Driving a real browser needs a real browser. On this site the demo runs in your own tab. Testing your own site runs it either in ShipCheck's isolated browser in the cloud, where your site has to be reachable from the internet, or in Chrome on your own computer through the local runner. ShipCheck tells you which one applies before you upload anything, and the local runner is the only way to test a site on your own machine or network.",
  },
  {
    question: "What is in the PDF report?",
    answer:
      "The measured summary, both scores, the requirement crosswalk, every test outcome, grouped defects with reproduction steps, masked evidence and the reasons anything stayed unchecked. No release recommendation and no raw logs.",
  },
  {
    question: "What happens to my data?",
    answer:
      "Your PRD is always read in your own browser; the file itself is never uploaded. What happens next depends on where the run happens. A run in this tab or on your own computer keeps everything there: nothing is written to a database or to persistent browser storage, and reloading the page ends the session. A cloud run is different, because it has to outlive your tab: the requirements and tests you approved, the address you gave, the progress and the report, including any screenshot the evidence rules allow, are stored privately by ShipCheck and removed automatically after 30 days. Only your signed-in session can read them. Separately, if you ask the assistant a question and agree to it, the report's own records are sent to a model provider to be put into words; that is off until you say yes and is never assumed.",
  },
  {
    question: "Can I download the report later?",
    answer:
      "For a run in this tab or on your own computer, no: the report is generated from the session you are in and the file is yours once downloaded, because nothing is kept. A cloud run does keep its report, so you can open it again from your list of runs until the 30-day retention removes it.",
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

export function Home(): JSX.Element {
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
            <LinkButton href={startHref()}>
              Test My Website <span aria-hidden="true">→</span>
            </LinkButton>
            <LinkButton href={localHref("/demo")} variant="secondary">
              <span aria-hidden="true">▷</span> Try Interactive Demo
            </LinkButton>
          </div>
          <p className="mt-6 text-sm text-muted">
            For sites you are authorised to test only, in any industry. A test runs either in
            ShipCheck&apos;s own isolated browser or on your own computer, and ShipCheck says which
            before you upload anything.
          </p>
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
          <p>
            It reports observations, never a go or no-go verdict. The launch decision stays yours.
          </p>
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
