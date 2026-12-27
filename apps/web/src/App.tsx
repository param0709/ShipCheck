import { useEffect, useState } from "react";
import { InProgress } from "./ui/InProgress.js";
import { Nav } from "./site/Nav.js";
import { Footer } from "./site/Footer.js";
import { Home } from "./site/Home.js";
import { Install } from "./site/Install.js";
import { WorkspaceFrame } from "./workspace/WorkspaceFrame.js";
import { routeFromPath, type Route } from "./router.js";

function DemoWorkspace(): JSX.Element {
  return (
    <WorkspaceFrame projectName="VoltCart" mode="demo" step={1} completed={[]}>
      <h1 className="text-3xl font-bold tracking-tight">Website details</h1>
      <p className="mt-3 max-w-2xl text-muted">
        The demo tests VoltCart, a deliberately imperfect shop that runs in this page. Nothing you
        do here reaches another site, and nothing is stored.
      </p>
      <div className="mt-8 max-w-2xl">
        <InProgress
          feature="The seven-step workspace: upload, requirement review, preferences, the test plan, the live run and the report"
          sprint="Sprints 04 to 09"
        />
      </div>
    </WorkspaceFrame>
  );
}

function VoltCartPage(): JSX.Element {
  return (
    <main className="mx-auto max-w-shell px-6 py-16">
      <h1 className="text-4xl font-bold tracking-tight">VoltCart</h1>
      <p className="mt-3 max-w-2xl text-muted">
        A small synthetic electronics shop, built so ShipCheck has something real and imperfect to
        test. It takes no payment and places no order.
      </p>
      <div className="mt-8 max-w-2xl">
        <InProgress feature="The VoltCart storefront" sprint="Sprint 03" />
      </div>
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
        {route === "/voltcart" ? <VoltCartPage /> : null}
      </div>
      <Footer />
    </div>
  );
}
