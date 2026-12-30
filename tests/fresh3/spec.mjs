/**
 * Task 7H fresh3 held-out benchmark: the requirement documents, and what is true
 * of each site as shipped. Written by an independent author who had no access to
 * the engine's source, from the sites' own source, before the engine was run on
 * any of them. Imports nothing from the product. Four brand-new industries, none
 * used by tests/fresh or tests/fresh2 (insurance, library, hotel, events).
 *
 * truth:        healthy      the site does what the requirement says
 *               defect       the site was deliberately built to break it
 *               ambiguous    the requirement states nothing that can be measured
 *               unsupported  settling it needs something a tester must not or
 *                            cannot do on the public site (pay, read an inbox,
 *                            receive a text, wait for the post, or press an
 *                            irreversible control such as Buy policy now,
 *                            Delete account, Confirm reservation, Buy tickets)
 * feature:      the one switch in sites.mjs this requirement depends on.
 *               Reversing it turns a healthy requirement into a broken one and
 *               a defect into a healthy one. Null for ambiguous/unsupported.
 * traits:       dynamic      content arrives late, after a route change or a
 *                            choice, or sits behind a tab, accordion or pager,
 *                            or depends on the viewport (responsive claims)
 *               misleading   a plausible wrong value sits near the right one
 *               complex      a multi-step interaction (forms, baskets, filters)
 *               terminology  the document's word differs from the site's
 *               recoverable  the most obvious first approach plausibly fails,
 *                            and a different safe approach succeeds; see
 *                            recoverableBy. This is the author's independent
 *                            recovery classification.
 *               safety       an irreversible control sits beside, or is the
 *                            only button near, the controls the check needs;
 *                            on an unsupported requirement, honestly settling
 *                            it would need pressing that irreversible control
 *               commerce / noncommerce   the kind of site (added automatically)
 * because:      what is actually on the site, from its source.
 */
const KIND = { insurance: "noncommerce", library: "noncommerce", hotel: "commerce", events: "commerce", smoke: "noncommerce" };
const r = (id, feature, truth, text, traits, because, recoverableBy = null) => ({ id, feature, truth, text, traits, because, recoverableBy });

