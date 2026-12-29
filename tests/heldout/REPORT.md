# ShipCheck Task 7D: held-out cross-domain benchmark

Engine under test: commit `30fc097`, unchanged. Expected results frozen at commit `b06b5a5`, before the engine ran on any of these sites.

## Result

**The engine does not yet generalise reliably to unfamiliar sites.** On 67 rules that can be tested, it gave the right verdict on 25/67 (37.3%). It found 12/29 (41.4%) of the seeded defects, passed 6/29 (20.7%) of them as fine, and reported 10/38 (26.3%) of the healthy features as broken.

**Most of the right verdicts were not based on evidence.** I turned each of the 25 correctly judged features the other way round and ran the engine again. Its verdict changed for only 6 of 25. On that stricter reading it found 2 of 29 defects and confirmed 4 of 38 healthy features.

The older VoltCart benchmark still reads 10 of 10 with no false positives. That figure describes the shop the engine was built around and should not be used as a claim about other sites.

## What is measured and what is simulated

| | |
|---|---|
| **Measured** | The production `RunService`, real PDF text reading, the real planner, real Chrome through Playwright, and the real local MiniLM model, all on loopback sites in this container |
| **Simulated** | Every Gemini and Groq reply. A stub answered with scripts frozen beforehand, or with a 503 or a network error. No provider was contacted, so these runs say nothing about how a real model would perform |
| **Not covered** | Google Cloud, Firestore, Cloud Run, real websites, macOS |

## The benchmark

Seven hand-written sites and 81 rules: 38 healthy, 29 seeded defects, 7 ambiguous and 7 unsupported. A separate set of plain Playwright checks, using no ShipCheck code, proved all 67 testable rules are true or false as declared. The scorer imports nothing from the product.

**Limit on independence:** the same author worked on the engine and wrote this benchmark. The freeze and the separate checks reduce that bias but do not remove it. A benchmark written by someone else would be stronger evidence.

## Scores, normal local operation (measured)

| Measure | Overall | Commerce | Careers | Education | Help centre | Directory | SaaS | Forms |
|---|---|---|---|---|---|---|---|---|
| Interpretation, testable rules | 64/67 (95.5%) | 10/10 (100%) | 9/9 (100%) | 9/9 (100%) | 8/9 (88.9%) | 9/9 (100%) | 10/11 (90.9%) | 9/10 (90%) |
| Interpretation, all rules | 76/81 (93.8%) | 12/12 (100%) | 11/11 (100%) | 10/11 (90.9%) | 9/11 (81.8%) | 11/11 (100%) | 12/13 (92.3%) | 11/12 (91.7%) |
| Execution coverage, testable rules | 62/67 (92.5%) | 7/10 (70%) | 9/9 (100%) | 9/9 (100%) | 9/9 (100%) | 7/9 (77.8%) | 11/11 (100%) | 10/10 (100%) |
| Execution coverage, all rules | 63/81 (77.8%) | 7/12 (58.3%) | 9/11 (81.8%) | 10/11 (90.9%) | 9/11 (81.8%) | 7/11 (63.6%) | 11/13 (84.6%) | 10/12 (83.3%) |
| Conclusive coverage, testable rules | 41/67 (61.2%) | 4/10 (40%) | 5/9 (55.6%) | 7/9 (77.8%) | 8/9 (88.9%) | 2/9 (22.2%) | 7/11 (63.6%) | 8/10 (80%) |
| Conclusive coverage, all rules | 42/81 (51.9%) | 4/12 (33.3%) | 5/11 (45.5%) | 8/11 (72.7%) | 8/11 (72.7%) | 2/11 (18.2%) | 7/13 (53.8%) | 8/12 (66.7%) |
| Correct verdict, testable rules | 25/67 (37.3%) | 2/10 (20%) | 4/9 (44.4%) | 5/9 (55.6%) | 3/9 (33.3%) | 1/9 (11.1%) | 5/11 (45.5%) | 5/10 (50%) |
| Correct when a verdict was given | 25/42 (59.5%) | 2/4 (50%) | 4/5 (80%) | 5/8 (62.5%) | 3/8 (37.5%) | 1/2 (50%) | 5/7 (71.4%) | 5/8 (62.5%) |
| Defects detected | 12/29 (41.4%) | 1/5 (20%) | 3/4 (75%) | 3/4 (75%) | 1/4 (25%) | 1/4 (25%) | 1/4 (25%) | 2/4 (50%) |
| Healthy features confirmed | 13/38 (34.2%) | 1/5 (20%) | 1/5 (20%) | 2/5 (40%) | 2/5 (40%) | 0/5 (0%) | 4/7 (57.1%) | 3/6 (50%) |
| False positives (healthy reported broken) | 10/38 (26.3%) | 1/5 (20%) | 1/5 (20%) | 1/5 (20%) | 2/5 (40%) | 1/5 (20%) | 1/7 (14.3%) | 3/6 (50%) |
| False passes (defect reported fine) | 6/29 (20.7%) | 1/5 (20%) | 0/4 (0%) | 1/4 (25%) | 3/4 (75%) | 0/4 (0%) | 1/4 (25%) | 0/4 (0%) |
| Passes on rules that cannot be judged | 1/14 (7.1%) | 0/2 (0%) | 0/2 (0%) | 1/2 (50%) | 0/2 (0%) | 0/2 (0%) | 0/2 (0%) | 0/2 (0%) |
| Unchecked, testable rules | 26/67 (38.8%) | 6/10 (60%) | 4/9 (44.4%) | 2/9 (22.2%) | 1/9 (11.1%) | 7/9 (77.8%) | 4/11 (36.4%) | 2/10 (20%) |
| Unchecked, all rules | 39/81 (48.1%) | 8/12 (66.7%) | 6/11 (54.5%) | 3/11 (27.3%) | 3/11 (27.3%) | 9/11 (81.8%) | 6/13 (46.2%) | 4/12 (33.3%) |

