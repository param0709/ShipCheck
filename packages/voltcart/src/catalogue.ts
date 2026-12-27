export type Category = "Audio" | "Accessories";

export interface Product {
  readonly id: string;
  readonly name: string;
  readonly category: Category;
  /** Integer paise. */
  readonly price: number;
  readonly blurb: string;
  readonly inStock: boolean;
  readonly art: { readonly body: string; readonly accent: string };
}

/** Ten synthetic products. No real brand, no live data, no external image. */
export const PRODUCTS: readonly Product[] = [
  {
    id: "vc-01",
    name: "Studio headphones",
    category: "Audio",
    price: 300_000,
    blurb: "Over-ear, wired, closed back. The one the sample PRD talks about.",
    inStock: true,
    art: { body: "#1B2559", accent: "#FF7A1A" },
  },
  {
    id: "vc-02",
    name: "Wireless earbuds",
    category: "Audio",
    price: 120_000,
    blurb: "In-ear, charging case, six hours a charge.",
    inStock: true,
    art: { body: "#1B2559", accent: "#FFB266" },
  },
  {
    id: "vc-03",
    name: "Desk speaker",
    category: "Audio",
    price: 249_900,
    blurb: "Single driver, front port, wood veneer.",
    inStock: true,
    art: { body: "#22306E", accent: "#FF7A1A" },
  },
  {
    id: "vc-04",
    name: "Clip-on microphone",
    category: "Audio",
    price: 89_900,
    blurb: "Omnidirectional lapel microphone with a wind shield.",
    inStock: true,
    art: { body: "#2A3A82", accent: "#FFD9B3" },
  },
  {
    id: "vc-05",
    name: "Portable amplifier",
    category: "Audio",
    price: 450_000,
    blurb: "Pocket headphone amplifier with a gain switch.",
    inStock: false,
    art: { body: "#1B2559", accent: "#FF9A47" },
  },
  {
    id: "vc-06",
    name: "Braided cable",
    category: "Accessories",
    price: 49_900,
    blurb: "One and a half metres, right-angled plug.",
    inStock: true,
    art: { body: "#344054", accent: "#FF7A1A" },
  },
  {
    id: "vc-07",
    name: "Carry case",
    category: "Accessories",
    price: 79_900,
    blurb: "Hard shell, moulded for over-ear headphones.",
    inStock: true,
    art: { body: "#475467", accent: "#FFB266" },
  },
  {
    id: "vc-08",
    name: "Replacement ear pads",
    category: "Accessories",
    price: 99_900,
    blurb: "Memory foam, fits the Studio headphones.",
    inStock: true,
    art: { body: "#344054", accent: "#FFD9B3" },
  },
  {
    id: "vc-09",
    name: "Desk stand",
    category: "Accessories",
    price: 159_900,
    blurb: "Weighted aluminium headphone stand.",
    inStock: true,
    art: { body: "#475467", accent: "#FF9A47" },
  },
  {
    id: "vc-10",
    name: "Travel adapter",
    category: "Accessories",
    price: 39_900,
    blurb: "Two-pin to three-pin, surge protected.",
    inStock: true,
    art: { body: "#344054", accent: "#FF7A1A" },
  },
];

export const CATEGORIES: readonly Category[] = ["Audio", "Accessories"];
