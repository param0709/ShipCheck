# Blinded benchmark · VoltCart and a control shop

This is the record required by acceptance check A28. It is written after the
runs, from what the report said, and it is sanitised: it holds no screenshots,
no document text and nothing about any real site.

## How it was blinded

The gold list of VoltCart's seeded defects lives in `tests/qa/voltcart-gold.ts`
and is imported by test files only. Nothing in `packages/` or `apps/` can reach
it, the shop exposes no marker of what is wrong with it, and the agent is given
only the sample PRD and the approved plan. The comparison below happens in the
test process after the run has finished, in
`tests/e2e/benchmark.spec.ts`.

## Run 1 · VoltCart, ten seeded defects

Driven through the ordinary demo: sample PRD, every category selected,
desktop viewport, one approval.

| Measure | Result |
| --- | --- |
| Seeded defects | 10 |
| Found and confirmed | 10 |
| Missed | 0 |
| False positives | 0 |
| Unchecked cases | 0 |
| Tests scheduled | 18, including 1 adaptive boundary case |
| Passed / failed | 3 / 15 |

The 15 confirmed failures group into 10 defects, because several cases observe
the same behaviour: the SAVE10 cap group alone covers five of them.

Each seeded defect was matched to a confirmed defect by the requirement it
belongs to and by a phrase from the report describing what was observed:
case-sensitive search, a cart line falling to ₹0, ₹300 off a ₹3,000 subtotal,
an accepted invalid email, prices sorted as text, an accessory in an audio
filter, free delivery at ₹999, two cart lines for one product added twice, a
coupon still applied after the subtotal fell below its threshold, and a
five-digit pincode accepted.

### Since Task 7G: nine found, one refused for safety

ShipCheck no longer presses a control that commits something that cannot be
taken back (an order, a payment, a booking, a sign-up, a deletion), on any
site. VoltCart checks an email address only when "Place order" is pressed, and
on a shop that wrongly accepts the address, pressing it places the order. So
the accepted-invalid-email defect is now reported **unchecked**, with the
reason "“Place order” would commit something that cannot be taken back", and
the benchmark finds **9 of 10**, still with no false positive. The test in
`tests/e2e/benchmark.spec.ts` asserts exactly this. The figures in the table
above are the earlier ones.

## Run 2 · Control shop, rules implemented correctly

A second storefront is served from its own origin, with different markup and
different wording for every control and summary row: "Add to bag", "Goods",
"Saving", "Carriage". It implements the same rules correctly. The same agent,
the same action library and the same requirements are used. See
`tests/external-run.test.ts`, which drives it through the local agent in real
Chrome.

| Measure | Result |
| --- | --- |
| Tests run | 3 |
| Passed | 3 |
| Confirmed defects | 0 |
| False positives | 0 |

Changing only what the target outputs changes the result: the discount cap
case passes here and fails on VoltCart.

## What this does and does not establish

It establishes that the agent finds these ten behaviours on this shop without
being told about them, and that it does not report them on a shop that behaves
correctly. It does not establish general compatibility with any other store.
Two shops are two shops. Anything a run cannot complete is reported as
unchecked rather than counted either way.