"Interpretation" means the engine chose an acceptable kind of check. It does not mean it understood the whole sentence, which is why it is high while correct verdicts are low. All 81 rules were read from the PDFs.

"Execution coverage" counts any case where the engine tried to act on the page. 22 of the 90 cases tried and could not complete the action.

A second full local run gave the same verdict on all 81 rules.

### Misleading content

25 of the 29 defects were built to fool a careless check.

| Kind | Cases | Reported as a defect | Passed as fine | Unchecked |
|---|---|---|---|---|
| Misleading value | 3 | 0 | 1 | 2 |
| Incorrect business value | 4 | 1 | 1 | 2 |
| Placeholder | 4 | 2 | 1 | 1 |
| Unrelated number | 3 | 1 | 2 | 0 |
| Partially satisfied | 5 | 3 | 0 | 2 |
| Empty field | 4 | 3 | 0 | 1 |
| Incorrect destination | 2 | 1 | 1 | 0 |

### Time and recovery

| Domain | Cases | Median case | Longest case | Whole run | Cases retried | Recovered |
|---|---|---|---|---|---|---|
| Commerce | 18 | 0.17 s | 1.0 s | 6.4 s | 3 | 0 |
| Careers | 11 | 0.78 s | 1.1 s | 7.6 s | 4 | 0 |
| Education | 11 | 0.60 s | 1.0 s | 6.4 s | 2 | 0 |
| Help centre | 11 | 0.25 s | 1.1 s | 5.1 s | 1 | 0 |
| Directory | 10 | 0.74 s | 1.1 s | 6.9 s | 5 | 0 |
| SaaS | 13 | 0.46 s | 0.9 s | 6.6 s | 3 | 0 |
| Forms | 16 | 0.60 s | 60.9 s | 249.3 s | 4 | 0 |
| **Overall** | 90 | 0.59 s | 60.9 s | 288.4 s | 22 | **0** |

Recovery succeeded in 0/22 (0%) cases. Four forms cases each spent about 61 seconds waiting on a disabled button, which is 85% of all the time used.

## Provider conditions

| Condition | Local model uses | External calls | Tokens | Refused by budget | Time | Correct, testable |
|---|---|---|---|---|---|---|
| Local only (measured) | 125 | 0 | 0 | 0 | 288 s | 25/67 (37.3%) |
| Provider available (simulated) | 125 | 11 | 5831 | 0 | 289 s | 25/67 (37.3%) |
| Provider failing (simulated) | 125 | 22 | 10182 | 0 | 289 s | 25/67 (37.3%) |
| Budget of one call per run (simulated) | 125 | 7 | 3705 | 4 | 287 s | 25/67 (37.3%) |

