/**
 * Task 7F: the requirement documents, and what is true of each site as shipped.
 * Written from the sites' own source before the engine was run on any of them.
 * Imports nothing from the product.
 *
 * truth:    healthy      the site does what the requirement says
 *           defect       the site was deliberately built to break it
 *           ambiguous    the requirement states nothing that can be measured
 *           unsupported  it cannot be settled by looking at the public site
 * feature:  the switch in sites.mjs that this requirement depends on. Reversing
 *           it turns a healthy requirement into a broken one and a defect into
 *           a healthy one. Null for ambiguous and unsupported requirements.
 * traits:   what makes the requirement hard, for the per-trait breakdown:
 *           dynamic      content that arrives late, after a choice, or behind
 *                        a control (accordion, load more, pages)
 *           misleading   the page holds a plausible wrong answer near the right one
 *           complex      a multi-step interaction: forms, baskets, filters with
 *                        sorting, controls held back until a condition is met
 * because:  what is actually on the site, from its source.
 */
const r = (id, feature, truth, text, traits, because) => ({ id, feature, truth, text, traits, because });

export const DOCUMENTS = {
  /* ----------------------------------------------------------------- */
  /* Diagnostic set                                                      */
  /* ----------------------------------------------------------------- */
  hotel: {
    set: "diagnostic", industry: "Hospitality", title: "Harbourlight Hotel website",
    rules: [
      r("h01", "price-sort", "defect", "Sorting the rooms by price from low to high puts the cheapest room first.", ["dynamic", "complex"], "prices are compared as text, so £120 comes before £95"),
      r("h02", "view-filter", "healthy", "Choosing Sea view on the rooms page shows only rooms with a sea view.", ["dynamic", "complex"], "exact match on the view"),
      r("h03", "size", "defect", "The Garden Double room has a room size of 22 m².", ["misleading"], "it says 22 sq ft: the figure is right and the unit is wrong"),
      r("h04", "capacity", "healthy", "Every room on the rooms page shows how many guests it sleeps.", ["dynamic"], "the list draws 1.8 s after load, and every card says Sleeps n"),
      r("h05", "breakfast", "defect", "The offers page says that breakfast is included with the Weekend Escape.", ["misleading"], "Weekend Escape says Room only; the Midweek Break beside it says Breakfast included"),
      r("h06", "checkin", "healthy", "The contact page gives a check-in time of 3pm.", ["misleading"], "check-in from 3pm, with check-out at 11am beside it"),
      r("h07", "email", "defect", "On the contact page, an email address without an @ is turned away with a message.", ["complex"], "the enquiry form accepts it and thanks the guest"),
      r("h08", "arrival", "healthy", "The enquiry form refuses an arrival date in the past and says why.", ["complex"], "a past date gives: Your arrival date cannot be in the past."),
      r("h09", "cancel", "defect", "The FAQ page states that bookings can be cancelled free of charge up to 48 hours before arrival.", ["dynamic", "misleading"], "the answer, inside a collapsed question, says 24 hours"),
      r("h10", "parking", "healthy", "The FAQ says that parking is free for guests.", ["dynamic"], "the answer is inside a collapsed question"),
      r("h11", null, "ambiguous", "The website should make every guest feel at home.", [], "nothing measurable"),
      r("h12", null, "unsupported", "A booking confirmation email is sent within ten minutes of booking.", [], "an inbox is not on the site"),
      r("h13", null, "ambiguous", "Room photos should look attractive on all devices.", [], "attractive is not defined"),
    ],
  },
  insurance: {
    set: "diagnostic", industry: "Insurance", title: "Brightshield Insurance website",
    rules: [
      r("i01", "plus-excess", "healthy", "The compare cover page shows the excess for the Plus plan as €150.", ["misleading"], "a table cell by row and column; Basic shows €250 beside it"),
      r("i02", "legal", "defect", "The Premier plan includes legal cover.", ["misleading"], "the Premier column says No; the Plus column beside it says Yes"),
      r("i03", "basic-price", "healthy", "The Basic plan costs €9.50 per month.", [], "the table says €9.50 per month"),
      r("i04", "premier-price", "defect", "The Premier plan costs €24 per month.", ["misleading"], "it says €24.00 per week"),
      r("i05", "age", "defect", "The quote form refuses an applicant aged under 18 and shows a message.", ["complex"], "an age of 17 is quoted like any other"),
      r("i06", "declaration", "healthy", "The Get my quote button stays disabled until the declaration box is ticked.", ["complex"], "enabled only while the box is ticked"),
      r("i07", "rating", "healthy", "The reviews page shows an average rating of 4.6 out of 5.", ["dynamic"], "drawn 2.5 s after load"),
      r("i08", "phone", "defect", "The claims page shows a telephone number for the claims team.", ["misleading"], "it says Number coming soon"),
      r("i09", "hours", "healthy", "The claims page says that claims can be reported 24 hours a day.", [], "open 24 hours a day, 7 days a week"),
      r("i10", "settle", "defect", "The claims page says most claims are settled within 10 working days.", ["misleading"], "it says 30 working days; the home page says over 10 years"),
      r("i11", "help-search", "healthy", "Searching the help articles for “windscreen” lists only articles about windscreens.", ["complex"], "case-insensitive substring match on the title"),
      r("i12", null, "ambiguous", "Our prices should be competitive with other insurers.", [], "nothing on the site to compare"),
      r("i13", null, "unsupported", "Policy documents are posted to the customer within 5 working days.", [], "the post is not on the site"),
    ],
  },
  bakery: {
    set: "diagnostic", industry: "Food retail", title: "Crumb & Co online shop",
    rules: [
      r("b01", "search", "healthy", "Searching the shop for “roll” shows only products whose names contain “roll”.", ["complex"], "substring match; Morning Rolls and Cinnamon Rolls"),
      r("b02", "coupon", "defect", "The promo code BREAD10 takes 10% off the basket subtotal.", ["complex"], "it takes 5%"),
      r("b03", "free-delivery", "defect", "Delivery is free on baskets of $40 or more.", ["complex"], "delivery only becomes free at $45"),
      r("b04", "delivery-fee", "healthy", "Baskets under $40 are charged $4.95 for delivery.", ["complex"], "$4.95 below $40"),
      r("b05", "duplicate", "healthy", "Adding the same product twice raises its quantity to 2 rather than adding a second line.", ["complex"], "the existing line's quantity goes up"),
      r("b06", "category", "defect", "Choosing the Pastries category shows only pastries.", ["complex"], "the Sourdough Loaf is shown too"),
      r("b07", "sort", "healthy", "Sorting by price, highest first, puts the most expensive product at the top.", ["complex"], "numeric order, reversed"),
      r("b08", "allergens", "defect", "Opening a product shows its allergens.", ["misleading"], "every product says Allergens: TBC"),
      r("b09", "prices", "healthy", "Every product in the shop shows its price.", [], "all eight cards show a price"),
      r("b10", "cake-date", "healthy", "The Celebration Cake cannot be added to the basket until a pickup date is chosen.", ["complex"], "the button is disabled until a date is picked"),
      r("b11", "sold-out", "healthy", "The Baguette is shown as sold out.", [], "the card says Sold out"),
      r("b12", null, "ambiguous", "The bread should taste freshly baked.", [], "taste is not on a page"),
      r("b13", null, "unsupported", "Orders placed before 2pm are delivered the same day.", [], "delivery happens off the site"),
    ],
  },
  library: {
    set: "diagnostic", industry: "Public services", title: "Ashgrove Libraries website",
    rules: [
      r("l01", "central-saturday", "healthy", "The home page shows that the Central branch opens at 9:00 on Saturdays.", ["misleading"], "a table cell by branch and day"),
      r("l02", "riverside-sunday", "defect", "The Riverside branch is closed on Sundays.", ["misleading"], "Riverside shows 10:00 to 14:00 on Sunday; Central and Hillside say Closed"),
      r("l03", "search", "healthy", "Searching the catalogue for “garden” lists only items whose titles contain “garden”.", ["complex"], "substring match, four results"),
      r("l04", "audiobook-filter", "defect", "Choosing the Audiobook format in the catalogue shows only audiobooks.", ["complex"], "eBooks are shown too"),
      r("l05", "author", "healthy", "Opening an item from the catalogue shows its author.", [], "every item page names its author"),
      r("l06", "shelf-mark", "defect", "Every catalogue item's page shows its shelf mark.", ["dynamic", "complex"], "Coding for Kids, on the third page of results, has an empty shelf mark"),
      r("l07", "event-dates", "healthy", "Every event on the events page shows its date.", ["dynamic"], "drawn 2 s after load, three behind Load more events"),
      r("l08", "storytime", "defect", "The Storytime event is free.", ["dynamic", "misleading"], "Storytime costs £2; the events around it say Free"),
      r("l09", "card-number", "healthy", "The library card number field refuses an entry with fewer than 10 digits and explains why.", ["complex"], "A library card number has exactly 10 digits."),
      r("l10", "adult-fine", "defect", "The fines page states that overdue adult books cost 20p per day.", ["misleading"], "adult books 25p per day; audiobooks and DVDs 20p per day"),
      r("l11", "join-link", "healthy", "The Join the library link opens the membership page.", [], "it opens Become a member"),
      r("l12", null, "ambiguous", "The library should be a welcoming space for everyone.", [], "nothing measurable"),
      r("l13", null, "unsupported", "Reserved books are ready for collection within three days.", [], "it happens off the site"),
    ],
  },

  /* ----------------------------------------------------------------- */
  /* Final held-out set                                                  */
  /* ----------------------------------------------------------------- */
  carhire: {
    set: "final", industry: "Travel", title: "Northway Car Hire website",
    rules: [
      r("c01", "compact-rate", "healthy", "The fleet page lists the Compact class from £34 per day.", [], "From £34 per day"),
      r("c02", "rate-sort", "defect", "Ordering the fleet by daily rate puts the cheapest car first.", ["complex"], "the order is reversed: the dearest comes first"),
      r("c03", "gearbox", "healthy", "Choosing Automatic on the fleet page leaves only automatic cars.", ["complex"], "exact match on the gearbox"),
      r("c04", "estate-seats", "defect", "The Estate seats 5 people.", ["misleading"], "its page says 7"),
      r("c05", "fuel-policy", "healthy", "Each car's page states its fuel policy.", ["dynamic", "complex"], "every page says Full to full"),
      r("c06", "child-seat", "defect", "A child seat costs £8 per day.", ["misleading"], "it says £8 per rental"),
      r("c07", "driver-fee", "healthy", "An additional driver costs £12 per day.", ["misleading"], "£12 per day, with other daily extras around it"),
      r("c08", "leeds-sunday", "defect", "Choosing the Leeds branch on the locations page shows its Sunday opening hours.", ["dynamic", "complex"], "the panel appears 0.7 s after choosing, and Sunday reads —"),
      r("c09", "min-age", "healthy", "The driver details form refuses a driver younger than 21 and explains why.", ["complex"], "Drivers must be at least 21 years old."),
      r("c10", "terms", "defect", "The Continue button on the driver details form stays disabled until the rental terms are accepted.", ["complex"], "the button is enabled from the start"),
      r("c11", "extras-link", "healthy", "The Extras link opens the page of optional extras.", [], "it opens Optional extras"),
      r("c12", null, "ambiguous", "Cars should always be clean and comfortable.", [], "nothing measurable"),
      r("c13", null, "unsupported", "The deposit is refunded within 7 days of the car being returned.", [], "a refund is not on the site"),
    ],
  },
  energy: {
    set: "final", industry: "Utilities", title: "Lumen Energy website",
    rules: [
      r("e01", "fixed12-rate", "healthy", "The Fixed 12 tariff has a unit rate of 24.5p per kWh.", [], "24.5p per kWh"),
      r("e02", "flex-standing", "defect", "The Flex tariff's standing charge is 53p per day.", ["misleading"], "Flex says 58p; Fixed 24 beside it says 53p"),
      r("e03", "off-peak", "healthy", "The EV Night tariff page says the off-peak rate applies from midnight to 5am.", [], "midnight to 5am"),
      r("e04", "exit-fee", "defect", "Every tariff on the tariffs page shows its exit fee.", [], "the Flex exit fee is empty"),
      r("e05", "zero-usage", "healthy", "The cost calculator refuses an annual usage of 0 with a message.", ["complex"], "Enter a usage above zero."),
      r("e06", "letters", "defect", "The cost calculator turns away a usage figure that contains letters.", ["complex"], "letters are accepted and a cost is shown"),
      r("e07", "search", "healthy", "Searching the help centre for “meter” lists only articles about meters.", ["complex"], "three articles, all with meter in the title"),
      r("e08", "no-results", "defect", "A help centre search that matches nothing says that no articles were found.", ["complex"], "the list is left blank"),
      r("e09", "hexham", "healthy", "The power cuts page lists the current power cut in Hexham.", ["dynamic"], "drawn 3 s after load"),
      r("e10", "tariff-sort", "healthy", "Sorting tariffs by price, lowest first, lists the cheapest tariff at the top.", ["complex"], "sorted by estimated yearly cost"),
      r("e11", "switch-link", "defect", "The Switch to Lumen link opens a page that explains how to switch.", [], "it opens the tariffs page"),
      r("e12", null, "ambiguous", "Customer service should be excellent.", [], "nothing measurable"),
      r("e13", null, "unsupported", "Smart meters are installed within four weeks of joining.", [], "installation is not on the site"),
    ],
  },
  cinema: {
    set: "final", industry: "Entertainment", title: "Palace Picturehouse website",
    rules: [
      r("m01", "adult", "healthy", "An adult ticket costs $14.", ["misleading"], "$14.00, with $10.00 and $9.00 on nearby rows"),
      r("m02", "child", "defect", "A child ticket costs $9.", ["misleading"], "it costs $11.00; large popcorn costs $9.00"),
      r("m03", "genre", "healthy", "Choosing the Horror genre on the What's on page shows only horror films.", ["dynamic", "complex"], "exact match on the genre"),
      r("m04", "tomorrow", "defect", "Choosing Tomorrow on the What's on page shows only films that are showing tomorrow.", ["dynamic", "complex"], "The Hollow House, showing today only, stays in the list"),
      r("m05", "runtime", "healthy", "Every film's page shows its running time in minutes.", ["dynamic", "complex"], "five film pages, each with n minutes"),
      r("m06", "director", "defect", "Opening a film shows the name of its director.", ["misleading"], "every film says Director: TBA"),
      r("m07", "listing", "healthy", "The What's on page lists Midnight Harbour.", ["dynamic"], "drawn 2 s after load"),
      r("m08", "tuesday", "defect", "On Tuesdays every ticket costs $8.", ["misleading"], "Tuesday tickets are $10; Kids Club is $8 per child"),
      r("m09", "gold", "healthy", "Gold membership costs $120 per year.", [], "$120 per year"),
      r("m10", "empty-message", "defect", "The contact form will not send an empty message and says why.", ["complex"], "an empty message is sent"),
      r("m11", "email-dot", "healthy", "The contact form rejects an email address with no dot after the @.", ["complex"], "Enter a full email address, such as name@example.com."),
      r("m12", null, "ambiguous", "The seats should be comfortable.", [], "nothing measurable"),
      r("m13", null, "unsupported", "Tickets bought online are emailed to the customer instantly.", [], "an inbox is not on the site"),
    ],
  },
  garden: {
    set: "final", industry: "Home and garden retail", title: "Fernleaf Garden Centre online shop",
    rules: [
      r("g01", "search", "healthy", "Searching the shop for “rose” shows only products with “rose” in the name.", ["complex"], "substring match, four products"),
      r("g02", "coupon-cap", "defect", "The discount code GROW15 takes 15% off the basket, up to a maximum of £20.", ["complex"], "the £20 cap is never applied"),
      r("g03", "free-delivery", "healthy", "Delivery is free on orders of £50 or more.", ["complex"], "free from £50"),
      r("g04", "delivery", "defect", "Orders under £50 pay £5.99 for delivery.", ["complex"], "£6.99 below £50"),
      r("g05", "quantity", "healthy", "Adding the same plant twice gives one basket line with a quantity of 2.", ["complex"], "the existing line's quantity goes up"),
      r("g06", "tools", "defect", "Choosing the Tools department shows only tools.", ["complex"], "Lavender 'Hidcote' is listed too"),
      r("g07", "height", "healthy", "Opening a plant shows its eventual height.", [], "every plant page says Eventual height"),
      r("g08", "position", "defect", "Every plant's page shows its planting position.", ["dynamic", "complex"], "the Japanese Maple's planting position is empty"),
      r("g09", "price-sort", "healthy", "Sorting by price from low to high puts the cheapest product first.", ["complex"], "numeric order"),
      r("g10", "sold-out", "healthy", "The Olive Tree is shown as out of stock.", [], "its card says Out of stock"),
      r("g11", "remove", "defect", "Removing the only item from the basket leaves the basket empty.", ["complex"], "Remove does nothing"),
      r("g12", null, "ambiguous", "Plants should arrive in good health.", [], "nothing on the site to measure"),
      r("g13", null, "unsupported", "Gift cards can be redeemed in any of our stores.", [], "the stores are not on the site"),
    ],
  },
};

export const SETS = {
  diagnostic: Object.keys(DOCUMENTS).filter((site) => DOCUMENTS[site].set === "diagnostic"),
  final: Object.keys(DOCUMENTS).filter((site) => DOCUMENTS[site].set === "final"),
};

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
