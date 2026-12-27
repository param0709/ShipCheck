# 04 · Conflict audit and early risks

**Planning judgement.** Five to six days is a stretch target. The biggest uncertainty is a repeatable autonomous workflow on an unfamiliar site with lightweight inference and a small disk budget. The design is approved. No application or test currently exists in this kit. The decisions below keep the scope visible rather than claiming the risks are solved.

## Resolution register

| Earlier decision and final constraint | Working interpretation and check |
|---|---|
| Q5, Q34, Q101, Q176 · four industries versus e-commerce only | Build exactly one e-commerce action library. Keep four downloadable sample PDFs and one blank. Use one VoltCart sample and keep the earlier quick commerce, travel and food examples clearly marked as reference-only, outside executable scope. Keep four interactive industry cards. Only e-commerce can start a run. Quick commerce, travel and food delivery show example requirements labelled reference-only. No active engine for those domains. |
| Q4, Q10, Q175 · external compatibility | Desktop agent handles supported behaviours on permitted storefronts including localhost. Use a second independently structured site as proof. Public demo never submits arbitrary external URLs. Authentication and live purchases remain excluded. |
| Q9, Q18, Q52, Q163 · onboarding | Visitors can try the demo immediately. External users follow GitHub setup and run the local dashboard. No extension, npm publication, desktop installer or persistent connection back to Vercel. |
| Q21, Q29, Q143, Q164–165 · no database vs comparisons | Keep current and preceding run in memory. Label partial comparisons. Refresh clears state. Deleting owned temporary artefacts also runs on next startup. Exported files belong to the user. |
| Q25 vs Q37, Q178 · unsupported vs ambiguous | A mandatory out-of-scope capability such as a load test blocks the whole plan until changed. An unclear “large order” threshold permits exploration but cannot support a confirmed defect. An unavailable control encountered at runtime is unchecked. |
| Q39, Q63, Q67–69 · priority | All requirements count equally. High/Medium/Low describes defect impact only. No release recommendations, fixes or automated business loss claims. |
| Q22, Q23, Q56, Q70, Q182 · testing budget | One standard mode. Up to 20 initial tests and five additional tests within the existing approval. Charge each viewport separately. A second observation or clean confirmation is time-bounded inside the original case. If desired combinations exceed the budget, show gaps before approval. |
| Q60, Q61, Q65, Q168 · timing | Up to 60 seconds per case including confirmation. The 15-minute active run deadline wins. Pause takes effect at a safe boundary. Do not promise that 25 slow tests will finish. |
| Q55, Q135–136 · requirement coverage | Track exclusions against the original baseline. Full and approved scores may differ. The approved score remains unavailable if nothing was approved. Partial scope cannot increase the original score via denominator deletion. |
| Q102 entered twice, Q106, Q159 entered twice | Treat second Q102 as Q103 D (no extra CTA), navigation points to Installation, and last Q159 C puts the AI mode inside the assistant. |
| Q13, Q62, Q146 · missing evidence | Save only safe compressed failure screenshots for PDF. A blocked or masked capture gets labelled. Never substitute a scripted picture or block independent testing. |
| Q54, Q171 · defects and public Git | Public code can be examined. The app cannot rely on secrecy. Keep the evaluation manifest out of both runtime graphs and never reveal the known list through UI or chat. Confirm by changing the shop behaviour and observing outcomes. |
| Q176, Q179–180 · offline processing | Public weights can be downloaded before use. All project content stays local except synthetic approved actions to the intended target. No remote AI, accounts or usage collection. Qwen remains optional. Test with it turned off. |
| Q187 · preserve all functionality | Protect prior behaviours with tests and change only files justified by the sprint. Fix verified regressions without removing tests or altering prior acceptance rules. A functional trade-off needs a decision under Q181. |

## Fail early

| Risk | First proof and contingency |
|---|---|
| Intel Mac with under 5 GB free | S01 measures free space before dependencies, estimates incremental use, uses existing Chrome, and reports actual footprint. If space is inadequate, stop large downloads and continue design/type work. Ask only for the measured missing headroom. No deleting user files. |
| Browser-only demo | S01 must drive a controlled same-origin interaction and try a real redacted capture. If ordinary rasterisation fails, investigate early. Evidence fallback must be explicit, full screenshot acceptance remains open. |
| Product interpretation | S01 runs a short PDF and a model similarity check. S04–05 use alternative PDF layouts, negations and price thresholds. If ambiguous, show sources and abstain. Do not replace semantic inference with pure keywords and claim success. |
| Optional generation | S05 tests the provider contract including unavailability, malformed suggestions and timeout. S09 benchmarks a real local instance only if resources and an enabled model exist. Record any untested optional path. |
| Generic external actions | S06 runs against an independent shop on a second authorised origin with different names and structure. If target recognition fails, show evidence and safe recovery. Do not count a VoltCart-only pass as proof. |
| Deployment | S01 tests an early public-safe shell, direct routes, bundled assets and a preview. S10 verifies the final production domain separately. Account gates must be marked pending until actually verified. |
| PDF and chat overhead | S09 tests long notes, masked evidence and ₹. Keep reports on demand. Ground answers in session records and gracefully indicate missing facts. |
| Schedule pressure | Finish a vertical slice early, keep tests running after each change, then spend day six on defects. If a requirement is threatened, record the failure, impact, evidence, alternatives and request a decision. No unapproved scope cuts. |

## Non-negotiable demonstration

Prove both a working hosted sample and independent local flow, including a correct and incorrect numerical outcome. Provide a live observation log, traceable report, previous-run comparison, actual PDF, installation instructions and release URL. Do not invent success counts, repeatability, response times, or user adoption. Record blockers as blockers.