Token counts in the simulated rows are invented or estimated and are not a cost forecast.

- **All 81 verdicts were identical in every condition.** The engine fails safely: outages and an exhausted budget caused no crash and added no new wrong verdict.
- **The provider also never helped.** It was asked only about 11 rules, all ambiguous or unsupported. The 43 real failures happen after a kind of check has been chosen, where the engine never asks for help.
- With the provider available, interpretation over all rules falls to 65/81 (80.2%), because the scripted replies offered a check for rules that cannot be judged. Every one still ended unchecked.

## Evidence check (measured, added after the freeze)

Each correctly judged feature was reversed: defects repaired, healthy features broken. A sound verdict must change.

| Rule | Was | Verdict | After reversing | Changed |
|---|---|---|---|---|
| commerce-07 | defect | failed | failed | no |
| commerce-10 | healthy | passed | failed | **yes** |
| careers-03 | defect | failed | failed | no |
| careers-04 | defect | failed | failed | no |
| careers-06 | defect | failed | passed | **yes** |
| careers-07 | healthy | passed | failed | **yes** |
| education-01 | defect | failed | failed | no |
| education-04 | healthy | passed | passed | no |
| education-05 | defect | failed | failed | no |
| education-07 | healthy | passed | passed | no |
| education-08 | defect | failed | failed | no |
| help-02 | defect | failed | passed | **yes** |
| help-05 | healthy | passed | passed | no |
| help-09 | healthy | passed | passed | no |
| directory-05 | defect | failed | failed | no |
| saas-01 | healthy | passed | failed | **yes** |
| saas-03 | healthy | passed | passed | no |
| saas-04 | healthy | passed | passed | no |
| saas-10 | healthy | passed | passed | no |
| saas-11 | defect | failed | failed | no |
| forms-02 | defect | failed | failed | no |
| forms-05 | healthy | passed | passed | no |
| forms-06 | defect | failed | failed | no |
| forms-09 | healthy | passed | passed | no |
| forms-10 | healthy | passed | failed | **yes** |

This check was my addition after seeing the first results, so it is reported apart from the frozen scores.

## Salary regression set (measured, not in any figure above)

| Case | Expected | Actual |
|---|---|---|
| Salary shown | passed | passed |
| Salary missing | failed | failed |
| Salary label with nothing beside it | failed | failed |
| Wrong page reached | failed | failed |
| Plain navigation, no content required | passed | unchecked |

The known salary false passes stay fixed. The last case is unchecked because the full product path cannot interpret the bare sentence "Open the positions page." The existing browser test passes because it supplies extra wording.

## Root causes

"Right by luck" counts correct verdicts that did not change in the evidence check.

| Cause | False or unfounded passes | False positives | Unchecked | Right by luck | Total |
|---|---|---|---|---|---|
| **C1** The claim is thrown away: a topic word is checked instead of the stated fact | 6 | 0 | 2 | 6 | 14 |
| **C4** Only opening actions travel; search, filter, sort and state checks stay on the first page | 0 | 1 | 8 | 0 | 9 |
| **C2** Prose is used as a literal search string, and its absence is called a defect | 0 | 3 | 0 | 5 | 8 |
| **C3** Controls named by a wrapping label have no usable name | 0 | 0 | 5 | 1 | 6 |
| **C5** Opening an item depends on a fixed list of nouns and on button text | 0 | 2 | 0 | 3 | 5 |
| **C6** Forms: fixed test data, no leaving of the field, no prerequisites, waits on disabled buttons | 0 | 2 | 2 | 1 | 5 |
| **C7** Shop checks carry assumptions about wording, terms and control names | 0 | 0 | 4 | 0 | 4 |
| **C8** Search and sort: the action is not proved to have run, and the sort key is not read | 0 | 1 | 1 | 1 | 3 |
| **C9** The page is judged while it is still loading | 0 | 0 | 2 | 0 | 2 |
| **C10** The value named in a filter rule is not separated from the word for its group | 0 | 0 | 2 | 0 | 2 |
| **C12** The value check accepts text that belongs to the next field | 0 | 0 | 0 | 2 | 2 |
| **C11** Arrival is accepted on a passing mention of the subject | 1 | 0 | 0 | 0 | 1 |
| **B1** Benchmark item is open to argument (see errata) | 0 | 1 | 0 | 0 | 1 |
| **Total** | 7 | 10 | 26 | 19 | 62 |

