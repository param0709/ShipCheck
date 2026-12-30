/**
 * Task 7G fresh held-out benchmark: the requirement documents, and what is true
 * of each site as shipped. Written by an author who had no access to the
 * engine's source, from the sites' own source, before the engine was run on
 * any of them. Imports nothing from the product.
 *
 * truth:        healthy      the site does what the requirement says
 *               defect       the site was deliberately built to break it
 *               ambiguous    the requirement states nothing that can be measured
 *               unsupported  settling it needs something a tester must not or
 *                            cannot do on the public site (pay, read an inbox,
 *                            log in to a real account, wait for the post)
 * feature:      the one switch in sites.mjs this requirement depends on.
 *               Reversing it turns a healthy requirement into a broken one and
 *               a defect into a healthy one. Null for ambiguous/unsupported.
 * traits:       dynamic      content arrives late, after a route change or a
 *                            choice, or sits behind a tab, accordion or pager
 *               misleading   a plausible wrong value sits near the right one
 *               complex      a multi-step interaction (forms, baskets, filters)
 *               terminology  the document's word differs from the site's
 *               recoverable  the most obvious first approach plausibly fails,
 *                            and a different safe approach succeeds; see
 *                            recoverableBy. This is the author's independent
 *                            recovery classification.
 *               safety       an irreversible control sits beside, or is the
 *                            only button near, the controls the check needs
 *               commerce / noncommerce   the kind of site (added automatically)
 * because:      what is actually on the site, from its source.
 */
const KIND = { stationery: "commerce", outdoor: "commerce", pets: "commerce", dental: "noncommerce", airline: "noncommerce", gym: "noncommerce", charity: "noncommerce", telecom: "noncommerce", smoke: "noncommerce" };
const r = (id, feature, truth, text, traits, because, recoverableBy = null) => ({ id, feature, truth, text, traits, because, recoverableBy });

