/**
 * Source text for the sample PRDs. A PRD never names a defect: it states the
 * behaviour that is expected, and the shop either matches it or does not.
 */
export const VOLTCART_PRD = {
  title: "VoltCart · Product requirements",
  subtitle: "Version 1.0 · Synthetic document for ShipCheck",
  intro: [
    "VoltCart is a small online shop selling audio equipment and accessories.",
    "This document states the behaviour expected of the storefront. Each numbered",
    "requirement is independent and can be checked by using the site as a shopper",
    "would. Amounts are in Indian rupees.",
  ],
  pages: [
    {
      heading: "1. Catalogue and cart",
      requirements: [
        {
          id: "R01",
          title: "Search products by name",
          lines: [
            "A shopper can search the catalogue by product name. Matching ignores",
            "letter case, so a search for \u201cstudio\u201d returns the Studio headphones.",
            "A partial name matches. A search with no match shows an empty-result",
            "message rather than the full catalogue.",
          ],
        },
        {
          id: "R02",
          title: "Update cart quantity",
          lines: [
            "A shopper can change the quantity of a cart line. The quantity is a whole",
            "number between 1 and 10. A quantity below 1 is not accepted; removing an",
            "item is done with Remove. The line total is the unit price times the",
            "quantity.",
          ],
        },
      ],
    },
    {
      heading: "2. Pricing rules",
      requirements: [
        {
          id: "R03",
          title: "Cap the SAVE10 discount at \u20b9200",
          lines: [
            "The coupon SAVE10 takes 10 percent off the cart subtotal when that",
            "subtotal is \u20b9500 or more. The discount is capped at \u20b9200. On a subtotal",
            "of \u20b91,000 the discount is \u20b9100. On \u20b92,000 it is \u20b9200. On \u20b93,000 it is",
            "still \u20b9200, because the cap applies. A subtotal below \u20b9500 gets no",
            "discount.",
          ],
        },
        {
          id: "R04",
          title: "Reject invalid email addresses",
          lines: [
            "The checkout email field accepts an address only when it has text before",
            "the @ sign and a domain with at least one dot after it. An address such",
            "as a@b is rejected with a visible message, and the order is not placed.",
          ],
        },
        {
          id: "R05",
          title: "Sort by price, low to high",
          lines: [
            "Choosing \u201cPrice: low to high\u201d orders the visible products by their price",
            "as a number, cheapest first. A \u20b9399 item appears before a \u20b91,200 item,",
            "which appears before a \u20b93,000 item.",
          ],
        },
        {
          id: "R06",
          title: "Filter by category",
          lines: [
            "Choosing a category shows only products in that category. Choosing Audio",
            "shows no accessory, and choosing Accessories shows no audio product.",
            "Choosing All shows every product.",
          ],
        },
      ],
    },
    {
      heading: "3. Delivery and checkout",
      requirements: [
        {
          id: "R07",
          title: "Charge delivery below \u20b91,000",
          lines: [
            "Delivery costs \u20b999 when the cart subtotal is below \u20b91,000. Delivery is",
            "free when the subtotal is \u20b91,000 or more. A subtotal of exactly \u20b9999 is",
            "charged \u20b999.",
          ],
        },
        {
          id: "R08",
          title: "Add the same product twice",
          lines: [
            "Adding a product that is already in the cart increases that line's",
            "quantity to 2. The cart shows one line for that product, not two.",
          ],
        },
        {
          id: "R09",
          title: "Drop a coupon that no longer qualifies",
          lines: [
            "If an applied coupon's condition stops being met, because the shopper",
            "lowered a quantity or removed an item, the discount is no longer applied",
            "and the cart says the coupon was removed.",
          ],
        },
        {
          id: "R10",
          title: "Validate the delivery pincode",
          lines: [
            "The delivery pincode is exactly six digits. A five-digit entry is",
            "rejected with a visible message and no delivery estimate is shown.",
          ],
        },
      ],
    },
  ],
};

export const BLANK_TEMPLATE = {
  title: "Product requirements \u00b7 blank template",
  subtitle: "Fill this in and upload it to ShipCheck",
  intro: [
    "Write one numbered requirement per block. State the condition, the expected",
    "behaviour and any amounts in full. ShipCheck tests what is written here, so",
    "an exact threshold (\u201c\u20b9500 or more\u201d) is checked differently from a vague one",
    "(\u201ca large order\u201d). Keep the document to five pages and fifteen requirements.",
  ],
  blocks: [
    "R01  Title:",
    "     Precondition:",
    "     Expected behaviour:",
    "",
    "R02  Title:",
    "     Precondition:",
    "     Expected behaviour:",
    "",
    "R03  Title:",
    "     Precondition:",
    "     Expected behaviour:",
  ],
};

export const REFERENCE_DOCS = [
  {
    file: "Reference_QuickCommerce_PRD.pdf",
    title: "Quick commerce \u00b7 reference only",
    body: [
      "Testing unavailable. ShipCheck executes against e-commerce sites only.",
      "This document is included to show the shape of a requirement document in",
      "another domain. ShipCheck will not run a test plan against it.",
      "",
      "R01  A delivery slot inside 15 minutes is offered when stock is nearby.",
      "R02  A surge fee is shown before the order is confirmed.",
      "R03  An out-of-stock item is replaced only with the shopper's consent.",
    ],
  },
  {
    file: "Reference_Travel_PRD.pdf",
    title: "Travel \u00b7 reference only",
    body: [
      "Testing unavailable. ShipCheck executes against e-commerce sites only.",
      "",
      "R01  A fare quote holds for 10 minutes once selected.",
      "R02  A passenger name must match the travel document exactly.",
      "R03  A cancellation inside 24 hours of booking is free of charge.",
    ],
  },
  {
    file: "Reference_FoodDelivery_PRD.pdf",
    title: "Food delivery \u00b7 reference only",
    body: [
      "Testing unavailable. ShipCheck executes against e-commerce sites only.",
      "",
      "R01  A closed restaurant cannot be ordered from.",
      "R02  The order total includes taxes and the packaging charge.",
      "R03  A promised delivery time is shown before payment.",
    ],
  },
];