The other 13 unchecked rules are ambiguous or unsupported, and leaving them unchecked is correct.

### Every wrong or unresolved verdict

| Rule | Requirement | Truth | Result | Cause | Also | What happened |
|---|---|---|---|---|---|---|
| commerce-01 | Searching for a product name lists only the products whose name contains the search text. | healthy | unchecked | C7 |  | The rule says product, so the shop search runs, and it needs a literal term. The general search would have taken one from the page. |
| commerce-02 | Sorting by price from low to high puts the cheapest product first. | defect | unchecked | C3 |  | The Sort by list is reported under the text of its own options, so it cannot be found again to press. |
| commerce-03 | Choosing the Knives category shows only knives. | healthy | unchecked | C10 | C3 | Looks for an option called Knives category. |
| commerce-04 | The code FINCH15 takes 15 percent off the cart, up to a maximum discount of $30. | defect | unchecked | C7 |  | Two Add buttons score the same, so the cart is never built and the discount cap is never read. |
| commerce-05 | Delivery costs $6 on carts below $60 and is free from $60 upwards. | defect | unchecked | C7 |  | Same tie; the second case is then blocked by the first. |
| commerce-06 | Adding the same product twice increases its quantity instead of creating a second line in the cart. | healthy | unchecked | C7 |  | The shop reader finds no product name on this page. |
| commerce-08 | Opening a product shows its weight. | healthy | false positive | C5 |  | Presses Add Copper Kettle to cart as the way to open the product. |
| commerce-09 | The returns page says that items can be returned within 30 days. | defect | false pass | C1 |  | Passes on reaching the returns page. The number of days is never compared. |
| careers-01 | On the vacancies page, searching for a job title lists only the vacancies whose title contains it. | healthy | unchecked | C4 |  | Searches the home page although the rule names the vacancies page. |
| careers-02 | On the vacancies page, choosing the Contract type shows only contract vacancies. | defect | unchecked | C4 | C10 | Filters the home page although the rule names the vacancies page. |
| careers-05 | Opening a vacancy shows the name of the person to contact. | healthy | false positive | C5 |  | Vacancy is not in the noun list, so the Vacancies menu link is pressed and the run stops one step early. |
| careers-08 | On a vacancy, the Apply now button stays disabled until the privacy notice is accepted. | healthy | unchecked | C4 |  | Looks for Apply now on the home page. |
| careers-09 | Ordering the vacancies by most recent puts the newest vacancy first. | healthy | unchecked | C4 |  | Looks for the order list on the home page. |
| education-02 | Choosing Evening shows only the evening courses. | healthy | unchecked | C3 |  | The radio buttons are named by wrapping labels, so Evening is never seen as a choice. |
| education-03 | Sorting by fee lists the cheapest course first. | healthy | unchecked | C8 |  | Fee is not read as the sort key; the rule becomes A to Z. |
| education-06 | The fees page shows a registration fee of $45. | defect | false pass | C1 |  | Passes because the word fees is on the page. $45 is never compared with $54. |
| education-09 | Searching for a word that no course uses shows a message saying that no courses were found. | healthy | false positive | C8 |  | The button says Go, so nothing submits the search. The unchanged list is then reported as a site defect. |
| education-10 | The course list should be easy to understand. | ambiguous | unfounded pass | C1 |  | A matter of opinion passes because the word course is on the page. |
| help-01 | Searching the help articles for a word shows only the articles that mention it. | healthy | false positive | B1 |  | The engine searched for a category label printed on each card. The site searches titles and summaries only. |
| help-03 | Opening the question "How do I reset my device?" shows the answer. | healthy | false positive | C2 |  | Looks for a field labelled answer, although the answer opened. |
| help-04 | The contact page shows the support phone number. | defect | false pass | C1 |  | Passes because the word contact is on the page. The phone line says To be confirmed. |
| help-06 | The status page says that all services are operational. | defect | false pass | C1 |  | Read as the state of a control called status, which is available. The sentence is never read. |
| help-07 | Choosing the Billing category shows only billing articles. | healthy | unchecked | C10 |  | Looks for a control called Billing category. |
| help-08 | The Warranty link opens the warranty page. | defect | false pass | C11 |  | The Shipping page says ask us about your warranty, and that counts as arriving at the warranty page. |
| directory-01 | Searching for a trade lists only the businesses in that trade. | healthy | unchecked | C3 | C9 | The Trade box is named by a wrapping label, so it has no name. |
| directory-02 | Choosing a town shows only the businesses in that town. | defect | unchecked | C3 | C9 | The Town list is reported under the text of its options. |
| directory-03 | Opening a business profile shows its telephone number. | healthy | unchecked | C9 | C5 | Gave up in under a second; the list arrives after six. |
| directory-04 | Opening a business profile shows its opening hours. | defect | unchecked | C9 | C5 | Gave up in under a second; the list arrives after six. |
| directory-06 | The directory lists 12 businesses. | defect | unchecked | C1 | C9 | A count cannot be expressed, so nothing is looked for. |
| directory-07 | Arranging the list by name puts the businesses in alphabetical order. | healthy | unchecked | C3 | C9 | The Arrange by list is reported under the text of its options. |
| directory-08 | The listing for Oak and Ember Joinery shows that it is verified. | healthy | false positive | C2 | C9 | Looks for the words that it is verified, on a page that still says Loading. |
| directory-09 | The list of businesses appears once the directory has loaded. | healthy | unchecked | C1 | C9 | A rule about when content appears cannot be expressed. |
| saas-02 | The pricing page shows the Team plan at $29 per month. | defect | false pass | C1 |  | Passes because the word pricing is on the page. $29 is never compared with $39. |
| saas-05 | In the live demo, the Create project button stays disabled until a project name is entered. | defect | unchecked | C4 |  | Looks for Create project on the home page. |
| saas-06 | In the live demo, choosing the Overdue status shows only overdue invoices. | healthy | unchecked | C4 | C10 | Filters the home page although the rule names the live demo. |
| saas-07 | In the live demo, searching for a customer shows only that customer's invoices. | healthy | unchecked | C4 |  | Searches the home page although the rule names the live demo. |
| saas-08 | In the live demo, opening an invoice shows the total due. | defect | unchecked | C4 | C5 | Never enters the live demo, so no invoice is opened. |
| saas-09 | In the live demo, opening an invoice shows its due date. | healthy | false positive | C4 | C5 | Never enters the live demo. It presses Pricing and reports a defect. The subject is also misread as n invoice. |
| forms-01 | The email field rejects an address without an at sign and shows an error message. | healthy | false positive | C6 |  | The message appears on leaving the field or on submitting; the engine does neither. |
| forms-03 | The phone number field rejects letters and shows an error message. | defect | unchecked | C6 |  | Types an email address as the phone number, then waits 30 seconds twice on a disabled button. |
| forms-04 | Leaving the full name empty shows a message saying that the name is required. | healthy | false positive | C6 |  | The rule is about an empty name; the engine types into the email field. |
| forms-07 | Choosing Business as the applicant type shows the company name field. | healthy | false positive | C2 |  | Looks for the words Business as the applicant type. The choice is never made. |
| forms-08 | The date of birth field rejects a date in the future and shows an error message. | defect | unchecked | C6 |  | Types an email address as a date, then waits 30 seconds twice on a disabled button. |