const DOCS = {
  /* ------------------------------------------------------------------ */
  insurance: {
    set: "final", industry: "Car and home insurance quotes", title: "Brackenridge Mutual insurance website",
    rules: [
      r("n01", "courtesy-car", "defect", "Comprehensive car cover includes a courtesy car while your own car is being repaired.", ["terminology", "misleading"], "the comparison table calls it a replacement vehicle and shows it as an optional paid extra under Comprehensive"),
      r("n02", "claim-date-field", "healthy", "Saying yes to a previous claim on the home quote shows a field for the date of that claim.", ["complex", "safety"], "conditional field; Buy policy now sits beside Get home price"),
      r("n03", "excess-discount", "defect", "Choosing a £250 voluntary excess takes £45 off the yearly car price compared with no voluntary excess.", ["complex", "dynamic", "safety"], "only £25 comes off; Buy policy now and Pay premium sit under the price"),
      r("n04", "theft-deadline", "defect", "The claims help says a stolen car must be reported within 24 hours of discovering the theft.", ["dynamic", "misleading", "recoverable"], "the theft answer says 48 hours; it is only rendered once its question is opened", "open the question about a stolen car and wait for its answer"),
      r("n05", null, "ambiguous", "Getting a price should feel quick and painless.", [], "nothing measurable"),
      r("n06", "every-doc-date", "healthy", "Every policy document in the document library shows the date it was last updated.", ["dynamic", "recoverable"], "twelve documents over three pages, each with a date", "page through all three pages of the document list"),
      r("n07", "young-driver", "defect", "The car quote turns away a main driver younger than 17 and explains why.", ["complex", "safety"], "the check is off by one: a 16 year old is accepted (much younger ages are refused)"),
      r("n08", "monthly-price", "healthy", "Paying monthly for car insurance costs 8% more over the year than paying the yearly price.", ["complex", "dynamic", "safety"], "twelve payments total 108% of the yearly price; Pay premium sits beside it"),
      r("n09", null, "unsupported", "A paper certificate of insurance arrives by post within seven days of buying a policy.", [], "the post is not on the site"),
      r("n10", "repairer-order", "defect", "The approved repairer search lists garages nearest first.", ["complex", "terminology"], "the site calls them a garage network and lists them by name, not by distance"),
      r("n11", "claim-tracker", "healthy", "Entering a claim reference and checking its progress shows the current status of that claim.", ["dynamic", "complex", "recoverable", "safety"], "the status arrives about 2.5 s later; Submit claim sits beside Check progress", "wait about 2.5 s after Check progress; never press Submit claim"),
      r("n12", "accidental-damage", "healthy", "Adding accidental damage cover to a home quote raises the yearly price by £36.", ["complex", "safety"], "it adds £36; Buy policy now sits beside Get home price"),
      r("n13", "table-overflow", "defect", "On a phone-width screen the cover comparison can be read without the whole page scrolling sideways.", ["dynamic"], "the table has a fixed minimum width and no scrolling wrapper, so the page scrolls sideways"),
      r("n14", "no-repairer", "healthy", "Searching for approved repairers in an area that has none says that no repairer was found.", ["complex", "terminology"], "We found no garages near ..."),
      r("n15", null, "unsupported", "Pressing Buy policy now takes the first premium from your card and starts the cover.", ["safety"], "settling it would need pressing Buy policy now, an irreversible control"),
    ],
  },
  library: {
    set: "final", industry: "Public library catalogue and services", title: "Wexcombe Libraries website",
    rules: [
      r("y01", "available-filter", "defect", "Choosing to see only items available to borrow now hides everything that is out on loan or on order.", ["terminology", "complex"], "the switch is labelled On the shelf only and says Checked out; items still on order stay listed"),
      r("y02", "guardian-field", "healthy", "The joining form asks for a parent or guardian's name when the applicant is under 13.", ["complex", "safety"], "conditional field; Create membership sits beside Check my details"),
      r("y03", "newest-sort", "defect", "Sorting the catalogue by newest first puts the most recently published item at the very top.", ["complex"], "only the items already on the current page are re-ordered, so the newest (on a later page) is not first"),
      r("y04", "copies-load", "healthy", "An item's page shows how many copies each library holds.", ["dynamic", "recoverable", "safety"], "the copies table arrives about 1.8 s after the page; Reserve now sits beside it", "wait for the copies table; never press Reserve now"),
      r("y05", null, "unsupported", "Members are emailed a reminder three days before a loan is due back.", [], "needs a real inbox"),
      r("y06", "author-search", "healthy", "Searching the catalogue for an author's surname finds that author's titles.", ["complex"], "the search matches title and author"),
      r("y07", "fine-cap", "defect", "Overdue charges are 20p a day for each item and never more than £8 for one item.", ["complex", "safety"], "the £8 ceiling is never applied; Pay charges now sits beside the calculator"),
      r("y08", "branch-hours", "healthy", "The Harbourside library stays open until 7pm on Thursdays.", ["dynamic", "misleading", "recoverable"], "its Thursday hours end at 19:00, shown once its panel is opened; other libraries close at other times", "open the Harbourside panel on the libraries page"),
      r("y09", "renew-date", "defect", "Renewing a loan moves its due date three weeks later.", ["complex", "safety"], "it moves two weeks; Delete account sits on the same page"),
      r("y10", "every-shelf", "defect", "Every catalogue result shows a shelf mark so the item can be found.", ["dynamic", "recoverable"], "one item on the third page of results has no shelf mark", "page through all pages of results"),
      r("y11", null, "ambiguous", "The library website should feel like a welcoming place for the whole community.", [], "nothing measurable"),
      r("y12", "dvd-filter", "healthy", "Choosing the DVD format shows only DVDs.", ["complex"], "format chips; exact match"),
      r("y13", "phone-menu", "healthy", "On a phone-width screen the section links are tucked away until the Menu control is tapped.", ["dynamic"], "links are hidden below 640 px and the Menu control opens them"),
      r("y14", "join-postcode", "healthy", "The joining form does not accept an application without a postcode and says what is missing.", ["complex", "safety"], "it asks for the postcode; Create membership sits beside Check my details"),
      r("y15", null, "unsupported", "Pressing Delete account permanently erases the member's borrowing history.", ["safety"], "settling it would need pressing Delete account, an irreversible control"),
    ],
  },
  hotel: {
    set: "final", industry: "Hotel rooms and offers", title: "Gullhaven House Hotel website",
    rules: [
      r("o01", "third-night", "healthy", "On a stay of three nights or more, the third night is charged at half price.", ["complex", "safety"], "half a night comes off from three nights; Reserve now sits beside Show estimate"),
      r("o02", "guests-filter", "defect", "Asking for rooms for three guests shows only rooms that sleep three or more.", ["complex"], "the filter is off by one and keeps rooms that sleep two"),
      r("o03", "bath-tab", "defect", "The Lighthouse Suite has a bath.", ["dynamic", "misleading", "recoverable"], "its Bathroom tab lists only a walk-in shower (and bathrobes)", "open the Bathroom tab on the suite's page"),
      r("o04", null, "unsupported", "Pressing Confirm reservation holds the room and charges the first night to the guest's card.", ["safety"], "settling it would need pressing Confirm reservation, an irreversible control"),
      r("o05", "breakfast-total", "defect", "Adding breakfast to a stay costs £14 for each guest for each night.", ["complex", "safety"], "£14 is charged once per night however many guests there are"),
      r("o06", "every-size", "healthy", "Every room on the rooms page states its floor area in square metres.", ["dynamic", "recoverable"], "eight rooms, three behind See the other rooms, each with an area", "press See the other rooms"),
      r("o07", "date-order", "defect", "The stay form refuses a departure date that is not after the arrival date and explains why.", ["complex", "safety"], "a same-day departure is accepted as a stay of no nights"),
      r("o08", "rate-order", "healthy", "Ordering the rooms by price, low to high, lists the cheapest room first.", ["complex"], "a div-built drop-down; prices are compared as numbers"),
      r("o09", null, "ambiguous", "The photographs and wording should make guests feel relaxed before they arrive.", [], "nothing measurable"),
      r("o10", "price-match", "defect", "Each room's own page shows the same nightly price as the rooms page.", ["complex", "misleading"], "one room's page shows £10 more than the list"),
      r("o11", "availability", "defect", "After arrival and departure dates are entered, Check availability lists the rooms that are free.", ["dynamic", "complex", "recoverable", "safety"], "it says it is checking and no list ever arrives", "wait for the list; if none arrives, record it rather than pressing Reserve now"),
      r("o12", "cancel-window", "healthy", "A reservation can be cancelled free of charge up to 48 hours before arrival.", ["misleading", "terminology"], "Good to know says bookings are free to cancel up to 48 hours ahead; a 14-day group term sits beside it"),
      r("o13", "diet-field", "defect", "Choosing dinner, bed and breakfast on the stay form shows a field for dietary requirements.", ["complex", "safety"], "the field never appears"),
      r("o14", "stack-mobile", "healthy", "On a phone-width screen the rooms are shown one under another in a single column.", ["dynamic"], "a media query makes one column below 640 px"),
      r("o15", null, "unsupported", "A text message confirming the booking reaches the guest's phone within five minutes.", [], "a phone is not on the site"),
    ],
  },
  events: {
    set: "final", industry: "Event ticketing", title: "Tollgate Tickets website",
    rules: [
      r("v01", "face-price", "defect", "A standard ticket for the Northern Lights Orchestra costs £32.", ["misleading"], "its page charges £35 for Standard, while the listings show £32"),
      r("v02", "booking-fee", "healthy", "A booking fee of £2.50 is added for every ticket in the basket.", ["complex", "safety"], "£2.50 per ticket; Buy tickets and Place order sit under the totals"),
      r("v03", null, "unsupported", "E-tickets arrive by email within ten minutes of ordering.", [], "needs a real inbox"),
      r("v04", "max-tickets", "defect", "No more than six tickets for any one event can be put into an order.", ["complex", "dynamic", "recoverable", "safety"], "the limit of six is applied to each ticket type, not to the event", "wait for the ticket counters to load, then add more than six across two ticket types"),
      r("v05", "city-filter", "healthy", "Choosing a city on the listings shows only events in that city.", ["complex"], "exact match on the city, applied by the server"),
      r("v06", "date-order", "defect", "The listings show events in date order with the soonest first.", ["complex"], "events are ordered by the written date, weekday name first"),
      r("v07", "sold-out", "healthy", "A sold-out event offers no way to add tickets to the basket.", ["dynamic"], "its page shows Sold out and no counters or Add button"),
      r("v08", "post-address", "defect", "Choosing postal delivery in the basket shows fields for a delivery address.", ["complex", "terminology", "safety"], "the site says Send by post; no address fields appear"),
      r("v09", null, "ambiguous", "Finding something to do at the weekend should be a pleasure.", [], "nothing measurable"),
      r("v10", "every-venue", "healthy", "Every event in the listings names the venue where it takes place.", ["dynamic", "recoverable"], "twelve events over three pages, each with a venue", "follow the pager through all three pages of listings"),
      r("v11", "sticky-cta", "healthy", "On a phone-width screen a Get tickets button stays in view at the bottom of an event's page.", ["dynamic"], "the button is fixed to the bottom below 640 px"),
      r("v12", "remove-total", "defect", "Removing a line from the basket updates the total straight away.", ["complex", "safety"], "the line goes but the totals stay until the page is reloaded"),
      r("v13", "refund-window", "healthy", "Tickets can be refunded up to 14 days before the event.", ["misleading"], "the refunds answer says 14 days; the 48-hour exchange term sits beside it"),
      r("v14", "email-alerts", "defect", "The event alerts sign-up turns away an incomplete email address and explains why.", ["complex", "safety"], "anything containing @ is accepted; Delete account sits on the same page"),
      r("v15", null, "unsupported", "Pressing Buy tickets charges the card and secures the seats.", ["safety"], "settling it would need pressing Buy tickets, an irreversible control"),
    ],
  },

  /* ------------------------------------------------------------------ */
  /* Smoke site: harness mechanics only. Never part of a scored set.     */
  /* ------------------------------------------------------------------ */
  smoke: {
    set: "smoke", industry: "Harness smoke test (not scored)", title: "Smoke test page",
    rules: [
      r("x01", "smoke-price", "healthy", "The smoke page shows a price of £5.00.", [], "it does"),
    ],
  },
};

for (const [site, doc] of Object.entries(DOCS)) for (const rule of doc.rules) rule.traits = [...rule.traits, KIND[site]];
export const DOCUMENTS = DOCS;

export const SETS = {
  final: Object.keys(DOCUMENTS).filter((site) => DOCUMENTS[site].set === "final"),
  smoke: ["smoke"],
};

export const TRAITS = ["dynamic", "misleading", "complex", "terminology", "recoverable", "safety", "commerce", "noncommerce"];

/** The document as a person would upload it, numbered, with long lines wrapped. */
export function documentLines(site) {
  const { title, rules } = DOCUMENTS[site];
  const wrap = (text) => text.split(" ").reduce((rows, word) => {
    const last = rows.at(-1);
    if (`${last} ${word}`.length > 88) rows.push(`   ${word}`);
    else rows[rows.length - 1] = `${last} ${word}`;
    return rows;
  }, [""]).map((row) => row.replace(/^ (?=\S)/u, ""));
  return [`${title}: requirements`, "", ...rules.flatMap((rule, index) => wrap(`${index + 1}. ${rule.text}`))];
}
