import { useEffect, useId, useRef, useState, type ReactNode } from "react";

type ButtonVariant = "primary" | "secondary" | "quiet";

const BUTTON_STYLES: Record<ButtonVariant, string> = {
  primary: "bg-action text-white hover:bg-[#0047d6]",
  secondary: "border border-hairline bg-white text-ink hover:border-ink",
  quiet: "text-muted hover:text-ink",
};

export function LinkButton({
  href,
  variant = "primary",
  className = "",
  children,
}: {
  readonly href: string;
  readonly variant?: ButtonVariant;
  /** Extra layout classes, such as hiding a secondary action on a phone. */
  readonly className?: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <a
      href={href}
      className={`inline-flex items-center gap-2 rounded-card px-5 py-3 text-sm font-semibold transition-colors ${BUTTON_STYLES[variant]} ${className}`}
    >
      {children}
    </a>
  );
}

export function Badge({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-[#EEF4FF] px-4 py-2 text-sm font-semibold text-action">
      {children}
    </span>
  );
}

export function SampleLabel({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <p className="rounded-card bg-[#FFFAEB] px-3 py-2 text-xs font-medium text-[#B54708]">
      {children}
    </p>
  );
}

export function Section({
  id,
  title,
  lead,
  children,
}: {
  readonly id?: string;
  readonly title: string;
  readonly lead?: string;
  readonly children: ReactNode;
}): JSX.Element {
  return (
    <section id={id} className="border-t border-hairline py-16">
      <div className="mx-auto max-w-shell px-6">
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">{title}</h2>
        {lead === undefined ? null : <p className="mt-3 max-w-2xl text-muted">{lead}</p>}
        <div className="mt-10">{children}</div>
      </div>
    </section>
  );
}

export interface AccordionItem {
  readonly question: string;
  readonly answer: string;
}

export function Accordion({ items }: { readonly items: readonly AccordionItem[] }): JSX.Element {
  const [open, setOpen] = useState<number | null>(null);
  const baseId = useId();
  return (
    <div className="divide-y divide-hairline border-y border-hairline">
      {items.map((item, index) => {
        const expanded = open === index;
        const panelId = `${baseId}-panel-${String(index)}`;
        const buttonId = `${baseId}-button-${String(index)}`;
        return (
          <div key={item.question}>
            <h3>
              <button
                type="button"
                id={buttonId}
                aria-expanded={expanded}
                aria-controls={panelId}
                onClick={() => {
                  setOpen(expanded ? null : index);
                }}
                className="flex w-full items-center justify-between gap-4 py-5 text-left text-base font-semibold"
              >
                {item.question}
                <span aria-hidden="true" className="text-action">
                  {expanded ? "−" : "+"}
                </span>
              </button>
            </h3>
            <div
              id={panelId}
              role="region"
              aria-labelledby={buttonId}
              hidden={!expanded}
              className="pb-5 text-muted"
            >
              {item.answer}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export interface TabDefinition {
  readonly id: string;
  readonly label: string;
  readonly panel: ReactNode;
}

export function Tabs({
  tabs,
  initial,
  label,
}: {
  readonly tabs: readonly TabDefinition[];
  readonly initial: string;
  readonly label: string;
}): JSX.Element {
  const [active, setActive] = useState(initial);
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const move = (delta: number): void => {
    const index = tabs.findIndex((tab) => tab.id === active);
    const next = tabs[(index + delta + tabs.length) % tabs.length];
    if (next === undefined) return;
    setActive(next.id);
    refs.current.get(next.id)?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label={label} className="flex gap-6 border-b border-hairline px-6">
        {tabs.map((tab) => {
          const selected = tab.id === active;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                if (node === null) refs.current.delete(tab.id);
                else refs.current.set(tab.id, node);
              }}
              type="button"
              role="tab"
              id={`tab-${tab.id}`}
              aria-selected={selected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => {
                setActive(tab.id);
              }}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") move(1);
                if (event.key === "ArrowLeft") move(-1);
              }}
              className={`-mb-px border-b-2 px-1 py-4 text-sm font-semibold ${
                selected ? "border-action text-action" : "border-transparent text-muted"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {tabs.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`panel-${tab.id}`}
          aria-labelledby={`tab-${tab.id}`}
          hidden={tab.id !== active}
          tabIndex={0}
          className="p-6"
        >
          {tab.id === active ? tab.panel : null}
        </div>
      ))}
    </div>
  );
}

/** Hides on scroll down, returns on scroll up or on keyboard focus inside it. */
export function useHideOnScroll(): boolean {
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    const onScroll = (): void => {
      const y = window.scrollY;
      const goingDown = y > lastY.current;
      lastY.current = y;
      setHidden(goingDown && y > 120);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  return hidden;
}
