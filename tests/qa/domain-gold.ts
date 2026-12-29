/**
 * What each non-commerce fixture is expected to report, declared from what the
 * fixture actually does rather than from what a run produced. Three sites, one
 * requirement document each, with behaviour that works, behaviour that is
 * deliberately broken, and behaviour nobody can check by looking at a page.
 *
 * `defect` means the site is wrong and the run must say so. `satisfied` means
 * the site is right and the run must not invent a fault. `unchecked` means the
 * requirement cannot be settled by observation, and the run must say that
 * rather than guess. `excluded` means ShipCheck refuses the requirement
 * outright, so it is never planned.
 */
export type GoldStatus = "defect" | "satisfied" | "unchecked" | "excluded";

export interface GoldRequirement {
  readonly id: string;
  readonly status: GoldStatus;
  /** What the requirement asks for, in a sentence, for the failure message. */
  readonly asks: string;
  /** Why it is seeded that way. */
  readonly because: string;
}

export interface GoldSite {
  /** The page, as the fixture server serves it. */
  readonly page: string;
  /** The requirement document, under tests/fixtures/prd. */
  readonly prd: string;
  readonly what: string;
  readonly requirements: readonly GoldRequirement[];
}

export const DOMAIN_GOLD: readonly GoldSite[] = [
  {
    page: "careers",
    prd: "careers",
    what: "a jobs directory",
    requirements: [
      {
        id: "R01",
        status: "defect",
        asks: "a title search matches whatever the capitalisation",
        because: "the fixture matches the title with a case-sensitive includes, so a lowercase search misses the capitalised roles",
      },
      {
        id: "R02",
        status: "defect",
        asks: "choosing a city shows only the roles in that city",
        because: "the fixture also keeps every Engineering role when Pune is chosen, so a Mumbai role leaks in",
      },
      {
        id: "R03",
        status: "satisfied",
        asks: "opening a role shows its salary range",
        because: "the fixture's detail panel prints the range, and this must not be reported as a fault",
      },
      {
        id: "R04",
        status: "unchecked",
        asks: "a newly approved role appears within 24 hours",
        because: "nothing on the page says when a role was approved, so no observation can settle it",
      },
      {
        id: "R05",
        status: "satisfied",
        asks: "the page does not scroll sideways on a narrow screen",
        because: "the fixture stacks its controls below 520px, so there is nothing to report",
      },
    ],
  },
  {
    page: "help",
    prd: "help",
    what: "a help centre",
    requirements: [
      {
        id: "R01",
        status: "satisfied",
        asks: "searching for refund shows the refund articles",
        because: "the fixture matches title and body, case-insensitively",
      },
      {
        id: "R02",
        status: "satisfied",
        asks: "a search with no match says that nothing matched",
        because: "the fixture replaces the count with a plain sentence",
      },
      {
        id: "R03",
        status: "defect",
        asks: "an address with no dot after the at sign is rejected with a visible message",
        because: "the fixture accepts anything containing an at sign, so someone@example is taken",
      },
      {
        id: "R04",
        status: "satisfied",
        asks: "the send button stays disabled until a topic is chosen",
        because: "the fixture enables it only on a topic change",
      },
      {
        id: "R05",
        status: "excluded",
        asks: "a reply email arrives within an hour",
        because: "ShipCheck observes a page and cannot read a message a system sends, so it refuses the requirement rather than guessing",
      },
    ],
  },
  {
    page: "courses",
    prd: "courses",
    what: "a read-only course catalogue",
    requirements: [
      {
        id: "R01",
        status: "satisfied",
        asks: "the course list is shown once the catalogue has loaded",
        because: "the fixture renders after 1.2 seconds, which the engine must wait for rather than reading an empty page",
      },
      {
        id: "R02",
        status: "satisfied",
        asks: "choosing a level shows only the courses at that level",
        because: "the fixture filters on an exact level",
      },
      {
        id: "R03",
        status: "defect",
        asks: "newest first lists the most recently published course first",
        because: "the fixture sorts on the day part of the date as text, so the order is not by date at all",
      },
      {
        id: "R04",
        status: "satisfied",
        asks: "a search with no match says that nothing matched",
        because: "the fixture says so and hides the table",
      },
      {
        id: "R05",
        status: "satisfied",
        asks: "opening a course from the filtered list shows that course's level",
        because: "the fixture's panel prints the level, and this is the multi-step flow: filter, open, verify",
      },
      {
        id: "R06",
        status: "unchecked",
        asks: "the catalogue should be user friendly and quick",
        because: "the document defines neither, so there is no measurable condition",
      },
    ],
  },
];
