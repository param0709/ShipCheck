# 05 · Ten-sprint build plan

**Target** · Five implementation days and a sixth verification buffer. One verified local commit per sprint. The owner runs one prompt at a time. Every prompt assumes the extracted `ShipCheck` folder with the private `plan` directory available to local Codex.

| Day | Prompt | Prerequisite | Demonstrate before handoff |
|---|---|---|---|
| 1 | [01 · Foundation](prompts/01-Foundation.md) | Read-only Mac check | One runnable shell, real feasibility evidence, initial deployment status |
| 1 | [02 · Public site](prompts/02-Public-Site.md) | S01 routing and tokens | Approved hero, responsive site, interactive labelled sample and setup |
| 2 | [03 · VoltCart](prompts/03-VoltCart.md) | S01 contracts and S02 routes | Independent shop, synthetic fixtures and clean reset |
| 2 | [04 · Intake](prompts/04-Intake.md) | S03 sample PDF | Upload and parse varied PDFs, review provenance, visible assumptions |
| 3 | [05 · Planning](prompts/05-Planning.md) | S04 requirements | Semantic ranking, approval and budget checks with no LLM |
| 3 | [06 · Browser](prompts/06-Browser.md) | S03, S05 | Same action contract drives two different stores and records evidence |
| 4 | [07 · Execution](prompts/07-Execution.md) | S05–06 | End-to-end autonomous run, real progress, safe recovery and control |
| 4 | [08 · Results](prompts/08-Results.md) | S07 snapshots | Five tabs, correct statistics, evidence and scoped reruns |
| 5 | [09 · Assistant and PDF](prompts/09-Assistant-PDF.md) | S08 view models | Read-only grounded answers and an opened, readable local PDF |
| 5–6 | [10 · Release](prompts/10-Release.md) | All prior evidence | Clean install check, all active gates, previews and public release evidence |

**Critical path.** Protect the PDF → approved case → observable action → assertion → evidence → PDF chain. The static demo and local agent share the same acceptance logic. Make early versions explicit about pending components. Keep an integrated build working at each handoff.

## Working agreement

- The developer can choose internal file names, pure functions and package versions while respecting product contracts. Use narrowly scoped changes. Each feature must survive future sprints.
- Each day review the real evidence from that day's sprints. If a technical proof fails, pause dependent promises, fix or isolate the blocker, and continue independent work. Do not compress testing to meet a calendar target.
- A failed local gate means the sprint is still open. A missing external credential may leave an account step pending with evidence recorded while independent local work continues. No sprint is reported as fully verified until that check is complete.
- Keep `PROJECT_STATUS.md` in the project root after Sprint 01. It is the one running handoff record. Include scope, changes, version pins, exact commands and outcomes, limitations, URLs suitable for publication, unverified paths and next dependency. Do not insert personal paths, private captures, tokens, PRDs or reports. Git history supplies the actual last commit ID.
- The brief and visual references are local inputs. `.gitignore` and `.vercelignore` exclude them by default. Do not force-add them. If testing a fresh clone, the developer needs no plan to run the app. Bring the local plan alongside only to run development prompts.
- See [all prompts](06-All-Prompts.md) for a consolidated reference. Use the individual links above for execution.
