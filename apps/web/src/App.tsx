import { useEffect, useState } from "react";
import { Nav } from "./site/Nav.js";
import { Footer } from "./site/Footer.js";
import { Home } from "./site/Home.js";
import { Install } from "./site/Install.js";
import { LocalWorkspace } from "./workspace/LocalWorkspace.js";
import { Workspace } from "./workspace/Workspace.js";
import { VoltCart } from "@shipcheck/voltcart";
import { routeFromPath, type Route } from "./router.js";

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

  if (route === "/demo") return <Workspace mode="demo" />;
  if (route === "/workspace") return <LocalWorkspace />;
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
