import { useEffect, useState } from "react";
import { Logo } from "./ui/Logo.js";
import { InProgress } from "./ui/InProgress.js";
import { routeFromPath, type Route } from "./router.js";

function Nav(): JSX.Element {
  return (
    <header className="border-b border-hairline">
      <nav
        aria-label="Main"
        className="mx-auto flex max-w-shell items-center justify-between px-6 py-4"
      >
        <a href="/" className="rounded-card">
          <Logo />
        </a>
        <ul className="flex items-center gap-6 text-sm">
          <li>
            <a className="hover:text-action" href="/install">
              Installation
            </a>
          </li>
          <li>
            <a className="hover:text-action" href="/demo">
              Try Demo
            </a>
          </li>
        </ul>
      </nav>
    </header>
  );
}

function Home(): JSX.Element {
  return (
    <main className="mx-auto max-w-shell px-6 py-16">
      <p className="inline-block rounded-full border border-hairline px-3 py-1 text-xs font-medium text-muted">
        Agentic AI for Product Managers
      </p>
      <h1 className="mt-6 text-5xl font-bold leading-tight tracking-tight">
        Your AI-powered product
        <br />
        validation agent<span className="text-action">.</span>
      </h1>
      <p className="mt-5 max-w-2xl text-lg text-muted">
        Upload your PRD, connect your website and let ShipCheck automatically test your product
        against its requirements.
      </p>
      <p className="mt-3 text-sm text-muted">
        For authorised e-commerce sites. External testing runs on your Mac.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <a
          href="/install"
          className="rounded-card bg-action px-5 py-3 text-sm font-semibold text-white"
        >
          Test My Website
        </a>
        <a
          href="/demo"
          className="rounded-card border border-hairline px-5 py-3 text-sm font-semibold"
        >
          Try Interactive Demo
        </a>
      </div>
      <div className="mt-12">
        <InProgress feature="The full marketing page, sample preview and FAQ" sprint="Sprint 02" />
      </div>
    </main>
  );
}

function Simple({
  title,
  children,
}: {
  readonly title: string;
  readonly children: JSX.Element;
}): JSX.Element {
  return (
    <main className="mx-auto max-w-shell px-6 py-16">
      <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      <div className="mt-6">{children}</div>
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

  return (
    <div className="min-h-screen">
      <Nav />
      {route === "/" ? <Home /> : null}
      {route === "/install" ? (
        <Simple title="Install ShipCheck on your Mac">
          <InProgress
            feature="The tested prerequisites, commands and troubleshooting"
            sprint="Sprint 02, with the verified commands in Sprint 10"
          />
        </Simple>
      ) : null}
      {route === "/demo" ? (
        <Simple title="Demo workspace">
          <InProgress feature="The seven-step validation workspace" sprint="Sprints 04 to 09" />
        </Simple>
      ) : null}
      {route === "/voltcart" ? (
        <Simple title="VoltCart">
          <InProgress feature="The VoltCart storefront" sprint="Sprint 03" />
        </Simple>
      ) : null}
    </div>
  );
}