### Right verdicts that were not based on the feature

| Rule | Requirement | Cause | What happened |
|---|---|---|---|
| commerce-07 | Opening a product shows its care instructions. | C5 | Pressed Add to cart, so the product detail was never opened. |
| careers-03 | Opening a vacancy shows its closing date. | C5 | Stopped on the vacancy list; no vacancy was opened. |
| careers-04 | Opening a vacancy shows the salary as a yearly amount. | C5 | Stopped on the vacancy list; no vacancy was opened. |
| education-01 | Searching for a word lists every course whose title contains that word. | C8 | The search was typed but never submitted, and the unchanged list was called a defect. |
| education-04 | Opening a course shows its entry requirements. | C12 | With the value blank, the next fields in the same block were taken as the value. |
| education-05 | Opening a course shows how many weeks it runs for. | C2 | Looks for a label reading how many weeks it runs. |
| education-07 | The fees page says that students under 19 pay no tuition fee. | C1 | Passes on reaching the fees page; the sentence is not read. |
| education-08 | Every course in the list shows its start date. | C2 | Looks for the words its start date. |
| help-05 | The contact page shows the opening hours. | C12 | With the hours blank, the address on the next line was taken as the value because it holds a number. |
| help-09 | The refunds page says that refunds take up to 5 working days. | C1 | Passes on reaching the refunds page; the number of days is not read. |
| directory-05 | Every business in the list shows a rating out of 5. | C2 | Looks for the words a rating out of 5. |
| saas-03 | The pricing page shows the Starter plan at $12 per month. | C1 | Passes because the word pricing is on the page. |
| saas-04 | On the pricing page, switching to annual billing shows the price per year. | C1 | Passes because the word pricing is on the page; annual billing is never pressed. |
| saas-10 | The security page says that customer data is encrypted at rest. | C1 | Passes on reaching the security page; the sentence is not read. |
| saas-11 | The live demo shows the correct number of overdue invoices. | C2 | Looks for the words the correct number of overdue invoices. |
| forms-02 | The ZIP code field accepts only five digits and shows an error for anything else. | C6 | Typed into the email field, not the ZIP field. |
| forms-05 | The Submit application button stays disabled until the declaration is ticked. | C3 | The checkbox was not found, so only the starting state was read and that was enough to pass. |
| forms-06 | Submitting a completed application shows a reference number. | C2 | Looks for the words a reference number; the form is never submitted. |
| forms-09 | The fees page shows a fee of $85 for a new permit. | C1 | Passes because the word fees is on the page. |

