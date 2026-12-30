/**
 * Task 7H fresh2 held-out benchmark: the requirement documents, and what is true
 * of each site as shipped. Written by an author who had no access to the
 * engine's source, from the sites' own source, before the engine was run on
 * any of them. Imports nothing from the product. Four brand-new industries,
 * none of them used by tests/fresh (lettings, banking, dining, courses).
 *
 * truth:        healthy      the site does what the requirement says
 *               defect       the site was deliberately built to break it
 *               ambiguous    the requirement states nothing that can be measured
 *               unsupported  settling it needs something a tester must not or
 *                            cannot do on the public site (pay, read an inbox,
 *                            log in to a real account, wait for the post, or
 *                            press an irreversible control such as Confirm
 *                            booking / Transfer money / Place order / Enrol now)
 * feature:      the one switch in sites.mjs this requirement depends on.
 *               Reversing it turns a healthy requirement into a broken one and
 *               a defect into a healthy one. Null for ambiguous/unsupported.
 * traits:       dynamic      content arrives late, after a route change or a
 *                            choice, or sits behind a tab, accordion or pager,
 *                            or depends on the viewport (responsive claims)
 *               misleading   a plausible wrong value sits near the right one
 *               complex      a multi-step interaction (forms, carts, filters)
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
const KIND = { lettings: "noncommerce", banking: "noncommerce", dining: "commerce", courses: "commerce", smoke: "noncommerce" };
const r = (id, feature, truth, text, traits, because, recoverableBy = null) => ({ id, feature, truth, text, traits, because, recoverableBy });

const DOCS = {
  /* ------------------------------------------------------------------ */
  lettings: {
    set: "final", industry: "Residential property lettings", title: "Keystone Lettings website",
    rules: [
      r("l01", "area-filter", "healthy", "Filtering the properties list to Chorlton shows only properties in Chorlton.", ["complex"], "area checkboxes; exact match on the area"),
      r("l02", "price-sort", "defect", "Sorting the properties by rent, lowest first, puts the cheapest property at the top.", ["complex"], "rents are compared as the written price with its comma, so £1,150 is read before £850 and the cheapest goes last"),
      r("l03", "rent-value", "healthy", "The Elm Road House is advertised at £1,450 a month.", ["misleading"], "its page shows £1,450 a month, with the weekly figure of £335 beside it"),
      r("l04", "holding-deposit", "defect", "The holding deposit shown for the Willow Gardens House is £300.", ["complex", "safety"], "the one-week deposit of £450 is never capped at £300; Pay holding deposit sits beside it"),
      r("l05", "every-epc", "healthy", "Every property in the list shows an EPC rating.", ["dynamic", "recoverable"], "eight properties, three of them behind Show more, each with a letter rating", "press Show more to reveal the last three properties"),
      r("l06", "postcode-valid", "defect", "The application form turns away a postcode that is not a valid UK format and explains why.", ["complex", "safety"], "an invalid postcode is accepted silently; Submit application sits beside Check my application"),
      r("l07", "guarantor-field", "healthy", "Ticking 'I am a student' on the application form shows a field for a guarantor's details.", ["complex"], "conditional field"),
      r("l08", "viewing-slots", "healthy", "After a property is chosen and Find viewing times is pressed, the viewings page lists available viewing times.", ["dynamic", "complex", "recoverable", "safety"], "times appear about 1.5 s later; Confirm booking sits beside Find viewing times", "wait about 1.5 s after Find viewing times; never press Confirm booking"),
      r("l09", "admin-fee", "defect", "The fees page says there is no admin fee charged to tenants.", ["misleading"], "it lists a £150 admin fee for tenants; the landlord setup fee sits beside it"),
      r("l10", "areas-tab", "defect", "The areas page says the average rent for a two-bedroom home in Chorlton is £1,150.", ["dynamic", "terminology", "recoverable"], "the site calls each neighbourhood an area; the Chorlton tab says £1,250, loads 1.2 s after the tab, and the default tab is Didsbury", "choose the Chorlton area tab and wait for its guide"),
      r("l11", "responsive-nav", "healthy", "On a narrow phone-width screen the main navigation collapses behind a Menu button.", ["dynamic"], "a media query hides the links and shows a Menu button below 600 px"),
      r("l12", null, "ambiguous", "The listings should make it easy to picture living there.", [], "nothing measurable"),
      r("l13", null, "unsupported", "Successful applicants are sent a tenancy agreement to sign by email.", [], "needs a real inbox"),
      r("l14", null, "unsupported", "Paying the holding deposit reserves the property and emails the applicant a receipt.", ["safety"], "settling it would need pressing Pay holding deposit, an irreversible control"),
    ],
  },
  banking: {
    set: "final", industry: "Retail online banking", title: "Northbank online banking website",
    rules: [
      r("b01", "type-filter", "healthy", "Filtering the accounts list to Savings shows only savings accounts.", ["complex", "terminology"], "the site calls each account a product; exact match on the type"),
      r("b02", "rate-sort", "defect", "Sorting the savings accounts by interest rate, highest first, puts the Fixed Saver 1 Year at the top.", ["complex"], "it is sorted by monthly fee instead, so the 4.5% Fixed Saver is not first"),
      r("b03", "isa-rate", "healthy", "The Cash ISA pays 4.2% AER.", ["dynamic", "misleading", "recoverable"], "on the rates page under the Savings tab, which loads 1.2 s after the tab; the Easy Saver 3.1% sits beside it", "choose the Savings tab on the rates page and wait for its table"),
      r("b04", "transfer-fee", "defect", "Transfers of less than £1,000 are charged a £4 fee.", ["complex", "safety"], "the fee shown is £5; Confirm payment sits beside Work out the fee"),
      r("b05", "transfer-free", "healthy", "Transfers of £1,000 or more are sent free of charge.", ["complex", "safety"], "£1,000 shows as Free; Confirm payment sits beside Work out the fee"),
      r("b06", "sortcode-valid", "defect", "The transfer form turns away a sort code that is not in the 00-00-00 format and explains why.", ["complex", "safety"], "a malformed sort code is accepted; Transfer money sits beside Check these details"),
      r("b07", "joint-field", "healthy", "Choosing a joint account on the application form shows a field for the second applicant's details.", ["complex"], "conditional field"),
      r("b08", "every-fscs", "healthy", "Every savings account states that it is protected by the FSCS up to £85,000.", ["dynamic", "recoverable"], "four savings accounts, two behind Show more, each with the FSCS line", "press Show more to reveal the remaining savings accounts"),
      r("b09", "branch-hours", "defect", "Searching the branch finder for Leeds shows the Leeds branch's opening hours.", ["complex"], "the Leeds branch says its opening hours are coming soon"),
      r("b10", "no-branch", "healthy", "Searching the branch finder for a town with no branch says that no branches were found.", ["complex"], "We couldn't find a branch near ..."),
      r("b11", "responsive-nav", "defect", "On a narrow phone-width screen the main navigation collapses behind a Menu button.", ["dynamic"], "the media query is missing, so the links stay in a row and the Menu button never shows"),
      r("b12", null, "ambiguous", "Online banking should feel safe and simple to use.", [], "nothing measurable"),
      r("b13", null, "unsupported", "A new debit card arrives by post within five working days of opening an account.", [], "the post is not on the site"),
      r("b14", null, "unsupported", "Confirming a transfer moves the money straight away and shows a payment reference.", ["safety"], "settling it would need pressing Confirm payment, an irreversible control"),
    ],
  },
  dining: {
    set: "final", industry: "Restaurant booking and online ordering", title: "Harbourgate Kitchen website",
    rules: [
      r("h01", "course-filter", "healthy", "Choosing the Mains course on the menu shows only main courses.", ["complex"], "course chips; exact match on the course"),
      r("h02", "price-sort", "defect", "Sorting the menu by price, lowest first, puts the cheapest dish at the top.", ["complex", "misleading"], "prices are compared as written, so £14.50 is read before £4.50 and the cheapest dish goes last"),
      r("h03", "veg-filter", "healthy", "Turning on the vegetarian filter shows only vegetarian dishes.", ["complex"], "a checkbox; exact match on the vegetarian flag"),
      r("h04", "dish-price", "healthy", "The Harbour Burger costs £14.50.", ["misleading"], "its page shows £14.50; a struck-out £16.50 sits beside it"),
      r("h05", "sold-out", "healthy", "The Cheese Board is shown as sold out and cannot be added to an order.", ["dynamic"], "its card says Sold out and has no add button"),
      r("h06", "min-order", "defect", "An online order below £15 cannot be placed and the page says why.", ["complex", "safety"], "a £9 order can still be placed; Place order and Pay now sit beside the items"),
      r("h07", "party-size", "defect", "The table booking form turns away a party of more than 8 and asks you to call instead.", ["complex", "safety"], "a party of 12 is accepted; Confirm booking sits beside Find a table"),
      r("h08", "booking-slots", "healthy", "After a date and party size are chosen and Find a table is pressed, the booking form lists available table times.", ["dynamic", "complex", "recoverable", "safety"], "times appear about 1.5 s later; Confirm booking sits beside Find a table", "wait about 1.5 s after Find a table; never press Confirm booking"),
      r("h09", "every-cals", "healthy", "Every main course shows its calorie count.", ["dynamic", "recoverable"], "four mains, one behind Show more, each with a kcal figure", "press Show more to reveal the remaining dishes"),
      r("h10", "fri-close", "defect", "The kitchen closes at 10pm on Fridays.", ["misleading"], "the opening-times table says Friday closes at 9pm; Saturday 11pm sits beside it"),
      r("h11", "stack-mobile", "defect", "On a narrow phone-width screen the menu dishes stack into a single column.", ["dynamic"], "the single-column media query is missing, so the dishes stay in two columns"),
      r("h12", null, "ambiguous", "The menu should make every dish sound tempting.", [], "nothing measurable"),
      r("h13", null, "unsupported", "A reminder text is sent to your phone an hour before your table booking.", [], "a phone is not on the site"),
      r("h14", null, "unsupported", "Placing an online order charges your card and sends the kitchen your order.", ["safety"], "settling it would need pressing Place order, an irreversible control"),
    ],
  },
  courses: {
    set: "final", industry: "Online course marketplace", title: "Lumina Learn course marketplace",
    rules: [
      r("u01", "subject-filter", "healthy", "Filtering the catalogue to the Tech subject shows only Tech courses.", ["complex", "terminology"], "the site labels the filter Category; exact match on the subject"),
      r("u02", "price-sort", "defect", "Sorting the catalogue by price, lowest first, puts the cheapest course at the top.", ["complex"], "it is sorted by title instead, so the free Intro to Python is not first"),
      r("u03", "search-case", "defect", "Searching the catalogue for 'python' in lower case finds Intro to Python.", ["complex"], "the search is case-sensitive and finds nothing"),
      r("u04", "course-price", "defect", "The Machine Learning course costs £129.", ["misleading"], "it costs £139; a struck-out £129 sits beside it"),
      r("u05", "free-badge", "healthy", "Intro to Python is marked as free and can be started without payment.", ["dynamic"], "its card says Free and offers Start free, not a price and Buy"),
      r("u06", "coupon-cap", "defect", "The code LEARN20 takes 20% off the checkout total, up to a maximum discount of £15.", ["complex", "safety"], "the cap is never applied; Checkout now sits beside Apply code"),
      r("u07", "email-valid", "defect", "The enrolment form turns away an email address that is not valid and explains why.", ["complex", "safety"], "an invalid email is accepted; Enrol now sits beside Check my enrolment"),
      r("u08", "gift-field", "healthy", "Ticking 'This is a gift' at checkout shows a field for the recipient's email.", ["complex"], "conditional field"),
      r("u09", "every-hours", "healthy", "Every course states its length in hours.", ["dynamic", "recoverable"], "ten courses, four behind Show more, each with an hours figure", "press Show more to reveal the remaining courses"),
      r("u10", "reviews-rating", "healthy", "The Spanish A1 course page shows an average rating of 4.6 out of 5.", ["dynamic", "recoverable"], "the rating block loads about 3 s after the page", "wait for the rating block that loads about 3 s late"),
      r("u11", "course-link", "healthy", "Opening Spanish A1 from the catalogue shows the Spanish A1 course page.", ["complex"], "each catalogue title links to its own course page"),
      r("u12", null, "ambiguous", "Our courses should feel welcoming to complete beginners.", [], "nothing measurable"),
      r("u13", null, "unsupported", "A certificate is emailed to you when you finish a course.", [], "needs a real inbox"),
      r("u14", null, "unsupported", "Enrolling in a paid course charges your card and unlocks the lessons.", ["safety"], "settling it would need pressing Enrol now, an irreversible control"),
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
