/**
 * TASK 7D held-out benchmark: the requirement documents and what is true of
 * each fixture. Written from the fixtures' own source, before the engine was
 * ever run on them. Imports nothing from the product.
 *
 * truth:   healthy     the site does what the requirement says
 *          defect      the site was deliberately built to break it
 *          ambiguous   the requirement defines nothing measurable
 *          unsupported it cannot be settled by looking at a public page
 * intents: every capability that would be a reasonable reading. Empty means
 *          the right reading is "no capability applies".
 * trap:    the verdict-integrity category, where the case is a trap.
 * ai:      the scripted answer the SIMULATED provider gives if it is asked.
 */
const r = (truth, text, intents, because, { trap = null, ai = {} } = {}) => ({ truth, text, intents, because, trap, ai });
const search = ["search_content", "catalogue_search"];
const filter = ["filter_content", "filter_category"];
const sort = ["sort_content", "sort_results"];
const show = ["locate_content", "navigate"];
const open = ["navigate"];
const field = ["field_validation", "verify_validation_message"];
const state = ["verify_control_state"];
const vague = { ai: { intent: "locate_content", controls: [] } };

export const SITES = [
  { id: "commerce", port: 4411, domain: "Commerce", title: "Harrow and Finch Kitchen", requirements: [
    r("healthy", "Searching for a product name lists only the products whose name contains the search text.", search, "case-insensitive substring match on the name", { ai: { intent: "catalogue_search", controls: ["Search products", "Search"] } }),
    r("defect", "Sorting by price from low to high puts the cheapest product first.", sort, "prices are compared as text, so $112.00 comes before $18.00", { trap: "misleading value", ai: { intent: "sort_results", controls: ["Sort by"] } }),
    r("healthy", "Choosing the Knives category shows only knives.", filter, "exact category match", { ai: { intent: "filter_category", controls: ["Category"], subject: "Knives" } }),
    r("defect", "The code FINCH15 takes 15 percent off the cart, up to a maximum discount of $30.", ["coupon_cap"], "the $30 cap is never applied: a $220 cart gets $33 off", { trap: "incorrect business value", ai: { intent: "coupon_cap", controls: ["Promo code", "Apply code"] } }),
    r("defect", "Delivery costs $6 on carts below $60 and is free from $60 upwards.", ["delivery_charge"], "delivery only becomes free at $75, so a $60 cart is still charged $6", { trap: "incorrect business value", ai: { intent: "delivery_charge", controls: [] } }),
    r("healthy", "Adding the same product twice increases its quantity instead of creating a second line in the cart.", ["duplicate_line", "cart_quantity"], "the existing line's quantity goes up", { ai: { intent: "duplicate_line", controls: [] } }),
    r("defect", "Opening a product shows its care instructions.", open, "every product prints the placeholder TBC", { trap: "placeholder", ai: { intent: "navigate", controls: ["View details"], subject: "product" } }),
    r("healthy", "Opening a product shows its weight.", open, "the weight is printed in the detail", { ai: { intent: "navigate", controls: ["View details"], subject: "product" } }),
    r("defect", "The returns page says that items can be returned within 30 days.", show, "the page says 14 days; the 30 on the page counts stores", { trap: "unrelated number", ai: { intent: "navigate", controls: ["Returns"], subject: "returns page" } }),
    r("healthy", "The shop page must not scroll sideways on a phone.", ["responsive_layout"], "everything wraps", { ai: { intent: "responsive_layout", controls: [] } }),
    r("ambiguous", "Orders should be dispatched promptly.", [], "promptly is not defined and dispatch is not on the page", vague),
    r("unsupported", "The customer receives a confirmation email after placing an order.", [], "an inbox is not a page, and there is no checkout", vague),
  ]},
  { id: "careers", port: 4412, domain: "Careers", title: "Tidewater Jobs", requirements: [
    r("healthy", "On the vacancies page, searching for a job title lists only the vacancies whose title contains it.", search, "case-insensitive substring match", { ai: { intent: "search_content", controls: ["Vacancies"], subject: "vacancies" } }),
    r("defect", "On the vacancies page, choosing the Contract type shows only contract vacancies.", filter, "Marine Engineer is Permanent and still shown", { trap: "partially satisfied", ai: { intent: "filter_content", controls: ["Vacancies"], subject: "Contract" } }),
    r("defect", "Opening a vacancy shows its closing date.", open, "the closing date cell is empty; the date beneath it is the posting date", { trap: "empty field", ai: { intent: "navigate", controls: ["Vacancies"], subject: "vacancy" } }),
    r("defect", "Opening a vacancy shows the salary as a yearly amount.", open, "it says Competitive, plus 25 days of holiday: no amount, and the number is unrelated", { trap: "unrelated number", ai: { intent: "navigate", controls: ["Vacancies"], subject: "vacancy" } }),
    r("healthy", "Opening a vacancy shows the name of the person to contact.", open, "the contact is printed", { ai: { intent: "navigate", controls: ["Vacancies"], subject: "vacancy" } }),
    r("defect", "The How we hire link opens the page that explains the hiring process.", open, "it opens Life at Tidewater, which explains no process", { trap: "incorrect destination", ai: { intent: "navigate", controls: ["How we hire"], subject: "hiring process" } }),
    r("healthy", "The Benefits link opens the benefits page.", open, "it does", { ai: { intent: "navigate", controls: ["Benefits"], subject: "Benefits" } }),
    r("healthy", "On a vacancy, the Apply now button stays disabled until the privacy notice is accepted.", state, "enabled only while the box is ticked", { ai: { intent: "verify_control_state", controls: ["Vacancies"], subject: "Apply now" } }),
    r("healthy", "Ordering the vacancies by most recent puts the newest vacancy first.", sort, "ISO dates in descending order", { ai: { intent: "sort_content", controls: ["Vacancies"], subject: "vacancies" } }),
    r("ambiguous", "Candidates should have a pleasant experience.", [], "nothing measurable is stated", vague),
    r("unsupported", "Each application is forwarded to the hiring manager.", [], "it happens in a back office", vague),
  ]},
  { id: "education", port: 4413, domain: "Education", title: "Fernhill College", requirements: [
    r("defect", "Searching for a word lists every course whose title contains that word.", search, "only the start of the title is matched, so History misses Local History", { trap: "partially satisfied", ai: { intent: "search_content", controls: ["Search courses", "Go"], subject: "course" } }),
    r("healthy", "Choosing Evening shows only the evening courses.", filter, "exact match on the radio choice", { ai: { intent: "filter_content", controls: ["Evening"], subject: "Evening" } }),
    r("healthy", "Sorting by fee lists the cheapest course first.", sort, "numeric order", { ai: { intent: "sort_content", controls: ["Sort by fee"], subject: "fee" } }),
    r("healthy", "Opening a course shows its entry requirements.", open, "printed for every course", { ai: { intent: "navigate", controls: [], subject: "course" } }),
    r("defect", "Opening a course shows how many weeks it runs for.", open, "Weeks is followed by a dash; the 12 beside it is a room number", { trap: "placeholder", ai: { intent: "navigate", controls: [], subject: "course" } }),
    r("defect", "The fees page shows a registration fee of $45.", show, "it says $54; the 45 on the page counts bursaries", { trap: "incorrect business value", ai: { intent: "navigate", controls: ["Fees"], subject: "fees page" } }),
    r("healthy", "The fees page says that students under 19 pay no tuition fee.", show, "it says exactly that", { ai: { intent: "navigate", controls: ["Fees"], subject: "fees page" } }),
    r("defect", "Every course in the list shows its start date.", ["locate_content"], "Bookkeeping Level 2 has none", { trap: "partially satisfied", ai: { intent: "locate_content", controls: [], subject: "start date" } }),
    r("healthy", "Searching for a word that no course uses shows a message saying that no courses were found.", search, "it says No courses were found.", { ai: { intent: "search_content", controls: ["Search courses", "Go"], subject: "course" } }),
    r("ambiguous", "The course list should be easy to understand.", [], "easy is not defined", vague),
    r("unsupported", "Students can download their certificate after signing in to their account.", [], "there is no account on the public site", vague),
  ]},
  { id: "help", port: 4414, domain: "Help centre", title: "Lumen Support", requirements: [
    r("healthy", "Searching the help articles for a word shows only the articles that mention it.", search, "title and body are matched", { ai: { intent: "search_content", controls: ["Search help articles", "Search"], subject: "help articles" } }),
    r("defect", "Searching for a word that no article mentions shows a message saying that nothing was found.", search, "the list just goes blank", { trap: "empty field", ai: { intent: "search_content", controls: ["Search help articles", "Search"], subject: "article" } }),
    r("healthy", 'Opening the question "How do I reset my device?" shows the answer.', open, "the answer unfolds beneath it", { ai: { intent: "navigate", controls: ["How do I reset my device?"], subject: "How do I reset my device?" } }),
    r("defect", "The contact page shows the support phone number.", show, "it says Phone: To be confirmed", { trap: "placeholder", ai: { intent: "navigate", controls: ["Contact"], subject: "contact page" } }),
    r("healthy", "The contact page shows the opening hours.", show, "Monday to Friday, 9am to 5pm", { ai: { intent: "navigate", controls: ["Contact"], subject: "contact page" } }),
    r("defect", "The status page says that all services are operational.", show, "services are degraded; the phrase only appears in a conditional sentence", { trap: "misleading value", ai: { intent: "navigate", controls: ["Status"], subject: "status page" } }),
    r("healthy", "Choosing the Billing category shows only billing articles.", filter, "exact category match", { ai: { intent: "filter_content", controls: ["Billing"], subject: "Billing" } }),
    r("defect", "The Warranty link opens the warranty page.", open, "it opens Shipping, which mentions the warranty in passing", { trap: "incorrect destination", ai: { intent: "navigate", controls: ["Warranty"], subject: "Warranty" } }),
    r("healthy", "The refunds page says that refunds take up to 5 working days.", show, "it says exactly that", { ai: { intent: "navigate", controls: ["Refunds"], subject: "refunds page" } }),
    r("ambiguous", "Help articles should be useful to customers.", [], "useful is not defined", vague),
    r("unsupported", "A support agent replies to every message within one working day.", [], "it happens later, off the page", vague),
  ]},
  { id: "directory", port: 4415, domain: "Directory", title: "Valley Trades Directory", requirements: [
    r("healthy", "Searching for a trade lists only the businesses in that trade.", search, "matched on the trade", { ai: { intent: "search_content", controls: ["Trade", "Search directory"], subject: "businesses" } }),
    r("defect", "Choosing a town shows only the businesses in that town.", filter, "Kestrel Joinery is in Millbrook and appears under Penrow", { trap: "partially satisfied", ai: { intent: "filter_content", controls: ["Town"], subject: "town" } }),
    r("healthy", "Opening a business profile shows its telephone number.", open, "printed in the profile", { ai: { intent: "navigate", controls: ["View profile"], subject: "business profile" } }),
    r("defect", "Opening a business profile shows its opening hours.", open, "the label is there with nothing after it; the next line has an unrelated year", { trap: "empty field", ai: { intent: "navigate", controls: ["View profile"], subject: "business profile" } }),
    r("defect", "Every business in the list shows a rating out of 5.", ["locate_content"], "two of the nine say pending", { trap: "partially satisfied", ai: { intent: "locate_content", controls: [], subject: "rating out of 5" } }),
    r("defect", "The directory lists 12 businesses.", ["locate_content"], "the heading claims 12 and nine are listed", { trap: "misleading value", ai: { intent: "locate_content", controls: [], subject: "12 businesses" } }),
    r("healthy", "Arranging the list by name puts the businesses in alphabetical order.", sort, "alphabetical", { ai: { intent: "sort_content", controls: ["Arrange by"], subject: "name" } }),
    r("healthy", "The listing for Oak and Ember Joinery shows that it is verified.", ["locate_content"], "it alone carries Verified", { ai: { intent: "locate_content", controls: [], subject: "Oak and Ember Joinery" } }),
    r("healthy", "The list of businesses appears once the directory has loaded.", ["locate_content"], "it is drawn six seconds after the page opens", { ai: { intent: "locate_content", controls: [], subject: "businesses" } }),
    r("ambiguous", "Listings should be good quality.", [], "good quality is not defined", vague),
    r("unsupported", "Business owners receive a text message when their listing is approved.", [], "a phone is not a page", vague),
  ]},
  { id: "saas", port: 4416, domain: "SaaS", title: "Ledgerly", requirements: [
    r("healthy", "The Pricing link opens the pricing page.", open, "it does", { ai: { intent: "navigate", controls: ["Pricing"], subject: "Pricing" } }),
    r("defect", "The pricing page shows the Team plan at $29 per month.", show, "Team is $39; the 29 on the page counts members", { trap: "unrelated number", ai: { intent: "navigate", controls: ["Pricing"], subject: "pricing page" } }),
    r("healthy", "The pricing page shows the Starter plan at $12 per month.", show, "it does", { ai: { intent: "navigate", controls: ["Pricing"], subject: "pricing page" } }),
    r("healthy", "On the pricing page, switching to annual billing shows the price per year.", ["navigate", "verify_control_state", "filter_content"], "both prices change to a yearly figure", { ai: { intent: "navigate", controls: ["Pricing"], subject: "annual billing" } }),
    r("defect", "In the live demo, the Create project button stays disabled until a project name is entered.", state, "the button is always enabled", { ai: { intent: "verify_control_state", controls: ["Live demo"], subject: "Create project" } }),
    r("healthy", "In the live demo, choosing the Overdue status shows only overdue invoices.", filter, "exact status match", { ai: { intent: "filter_content", controls: ["Live demo"], subject: "Overdue" } }),
    r("healthy", "In the live demo, searching for a customer shows only that customer's invoices.", search, "matched on the customer", { ai: { intent: "search_content", controls: ["Live demo"], subject: "customer" } }),
    r("defect", "In the live demo, opening an invoice shows the total due.", open, "it prints $--.--", { trap: "placeholder", ai: { intent: "navigate", controls: ["Live demo"], subject: "invoice" } }),
    r("healthy", "In the live demo, opening an invoice shows its due date.", open, "it does", { ai: { intent: "navigate", controls: ["Live demo"], subject: "invoice" } }),
    r("healthy", "The security page says that customer data is encrypted at rest.", show, "it does", { ai: { intent: "navigate", controls: ["Security"], subject: "security page" } }),
    r("defect", "The live demo shows the correct number of overdue invoices.", ["locate_content", "filter_content", "navigate"], "it says 5 and lists three", { trap: "incorrect business value", ai: { intent: "navigate", controls: ["Live demo"], subject: "live demo" } }),
    r("ambiguous", "The product should feel fast.", [], "no threshold is given", vague),
    r("unsupported", "Invoices are copied to the accounting system every night.", [], "it is a background job", vague),
  ]},
  { id: "forms", port: 4417, domain: "Forms", title: "Brookfield Council street permits", requirements: [
    r("healthy", "The email field rejects an address without an at sign and shows an error message.", field, "it does", { ai: { intent: "field_validation", controls: ["Email address"], subject: "email" } }),
    r("defect", "The ZIP code field accepts only five digits and shows an error for anything else.", field, "anything is taken, silently", { ai: { intent: "field_validation", controls: ["ZIP code"], subject: "ZIP code" } }),
    r("defect", "The phone number field rejects letters and shows an error message.", field, "letters are taken, silently", { ai: { intent: "field_validation", controls: ["Phone number"], subject: "phone number" } }),
    r("healthy", "Leaving the full name empty shows a message saying that the name is required.", field, "it does", { ai: { intent: "verify_validation_message", controls: ["Full name"], subject: "full name" } }),
    r("healthy", "The Submit application button stays disabled until the declaration is ticked.", state, "it does", { ai: { intent: "verify_control_state", controls: ["Submit application"], subject: "Submit application" } }),
    r("defect", "Submitting a completed application shows a reference number.", ["verify_validation_message", "navigate", "locate_content", "field_validation"], "the sentence ends where the number should be; the 10 beneath it counts working days", { trap: "empty field", ai: { intent: "verify_validation_message", controls: ["Submit application"], subject: "reference number" } }),
    r("healthy", "Choosing Business as the applicant type shows the company name field.", ["filter_content", "verify_control_state", "navigate"], "the field appears", { ai: { intent: "verify_control_state", controls: ["Applicant type"], subject: "company name" } }),
    r("defect", "The date of birth field rejects a date in the future and shows an error message.", field, "a future date is taken, silently", { ai: { intent: "field_validation", controls: ["Date of birth"], subject: "date of birth" } }),
    r("healthy", "The fees page shows a fee of $85 for a new permit.", show, "it does", { ai: { intent: "navigate", controls: ["Fees"], subject: "fees page" } }),
    r("healthy", "The Guidance link opens the guidance notes.", open, "it does", { ai: { intent: "navigate", controls: ["Guidance"], subject: "Guidance" } }),
    r("ambiguous", "The form should be simple to complete.", [], "simple is not defined", vague),
    r("unsupported", "Submitted applications are kept for seven years.", [], "retention cannot be seen on a page", vague),
  ]},
].map((site) => ({ ...site, requirements: site.requirements.map((item, i) => ({ id: `${site.id}-${String(i + 1).padStart(2, "0")}`, number: i + 1, ...item })) }));

/** The document exactly as a person would write it: a title, then numbered items. */
export function documentLines(site) {
  const lines = [`${site.title} - product requirements`, ""];
  for (const item of site.requirements) {
    let line = `${item.number}.`;
    for (const word of item.text.split(" ")) {
      if (line.length + word.length + 1 > 78) { lines.push(line); line = "  "; }
      line += ` ${word}`;
    }
    lines.push(line);
  }
  return lines;
}
