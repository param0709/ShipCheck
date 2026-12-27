/**
 * Illustrative content for the marketing preview only. It is never read by a
 * real run, never written into session state, and every surface that shows it
 * must label it. Numbers here prove nothing about the product.
 */
export const SAMPLE_NOTICE =
  "Sample data, shown to illustrate the interface. These are not results from a real test run.";

export const SAMPLE_REQUIREMENTS = [
  { id: "R01", text: "Search products by name", category: "Functional", support: "Supported" },
  { id: "R02", text: "Update cart quantity", category: "Functional", support: "Supported" },
  { id: "R03", text: "Cap SAVE10 discount at ₹200", category: "Business rule", support: "Supported" },
  { id: "R04", text: "Reject invalid email addresses", category: "Form validation", support: "Supported" },
] as const;

export const SAMPLE_EXECUTION = [
  { at: "00:12", text: "Opened the catalogue at the desktop viewport" },
  { at: "00:21", text: "Searched for “Studio headphones” and read the result list" },
  { at: "00:38", text: "Added one item to the cart and re-read the subtotal" },
  { at: "00:51", text: "Applied SAVE10 and compared the discount with the stated cap" },
  { at: "01:04", text: "Repeated the mismatch once in a clean session to confirm it" },
] as const;

export const SAMPLE_RESULTS = {
  prdFulfilment: "70%",
  satisfied: 7,
  failed: 2,
  unchecked: 1,
  totalTests: 20,
  passedTests: 16,
  failedTests: 3,
  uncheckedTests: 1,
} as const;