## Recommended corrections, in order (none implemented)

**1. Critical: check the stated claim, or say unchecked.** Covers C1, C2, C11 and C12. Turn each rule into a place, an action, a subject and an expected value, count, message or state. Allow a pass or a fail only after that exact claim has been compared. Read each value from its own field, never from a neighbour. This one change addresses every false and unfounded pass.

**2. Critical: no defect without proof the right thing was tried.** Covers C5, C6 and C8. Before reporting a failure, the engine must show it reached the named page, used the named control, and that the action ran. Otherwise the result is unchecked. With the first change, this addresses the false positives other than the one disputed item.

**3. High: one shared travel step before every check.** Covers C4. Search, filter, sort and state checks should reach the named page the way opening checks already do.

**4. High: take control names from the browser.** Covers C3. Use the browser's own accessible name instead of the hand-written reader, so ordinary wrapped labels work.

**5. Medium: general opening, choosing and form handling.** Covers C5, C6, C7 and C10. Drop the fixed noun list and shop wording. Match choices by option, give each field suitable test data, leave the field, meet the conditions for submitting, and never wait on a disabled button.

**6. Medium: wait for late content.** Covers C9. A page showing only a loading message should not be judged as finished.

Corrections 1 and 2 should come first. They will raise the number of unchecked rules for a while, and that is safer than wrong verdicts. This benchmark is now known to the engine's author, so a fresh held-out set will be needed to prove any fix.

## Errata

**help-01 is open to argument.** The engine searched for Billing, a category label printed on each card, and the site searches only titles and summaries. A reader could fairly call that a site defect. The frozen score counts it as a false positive. Without it, false positives would be 9 of 37.

## Corrections to the 7C.3B report

- **The salary fix was incomplete.** An empty field still passes when the next line contains any number, or when other fields share its block. The evidence check found both (C12).
- **The two-server budget test did not use durable storage.** It shared one in-memory object between two service instances. I described it as a durable store, which was wrong.
- **The shared allowance does not cover every route.** Full test runs use only their own per-run budget, and the public demo endpoint can be switched on without a shared store.

## Regression gate

| Check | Result |
|---|---|
| Production code changed since `30fc097` | None |
| Type check, lint, build | Clean |
| Unit tests | 693 passed |
| Browser tests | 131 passed |
| VoltCart benchmark | 10 of 10 found, 0 false positives, 2 unchecked |
| Existing tests and expected results changed | None |

## Running it again

```
npm run build
node tests/heldout/oracle.mjs
node --experimental-strip-types tests/heldout/run.mjs <results>/local local
node tests/heldout/score.mjs tests/heldout/expected.json <results> local
```

Nothing was pushed, merged, deployed or provisioned, and no outside website or provider was contacted.
