import { useEffect, useState } from "react";
import { InProgress } from "./ui/InProgress.js";
import { Nav } from "./site/Nav.js";
import { Footer } from "./site/Footer.js";
import { Home } from "./site/Home.js";
import { Install } from "./site/Install.js";
import { Samples } from "./site/Samples.js";
import { WorkspaceFrame } from "./workspace/WorkspaceFrame.js";
import { VoltCart } from "@shipcheck/voltcart";
import { routeFromPath, type Route } from "./router.js";

function DemoWorkspace(): JSX.Element {
  return (
    <WorkspaceFrame projectName="VoltCart" mode="demo" step={1} completed={[]}>
      <div className="grid gap-8 lg:grid-cols-[1fr_minmax(0,1.1fr)]">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Website details</h1>
          <p className="mt-3 text-muted">
            The demo tests VoltCart, a small shop that runs in this page. Nothing you do here
            reaches another site, and nothing is stored.
          </p>
          <dl className="mt-6 space-y-3 text-sm">
            <div>
              <dt className="font-medium text-muted">Website name</dt>
              <dd className="mt-1 rounded-card border border-hairline px-3 py-2">VoltCart</dd>
            </div>
            <div>
              <dt className="font-medium text-muted">Address</dt>
              <dd className="mt-1 rounded-card border border-hairline px-3 py-2 font-mono text-xs">
                /voltcart
              </dd>
            </div>
          </dl>
          <div className="mt-6">
            <InProgress
              feature="Upload, requirement review, preferences, the test plan, the live run and the report"
              sprint="Sprints 04 to 09"
            />
          </div>
          <h2 className="mt-8 text-lg font-bold">Sample documents</h2>
          <div className="mt-3">
            <Samples />
          </div>
        </div>
        <div>
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">VoltCart preview</h2>
            <a href="/voltcart" target="_blank" rel="noreferrer" className="text-sm text-action underline">
              Open in a new tab
            </a>
          </div>
          <p className="mt-1 text-sm text-muted">
            The shop runs in its own frame. Browsing it here is separate from a test run.
          </p>
          <iframe
            title="VoltCart demo storefront"
            src="/voltcart"
            className="mt-3 h-[600px] w-full rounded-card border border-hairline"
          />
        </div>
      </div>
    </WorkspaceFrame>
  );
}

function VoltCartPage(): JSX.Element {
  return (
    <main>
      <VoltCart />
    </main>
  );
}

export function App(): JSX.Element {
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));

  useEffect(() => {
    const onPopState = (): void => {
      setRoute(routeFromPath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
    };
  }, []);

  if (route === "/demo") return <DemoWorkspace />;
  // Served bare so it can be framed same-origin and observed as its own page.
  if (route === "/voltcart") return <VoltCartPage />;

  return (
    <div className="min-h-screen">
      <a
        href="#content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-40 focus:rounded-card focus:bg-action focus:px-4 focus:py-2 focus:text-white"
      >
        Skip to content
      </a>
      <Nav />
      <div id="content">
        {route === "/" ? <Home /> : null}
        {route === "/install" ? <Install /> : null}
      </div>
      <Footer />
    </div>
  );
}
