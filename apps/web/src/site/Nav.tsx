import { useState } from "react";
import { localHref, sectionHref, startHref, useRuntime } from "../local/runtime.js";
import { Logo } from "../ui/Logo.js";
import { LinkButton, useHideOnScroll } from "../ui/primitives.js";

export function Nav(): JSX.Element {
  const runtime = useRuntime();
  const hiddenByScroll = useHideOnScroll();
  const [focusWithin, setFocusWithin] = useState(false);
  const hidden = hiddenByScroll && !focusWithin;

  return (
    <header
      onFocus={() => {
        setFocusWithin(true);
      }}
      onBlur={() => {
        setFocusWithin(false);
      }}
      data-hidden={hidden}
      className={`sticky top-0 z-30 border-b border-hairline bg-white/95 backdrop-blur transition-transform ${
        hidden ? "-translate-y-full" : "translate-y-0"
      }`}
    >
      <nav aria-label="Main" className="mx-auto flex max-w-shell items-center gap-6 px-6 py-4">
        <a href={localHref("/")} aria-label="ShipCheck home" className="rounded-card">
          <Logo />
        </a>
        <ul className="mx-auto hidden items-center gap-8 text-sm font-medium md:flex">
          <li>
            <a className="hover:text-action" href={sectionHref("how-it-works")}>
              How it works
            </a>
          </li>
          <li>
            <a className="hover:text-action" href={sectionHref("features")}>
              Features
            </a>
          </li>
          <li>
            <a className="hover:text-action" href={localHref("/install")}>
              Installation
            </a>
          </li>
        </ul>
        <div className="ml-auto flex items-center gap-3 md:ml-0">
          <LinkButton
            href={localHref("/install")}
            variant="secondary"
            className="hidden sm:inline-flex"
          >
            Install for Mac
          </LinkButton>
          <LinkButton href={startHref(runtime)}>
            Get Started <span aria-hidden="true">→</span>
          </LinkButton>
        </div>
      </nav>
    </header>
  );
}