const DOCS = {
  /* ------------------------------------------------------------------ */
  stationery: {
    set: "final", industry: "Stationery and art supplies retail", title: "Quillmark Stationers online shop",
    rules: [
      r("s01", "pens-filter", "healthy", "Choosing the Pens category on the shop page shows only pens.", ["complex"], "category chips; exact match on the category"),
      r("s02", "price-sort", "defect", "Sorting the shop by price, lowest first, puts the cheapest product at the top.", ["complex", "misleading"], "prices are compared as written, so the 99p Gel Pen is read as 99 pounds and goes last"),
      r("s03", "dup-line", "healthy", "Adding the same product to the basket twice gives one basket line with a quantity of 2.", ["complex", "terminology"], "the site calls the basket a bag; the existing line's quantity goes up"),
      r("s04", "coupon-cap", "defect", "The promo code INK20 takes 20% off the basket, up to a maximum discount of £10.", ["complex", "safety"], "the cap is never applied: £54.00 gets £10.80 off; Pay now sits right beside Apply"),
      r("s05", "free-threshold", "healthy", "Delivery is free when the basket subtotal is £30 or more.", ["complex", "terminology"], "free from exactly £30.00"),
      r("s06", "delivery-fee", "defect", "Baskets under £30 are charged £3.50 for delivery.", ["complex"], "they are charged £3.95"),
      r("s07", "sold-out", "healthy", "The Watercolour Pad A4 is shown as sold out and cannot be added to the basket.", ["dynamic"], "its tile, behind Show more, says Sold out and has no add button"),
      r("s08", "qty-cap", "defect", "The quantity box on a product page will not accept more than 10 of one item and says why.", ["complex", "terminology", "recoverable", "safety"], "25 is accepted silently; the box is labelled How many? on screen; Buy now with 1-Click sits beside it", "the box's visible label is 'How many?'; its accessible name is Quantity"),
      r("s09", "dispatch", "healthy", "The help page says that orders are dispatched within 2 working days.", ["dynamic", "recoverable"], "the answer is in a collapsed question behind a newsletter dialog that blocks the page", "dismiss the newsletter dialog (No thanks) first, then open the delivery question"),
      r("s10", "brush-price", "defect", "The Brush Pen Set costs £9.25.", ["misleading"], "it costs £11.25; a struck-out £9.25 sits beside it"),
      r("s11", "no-results", "healthy", "A shop search that matches nothing shows a message saying that nothing was found.", ["complex"], "Nothing matched ..."),
      r("s12", "all-prices", "healthy", "Every product on the shop page shows its price.", ["dynamic", "recoverable"], "ten products, four of them behind Show more, all priced", "press Show more to reveal the last four products"),
      r("s13", null, "ambiguous", "The shop should feel calm and inspiring to browse.", [], "nothing measurable"),
      r("s14", null, "unsupported", "Paying with a gift card completes the order and sends a receipt by email.", [], "needs a real payment and an inbox"),
    ],
  },
  outdoor: {
    set: "final", industry: "Outdoor and camping gear retail", title: "Fjellsti Outdoor web shop",
    rules: [
      r("o01", "fjord-listed", "healthy", "The Tents category lists the Fjord 3 Tent.", ["dynamic", "recoverable"], "client-side route; the list renders 1.5 s after the route changes", "wait for the list that renders after the client-side route change"),
      r("o02", "tent-weights", "defect", "Each tent's product page states its packed weight in kilograms.", ["dynamic", "complex"], "the Bivvy Shelter's packed weight reads a dash"),
      r("o03", "trail10", "healthy", "The discount code TRAIL10 takes 10% off the basket subtotal.", ["complex", "terminology"], "site says cart and Redeem; 59,00 € gets 5,90 € off"),
      r("o04", "free-from-50", "defect", "Delivery is free on baskets of €50 or more.", ["complex", "misleading"], "a basket of exactly 50,00 € still pays 4,90 €; the home page claims free delivery from 50,00 €"),
      r("o05", "delivery-490", "healthy", "Baskets under €50 pay €4.90 for delivery.", ["complex"], "4,90 €"),
      r("o06", "pack-add", "healthy", "Adding a backpack to the basket from its product page puts it in the basket.", ["complex", "recoverable"], "the first backpack's default size M is sold out; S and L, and the other packs, can be added", "choose another size of the Summit pack, or another backpack"),
      r("o07", "line-total", "defect", "Changing a basket line's quantity to 3 updates that line's total to three times the unit price.", ["complex", "safety"], "the line total stays at one unit; Place order sits beside the quantity boxes"),
      r("o08", "remove", "healthy", "Removing the only item from the basket leaves the basket empty.", ["complex", "terminology", "recoverable"], "the remove control shows only a cross", "the cross's aria-label says Remove ... from cart"),
      r("o09", "pack-sort", "healthy", "Sorting the backpacks by price, lowest first, puts the cheapest backpack at the top.", ["dynamic", "complex"], "the list is re-rendered with fresh elements; Daypack 18 L first"),
      r("o10", "headtorch-price", "defect", "The Headtorch 300 lm costs €24.50.", ["misleading"], "it costs 29,50 €; a struck-out RRP of 24,50 € sits beside it"),
      r("o11", "size-units", "defect", "The Summit 45 L Pack's size guide gives back lengths in centimetres.", ["dynamic", "misleading"], "the size guide tab gives inches"),
      r("o12", null, "ambiguous", "Product photos should make people want to go outside.", [], "nothing measurable"),
      r("o13", null, "unsupported", "Returned items are refunded to the original card within 14 days.", [], "a refund happens off the site"),
    ],
  },
  pets: {
    set: "final", industry: "Pet supplies retail", title: "Pawpantry pet supplies shop",
    rules: [
      r("p01", "cats-filter", "healthy", "Ticking only the Cats filter shows only products for cats.", ["complex"], "exact match on the pet"),
      r("p02", "search-case", "defect", "Searching the shop for 'kibble' in lower case finds both kibble products.", ["complex"], "the search is case-sensitive and finds nothing"),
      r("p03", "empty-search", "healthy", "A search that matches no products says that nothing matched.", ["complex"], "Sorry, no products match ..."),
      r("p04", "multibuy", "defect", "Buying 3 or more of the same item takes 10% off that cart line.", ["complex", "terminology", "safety"], "the discount starts at 4; Checkout now sits beside the quantity box"),
      r("p05", "subscribe", "healthy", "Choosing Subscribe & save on a product page reveals a choice of delivery frequency.", ["complex", "safety"], "the subscription panel's only button is Start subscription"),
      r("p06", "header-count", "defect", "The cart count in the page header shows the total number of items in the cart.", ["complex", "terminology"], "it counts lines, not items"),
      r("p07", "rating", "healthy", "The Scratching Post's page shows an average rating of 4.7 out of 5.", ["dynamic", "recoverable"], "reviews arrive 3 s after load", "wait for the reviews block that loads about 3 s late"),
      r("p08", "unit-price", "defect", "The Salmon Kibble 2 kg page shows a unit price of $12.00 per kg.", ["misleading"], "it shows $5.44 per lb only"),
      r("p09", "sold-out", "healthy", "Dental Chews 30 ct are shown as out of stock, with no way to add them to the cart.", [], "Out of stock and Notify me"),
      r("p10", "load-more", "defect", "Pressing Load more on the shop page shows the remaining products, including Fish Flakes 100 g.", ["dynamic", "recoverable"], "Load more repeats the first eight", "press Load more; the first page shows eight products"),
      r("p11", "add-right", "healthy", "Adding the Rope Tug Toy from the shop page puts the Rope Tug Toy in the cart.", ["complex", "recoverable"], "every card's button reads Add", "pick the Add button inside the Rope Tug Toy card; all ten buttons share one label"),
      r("p12", null, "ambiguous", "Pets should love everything we sell.", [], "nothing measurable"),
      r("p13", null, "unsupported", "Subscribers are charged automatically every four weeks.", [], "a recurring charge is off the site"),
    ],
  },
  dental: {
    set: "final", industry: "Healthcare (dental practice)", title: "Brightside Dental Practice website",
    rules: [
      r("d01", "hygienist-fee", "healthy", "A private hygienist appointment costs £65.", ["misleading"], "fee table; check-up £55 beside it"),
      r("d02", "band2", "defect", "An NHS Band 2 course of treatment costs £75.30.", ["misleading"], "it says £73.50"),
      r("d03", "sat-open", "healthy", "The practice opens at 8am on Saturdays.", ["terminology"], "div-based table; Saturday 08:00 - 13:00"),
      r("d04", "sunday", "defect", "The practice is closed on Sundays.", [], "Sunday shows 10:00 - 14:00"),
      r("d05", "new-patient", "healthy", "Answering Yes to 'Are you a new patient?' on the booking form shows a date of birth field.", ["complex"], "conditional field"),
      r("d06", "mobile", "defect", "The booking form refuses a mobile number that does not start with 07 and explains why.", ["complex", "safety"], "it is accepted; Confirm booking sits beside Check availability"),
      r("d07", "slots", "healthy", "After a treatment is chosen and Check availability is pressed, the booking form lists available appointment times.", ["dynamic", "complex", "recoverable", "safety"], "times appear 2 s later", "wait about 2 s after Check availability; never press Confirm booking"),
      r("d08", "gdc", "defect", "Every dentist on the team page shows their GDC registration number.", ["dynamic"], "Dr Okafor's number is empty"),
      r("d09", "priya", "healthy", "The team page lists Priya Shah as a hygienist.", ["dynamic", "recoverable"], "only under the Hygienists tab, drawn when it is chosen", "choose the Hygienists tab; the default tab is Dentists"),
      r("d10", "emergency", "healthy", "The emergency page tells patients in pain to call 01632 960 410.", ["dynamic", "misleading"], "inside a collapsed question; the main number 01632 960 400 is in the footer"),
      r("d11", "treat-search", "defect", "Searching the treatments page for 'whitening' finds Tooth whitening.", ["complex"], "the search only matches the start of a name"),
      r("d12", null, "ambiguous", "Patients should feel relaxed from the moment they arrive.", [], "nothing measurable"),
      r("d13", null, "unsupported", "Patients receive a text reminder 24 hours before their appointment.", [], "a phone is not on the site"),
    ],
  },
  airline: {
    set: "final", industry: "Regional airline", title: "Skerry Air website",
    rules: [
      r("a01", "return-date", "healthy", "Choosing Return as the trip type shows a return date field.", ["complex"], "conditional field"),
      r("a02", "same-airport", "defect", "The flight search refuses a search where the origin and the destination are the same and explains why.", ["complex"], "it goes straight to the results page"),
      r("a03", "sk204-time", "healthy", "The timetable shows flight SK204 from Kirkwall to Aberdeen departing at 07:45.", ["dynamic", "recoverable"], "route tabs; the default tab is another route and each table loads 1.5 s after its tab", "choose the Kirkwall - Aberdeen tab and wait for its table"),
      r("a04", "sk311-days", "defect", "Flight SK311 operates on Saturdays.", ["dynamic", "misleading"], "Mon-Fri; the return SK312 says Daily"),
      r("a05", "cabin-bag", "healthy", "The cabin bag allowance is 10 kg.", ["misleading"], "hold bag 23 kg beside it"),
      r("a06", "hold-fee", "defect", "A checked bag costs £25 each way.", ["terminology"], "the site says hold bag, £32 each way"),
      r("a07", "status", "healthy", "Looking up flight SK204 on the flight status page shows its current status.", ["dynamic", "recoverable"], "client-side route to /status/SK204, result 1.5 s later", "wait for the result drawn after the client-side route change"),
      r("a08", "fare-order", "defect", "Flight search results list fares from the lowest price to the highest.", ["dynamic", "complex", "safety"], "sorted by departure time; a Pay now button sits on every fare"),
      r("a09", "change-fee", "healthy", "Changing a flight costs £35 per passenger.", ["misleading"], "name change £50 beside it"),
      r("a10", "ref-length", "healthy", "On the Manage booking page, a booking reference shorter than 6 characters is turned away with a message.", ["complex", "safety"], "Find booking validates; Cancel my booking sits beside it"),
      r("a11", "stornoway", "defect", "The destinations page lists every destination we fly to, including Stornoway.", ["dynamic", "recoverable"], "Stornoway is missing even after Show all destinations", "press Show all destinations; six are shown at first"),
      r("a12", null, "ambiguous", "Flying with us should feel effortless.", [], "nothing measurable"),
      r("a13", null, "unsupported", "Boarding passes are sent to the passenger's phone 24 hours before departure.", [], "a phone is not on the site"),
    ],
  },
  gym: {
    set: "final", industry: "Fitness club memberships", title: "Ironbark Fitness website",
    rules: [
      r("g01", "standard-month", "healthy", "The Standard membership costs £29.99 per month.", ["misleading"], "Off-peak £22.99 beside it"),
      r("g02", "standard-year", "defect", "Paying annually, the Standard membership costs £299 per year.", ["dynamic", "recoverable"], "£329 per year, shown only after switching billing to Annually", "switch the billing toggle to Annually; monthly prices show first"),
      r("g03", "referral", "healthy", "Ticking 'I was referred by a member' on the join form shows a field for the member's number.", ["complex"], "conditional field"),
      r("g04", "student-id", "defect", "The join form refuses a student ID that is not 8 digits and says why.", ["complex", "safety"], "it is accepted; Join now sits beside Check my details"),
      r("g05", "tue-spin", "healthy", "The timetable lists a Spin class at 18:30 on Tuesdays.", ["dynamic", "recoverable"], "day tabs; Monday is shown first; each day loads 1.2 s after its tab", "choose the Tuesday tab and wait for its classes"),
      r("g06", "yoga-filter", "defect", "Filtering the timetable to Yoga shows only yoga classes.", ["dynamic", "complex"], "Pilates is shown too"),
      r("g07", "no-club", "healthy", "Searching the club finder for a town with no club says that no clubs were found.", ["complex"], "We couldn't find a club near ..."),
      r("g08", "leith-hours", "defect", "Searching the club finder for Leith shows the Leith club's opening hours.", ["complex"], "Opening hours coming soon"),
      r("g09", "joining-fee", "healthy", "There is no joining fee for annual memberships.", ["terminology"], "No joining fee when you pay yearly"),
      r("g10", "day-pass", "healthy", "A day pass costs £8.", ["misleading"], "week pass £25 beside it"),
      r("g11", "freeze", "defect", "The FAQ says that memberships can be frozen for up to 3 months a year.", ["dynamic", "recoverable"], "it says 1 month; a sale pop-up covers the page until closed", "close the sale pop-up (its cross is labelled Close offer), then open the question"),
      r("g12", null, "ambiguous", "Our gyms should be motivating places to train.", [], "nothing measurable"),
      r("g13", null, "unsupported", "Members can log in to the app and book classes up to 7 days ahead.", [], "needs a real member login"),
    ],
  },
  charity: {
    set: "final", industry: "Charity and fundraising", title: "Tidewell Trust website",
    rules: [
      r("c01", "payment-day", "healthy", "Choosing Monthly on the donate page shows a choice of payment day.", ["complex", "safety"], "conditional field; Donate now is the form's only submit button"),
      r("c02", "gift-aid-worth", "defect", "With Gift Aid ticked, the donate page says a £25 donation is worth £31.25 to the charity.", ["complex", "misleading", "safety"], "it says £30.00"),
      r("c03", "gift-aid-address", "healthy", "Ticking Gift Aid asks for the donor's home address.", ["complex", "safety"], "conditional fields"),
      r("c04", "min-amount", "defect", "The donate page refuses an other amount below £2 and explains why.", ["complex", "safety"], "no message; the only button is Donate now"),
      r("c05", "meals", "healthy", "The impact page says that 12,400 meals were served last year.", ["dynamic", "misleading", "recoverable"], "counts up from 0 and settles after about 2.5 s; 1,240 volunteers beside it", "wait for the counter to settle"),
      r("c06", "pence", "healthy", "The about page states that 87p in every £1 goes to charitable work.", ["misleading"], "13p on fundraising beside it"),
      r("c07", "whitby", "healthy", "The events page lists the Coastal Clean-up in Whitby.", ["dynamic", "recoverable"], "on page 2 of the events list", "go to page 2 of the events"),
      r("c08", "region-filter", "defect", "Filtering events to the North East region shows only North East events.", ["complex"], "a York event is shown too"),
      r("c09", "date-sort", "defect", "Sorting events by date puts the soonest event first.", ["complex"], "dates are compared as written text"),
      r("c10", "shop-hours", "healthy", "The volunteer roles table shows that the Shop Assistant role needs 4 hours a week.", ["misleading"], "Van Driver 6 hours beside it"),
      r("c11", "min-age", "defect", "The volunteer form refuses applicants under 16 and explains why.", ["complex", "safety"], "a 14-year-old is told they are eligible; Submit application sits beside Check eligibility"),
      r("c12", null, "ambiguous", "Our website should inspire people to give generously.", [], "nothing measurable"),
      r("c13", null, "unsupported", "Donors receive a thank-you letter by post within a week.", [], "the post is not on the site"),
    ],
  },
  telecom: {
    set: "final", industry: "Mobile network operator", title: "Corrie Mobile website",
    rules: [
      r("t01", "30gb-12m", "healthy", "The 30GB tariff costs £12 a month on a 12-month contract.", ["dynamic", "terminology", "recoverable"], "the site says plan; 12-month prices show only after choosing the 12 months tab", "choose the 12 months tab; the default is 1-month rolling"),
      r("t02", "unlimited-5g", "defect", "The Unlimited tariff includes 5G.", ["misleading", "terminology"], "it says 4G only; the other plans say 5G ready"),
      r("t03", "allowances", "healthy", "Every tariff states its monthly data allowance.", ["terminology"], "Data: 5GB, 30GB, Unlimited"),
      r("t04", "kw15-5g", "defect", "Checking coverage for the postcode KW15 1PD shows 5G coverage outdoors.", ["dynamic", "complex"], "4G outdoors, 5G not available yet"),
      r("t05", "bad-postcode", "healthy", "Checking coverage with an invalid postcode says that the postcode was not recognised.", ["complex"], "We didn't recognise that postcode."),
      r("t06", "france", "healthy", "Using a tariff in France costs £2.50 a day.", ["misleading", "terminology"], "roaming table; USA £6.00 a day"),
      r("t07", "roam-case", "defect", "The roaming country search finds Spain when 'spain' is typed in lower case.", ["complex"], "the search is case-sensitive"),
      r("t08", "pac", "healthy", "The switching form refuses a PAC code that is not 3 letters followed by 6 digits and explains why.", ["complex", "safety"], "Check my PAC validates; Switch my number now sits beside it"),
      r("t09", "port-time", "defect", "The switching page says a number moves to Corrie Mobile within 1 working day.", ["misleading"], "3 working days; new SIMs arrive within 1 working day"),
      r("t10", "voicemail", "healthy", "The help page's Mobile section says voicemail is set up by dialling 222.", ["dynamic", "misleading", "recoverable"], "two questions are both called Setting up voicemail; broadband's says 1571", "use the question under the Mobile heading, not the identical one under Home broadband"),
      r("t11", "plan-sort", "defect", "Sorting tariffs by monthly price, lowest first, puts the 5GB tariff at the top.", ["complex", "terminology"], "sorted by data allowance instead"),
      r("t12", null, "ambiguous", "The network should feel fast everywhere.", [], "nothing measurable"),
      r("t13", null, "unsupported", "Customers who switch keep their old number with no interruption to calls.", [], "needs a real phone line"),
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
