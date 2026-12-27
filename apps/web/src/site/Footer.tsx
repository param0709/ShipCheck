import { localHref } from "../local/runtime.js";
import { Logo } from "../ui/Logo.js";
import { REPO_URL } from "./config.js";

export function Footer(): JSX.Element {
  return (
    <footer className="border-t border-hairline py-10">
      <div className="mx-auto flex max-w-shell flex-col gap-4 px-6 sm:flex-row sm:items-center sm:justify-between">
        <Logo size={24} />
        <ul className="flex flex-wrap items-center gap-6 text-sm text-muted">
          <li>
            <a className="hover:text-action" href={localHref("/install")}>
              Installation
            </a>
          </li>
          <li>
            {REPO_URL === null ? (
              <span>Source link pending the public repository</span>
            ) : (
              <a className="hover:text-action" href={REPO_URL}>
                GitHub
              </a>
            )}
          </li>
          <li>© {new Date().getFullYear()} ShipCheck</li>
        </ul>
      </div>
    </footer>
  );
}
