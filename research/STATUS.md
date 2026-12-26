# Research Status Index

> Auto-generated offline from [`research/interventions/`](interventions/README.md) via `node research/trials/registry.mjs --status --write`.

## How to read this index

- **Intervention** — one candidate change to an agent’s working conditions (one folder in `research/interventions/<idea>/`).
- **Trial** — one concrete experiment testing that intervention (`trials/<trial-id>/`) with a fixed plan hash, tasks, models, and decision rule. One intervention can accumulate many trials across stages and replications.
- **Stages** — `offline` (deterministic replay/simulation) → `decision` (isolated choice probe) → `build` (full coding sessions on dev benchmarks) → `holdout` (independent sealed evaluation before default runtime promotion).
- **Verdicts (per model)** — `advance` (cleared the pre-registered bar for the next stage), `hold` (mixed, inconclusive, or a follow-up replication did not repeat a pilot gain), `retire` (no gain over control or harmful; kept so dead ends are not repeated). A scored follow-up supersedes the earlier result it explicitly `follows` in the same intervention. Pending trials leave the last scored verdict in place.

## At a glance

| Category | Count | Notes |
| --- | ---: | --- |
| **Total interventions** | **105** | Distinct mechanisms in `research/interventions/` |
| Advancing / showing promise | 37 | At least one non-superseded `advance` or `keep` verdict |
| Held / mixed / needs follow-up | 48 | Current hold or inconclusive verdict without a current advance |
| Retired (negative results) | 10 | All current verdicts are `retire` |
| Planned / incomplete only | 1 | Active queue without scored trials yet |
| Proposed / baseline notes only | 9 | 2 with no trials yet, 7 retrospective notes |
| **Total logged trials** | **223** | 27 offline · 104 decision · 74 build · 0 holdout · 18 notes |
| **Recorded trial spend** | **$37.40** | Recorded charges including historical scorecards, net of retained calls. Excludes 9 reported unknown charges and histories without cost data. |

## Advancing / Showing Promise (37)

Interventions with at least one current `advance` (or `keep`) verdict. Sorted by highest stage reached (`build` before `decision` before `offline`), then most recent date.

| Intervention | Stage | Trials (Adv / Hold / Ret) | Model Standings | Latest | Takeaway |
| --- | --- | :---: | --- | :---: | --- |
| [charnov-context-reset](interventions/charnov-context-reset/README.md) | build | 1 (1/0/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: advance; Mistral 5 Nano: hold | 2026-12-26 | Across 40 paired Turn-3 repairs per arm (4 models x 10 tasks), charnov-fact-reset solved 39/40 tasks versus 35/40 for continue-polluted and 38/40 for… |
| [factorial-grids](interventions/factorial-grids/README.md) | build | 8 (3/1/3) | Ember 1.1: advance + hold/retire | 2026-12-26 | Six of six builds were accepted after a second session that turns the acceptance tables into tests against two of six after a plain review, so by the… |
| [risk-ranked-review](interventions/risk-ranked-review/README.md) | build | 3 (1/0/1) | Ember 1.1: advance + retire | 2026-12-26 | A second session that reviews only the section a forecast ranks first repaired nine of fourteen rejected builds, against five for a second session th… |
| [settled-readings](interventions/settled-readings/README.md) | build | 3 (1/1/0) | DeepSeek V4.1: advance + hold | 2026-12-26 | On a second task, where one sentence decides whether this model's builds are accepted, six of six builds from the specification with voted readings w… |
| [uv-environment](interventions/uv-environment/README.md) | build | 9 (4/5/0) | Ember 1.1: advance + hold; HY4.1 Flash: hold | 2026-12-26 | Ember allowed the approved refreshes, replayed an archived lock and stopped a stale check without losing a pass. |
| [executable-witness](interventions/executable-witness/README.md) | build | 5 (4/1/0) | Ember 1.1: advance + hold; hy4-flash: advance; HY4.1 Flash: advance + hold | 2026-12-25 | main-witness reached 4/6 (66.7%, avg 11.4m, $0.0608/run) vs stock 3/6 (50.0%, 6.5m, $0.0513/run) and same-model protocol 3/6 (50.0%, 10.6m, $0.0796/r… |
| [harness-multi-pass-review](interventions/harness-multi-pass-review/README.md) | build | 2 (1/0/1) | HY4.1 Flash: advance + retire | 2026-12-25 | harness-base (without --protocol!) scored 5/6 (83.3%, +3/-0 over Pi main 2/6), proving --protocol was not the main single-model driver. |
| [readback-reminders](interventions/readback-reminders/README.md) | build | 3 (1/0/1) | Ember 1.1: advance; HY4.1 Flash: retire | 2026-12-25 | On Ember the repeating readback reminder met the cost rule set beforehand. |
| [conservation-checks](interventions/conservation-checks/README.md) | decision | 5 (2/3/0) | Ember 1.1: advance + hold; HY4.1 Flash: hold | 2026-12-26 | A bounded interpreter applies the proposed moves without seeing the grading table. |
| [daubert-witness-gate](interventions/daubert-witness-gate/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: hold; Ember 1.1: advance; HY4.1 Flash: hold; Mistral 5 Nano: retire | 2026-12-26 | Across 12 candidate builds (6 defective, 6 valid) and four models, the Daubert gate forwarded 51/51 true counterexamples and removed 15/49 false alar… |
| [decision-sensitivity](interventions/decision-sensitivity/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: advance; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: advance | 2026-12-26 | A family passes only with all four correct decisions, including both irrelevant changes. |
| [differential-rule-out](interventions/differential-rule-out/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: advance; Mistral 5 Nano: hold | 2026-12-26 | Differential rule-out passed 31/40 repairs, compared with 27/40 for root-cause CoT and 32/40 for direct fixes. |
| [evidence-removal](interventions/evidence-removal/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: advance; Ember 1.1: advance; HY4.1 Flash: advance; Mistral 5 Nano: advance | 2026-12-26 | 32 of 32 eligible cases passed both removal checks. |
| [failure-groups](interventions/failure-groups/README.md) | decision | 2 (1/1/0) | Ember 1.1: advance + hold; HY4.1 Flash: hold | 2026-12-26 | Ember met both accuracy and efficiency thresholds. |
| [independent-inventory](interventions/independent-inventory/README.md) | decision | 3 (3/0/0) | DeepSeek V4.1: advance + hold; Ember 1.1: hold; HY4.1 Flash: advance + hold; Mistral 5 Nano: advance | 2026-12-26 | The primary decision compares a blind inventory with direct review. |
| [inventory-deferral](interventions/inventory-deferral/README.md) | decision | 3 (2/1/0) | DeepSeek V4.1: advance + hold; Ember 1.1: advance + hold; HY4.1 Flash: hold; Mistral 5 Nano: advance + hold | 2026-12-26 | Raw calls cover the changed third batches. |
| [latent-state-provenance](interventions/latent-state-provenance/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: advance; Mistral 5 Nano: retire | 2026-12-26 | Compact zero-LLM ES6 Proxy prior-write provenance tests whether up to six prior writes overcome delayed observability (nu >= 10) on ~210-line undocum… |
| [named-entry](interventions/named-entry/README.md) | decision | 3 (1/1/0) | Ember 1.1: advance; HY4.1 Flash: hold | 2026-12-26 | Retrospective selection of the complete model block. |
| [observer-residuals](interventions/observer-residuals/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: retire; Ember 1.1: advance; HY4.1 Flash: hold; Mistral 5 Nano: retire | 2026-12-26 | Emitting only the First Non-Zero Innovation Residual (observer.mjs) from public contract invariants tests fault isolation against terminal step-24 er… |
| [parnas-tables](interventions/parnas-tables/README.md) | decision | 2 (1/1/0) | DeepSeek V4.1: advance; Ember 1.1: retire; HY4.1 Flash: retire; Mistral 5 Nano: retire | 2026-12-26 | Direct synthesis passed 17/40 (42.5%) on fresh happy-path-first tasks across four routes. |
| [refinement-model-fuzzing](interventions/refinement-model-fuzzing/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: advance; Ember 1.1: hold; HY4.1 Flash: advance; Mistral 5 Nano: hold | 2026-12-26 | Fuzzing triggered repairs on 12/12 first-turn failures and 0/19 passes under the recorded grader, which missed order matching and subtree headroom. |
| [retrieval-exemplars](interventions/retrieval-exemplars/README.md) | decision | 1 (1/0/0) | Ember 1.1: advance; HY4.1 Flash: advance | 2026-12-26 | Exact entry retrieval on explicit references. |
| [reusable-expectations](interventions/reusable-expectations/README.md) | decision | 3 (3/0/0) | DeepSeek V4.1: advance; Ember 1.1: advance; HY4.1 Flash: advance + hold; Mistral 5 Nano: hold | 2026-12-26 | Reusable judgments qualified on 2 of 4 routes. |
| [schedule-boundaries](interventions/schedule-boundaries/README.md) | decision | 6 (2/4/0) | deterministic: advance; Ember 1.1: hold; HY4.1 Flash: hold; local: hold | 2026-12-26 | The 2k guard with fallback matched every verdict. |
| [source-twins](interventions/source-twins/README.md) | decision | 10 (8/2/0) | DeepSeek V4.1: advance + hold; Ember 1.1: advance + hold; HY4.1 Flash: advance + hold; Mistral 5 Nano: advance + hold | 2026-12-26 | Exact source and action passed on 6 plain, 12 reminder labels and 12 file markers. |
| [test-recognition](interventions/test-recognition/README.md) | decision | 5 (2/3/0) | DeepSeek V4.1: advance + hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Filtering qualified on 1 of 4 routes. |
| [traffic-standardization](interventions/traffic-standardization/README.md) | decision | 1 (1/0/0) | DeepSeek V4.1: advance; Ember 1.1: advance; HY4.1 Flash: advance; Mistral 5 Nano: advance | 2026-12-26 | Projected class contributions cost 23–32% less per exact review than rates alone. |
| [agents-guidance](interventions/agents-guidance/README.md) | decision | 15 (2/11/0) | Ember 1.1: advance + hold; HY4.1 Flash: advance + hold; Luna: hold | 2026-12-25 | Ember passed every color and font decision with or without the revised reminder. |
| [stopping-criteria](interventions/stopping-criteria/README.md) | decision | 1 (1/0/0) | Ember 1.1: advance; HY4.1 Flash: advance | 2026-12-25 | Ember passed every proposal under both messages. |
| [crossover-orders](interventions/crossover-orders/README.md) | offline | 5 (2/3/0) | deterministic: advance + hold | 2026-12-26 | For disjoint pairs, full pair coverage detected 5.600 of six faults in expectation against 4.404 random and 3.867 spread. |
| [cyclic-compaction](interventions/cyclic-compaction/README.md) | offline | 3 (1/2/0) | deterministic: advance + hold | 2026-12-26 | At equal call counts the mixed schedule consistently detected seven of ten injected faults versus three with fresh prefixes. |
| [diagnostic-planning](interventions/diagnostic-planning/README.md) | offline | 4 (1/2/0) | deterministic: advance + hold | 2026-12-26 | Adding probes covering each modeled cause prevented 23 false approvals across 45 incomplete repairs without blocking any of 18 complete repairs. |
| [double-inspection](interventions/double-inspection/README.md) | offline | 1 (1/0/0) | deterministic: advance | 2026-12-26 | Verdict agreement approved 1.01% of incomplete sets with independent inventories, 2.02% with a shared fault event, 4.43% with a shared omission and 6… |
| [obligation-check](interventions/obligation-check/README.md) | offline | 1 (1/0/0) | deterministic: advance | 2026-12-26 | Permissions admitted 62 incomplete selections, a minimum count admitted 35 and named requirements admitted none. |
| [review-priority](interventions/review-priority/README.md) | offline | 1 (1/0/0) | Ember 1.1: advance; HY4.1 Flash: advance | 2026-12-26 | In replay, prioritizing changes cut time to correction by 31–48% but increased mean waiting time for correct proposals by 36–50%. |
| [row-authority](interventions/row-authority/README.md) | offline | 1 (1/0/0) | deterministic: advance | 2026-12-26 | Checking the selected resource generations and current holds prevented all 36 injected authority violations with no rejection of the 60 legal batches. |
| [source-collisions](interventions/source-collisions/README.md) | offline | 1 (1/0/0) | deterministic: advance | 2026-12-26 | A fixed label recovered all pack and documentation tuples but left three distinct pairs indistinguishable. |

## Planned / In Progress (1)

| Intervention | Stage | Trials (Adv / Hold / Ret) | Model Standings | Latest | Takeaway |
| --- | --- | :---: | --- | :---: | --- |
| [same-moment-tables](interventions/same-moment-tables/README.md) | build | 2 (0/0/0) | in progress | — | On `dev-ts-2` builds, a second session that works from tables for same-moment pairs repairs at least four of five rejected builds and breaks none of… |

## Held / Mixed / Needs Follow-Up (48)

Interventions whose scored trials are held, inconclusive, or where a follow-up replication did not repeat an earlier pilot win.

| Intervention | Stage | Trials (Adv / Hold / Ret) | Model Standings | Latest | Takeaway |
| --- | --- | :---: | --- | :---: | --- |
| [batch-edits](interventions/batch-edits/README.md) | build | 4 (0/4/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember 1.1: Correct exports 8 to 9. |
| [defect-scenario-sessions](interventions/defect-scenario-sessions/README.md) | build | 2 (0/1/0) | Ember 1.1: hold | 2026-12-26 | Over twelve fresh builds of three tasks, a session from acceptance tables, a session on failed writes and one review left nine accepted builds; two r… |
| [double-entry-contracts](interventions/double-entry-contracts/README.md) | build | 1 (0/1/0) | DeepSeek V4.1: retire; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: retire | 2026-12-26 | Of 32 builds per arm, 15 passed the oracle with trial-balance checks, 21 with smoke tests and 21 with extended tests. |
| [fault-sweep](interventions/fault-sweep/README.md) | build | 4 (0/1/2) | Ember 1.1: hold/retire; HY4.1 Flash: retire | 2026-12-26 | On three new rejected builds that fail the hidden check for a write that failed once, a second session told to make writes fail and compare a retry w… |
| [reference-edits](interventions/reference-edits/README.md) | build | 5 (0/5/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember 1.1: Correct exports 8 to 8. |
| [ruff-write-mode](interventions/ruff-write-mode/README.md) | build | 3 (0/2/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember used fewer calls but lost an authorized repair by omitting the remaining diagnostics. |
| [stack-repairs](interventions/stack-repairs/README.md) | build | 10 (1/8/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember passed the same projects in every condition. |
| [teach-back-questions](interventions/teach-back-questions/README.md) | build | 1 (0/1/0) | Ember 1.1: hold | 2026-12-26 | Questions in place of acceptance tables gave ten accepted builds of fifteen against nine from the original specification, with no gain on the validat… |
| [typecheck-repairs](interventions/typecheck-repairs/README.md) | build | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | The engine refused no submissions in 480 sessions. |
| [heterotic-fresh-context-repair](interventions/heterotic-fresh-context-repair/README.md) | build | 1 (0/1/0) | cross-family-hy41-ember: hold | 2026-12-25 | Rescued 1/6 brutal post-witness failures completely (js-f03 in 6.3m / $0.0156), eliminated half the remaining failing requirements on 2 more (js-f01,… |
| [two-stage-review-witness](interventions/two-stage-review-witness/README.md) | build | 2 (0/1/1) | Ember 1.1: hold; HY4.1 Flash: retire | 2026-12-25 | harness-review-witness tied main-witness at 4/6 (+1/-1: passed dev-js-1 where all other Ember arms failed, but missed dev-ts-1) at +63% cost ($0.0991… |
| [assay-spiking](interventions/assay-spiking/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: retire; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Spike feedback left all 22 oracle grades unchanged. |
| [back-translation](interventions/back-translation/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: hold | 2026-12-26 | Blinded back-translation did not clear the advancement thresholds over matched two-call double-direct review on the 4 tested routes (222 pinned calls… |
| [build-closure](interventions/build-closure/README.md) | decision | 2 (0/2/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Both models passed every case. |
| [causal-write-observers](interventions/causal-write-observers/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Zero-LLM ES6 Proxy backward causal-write observers test whether augmenting step-t* public innovation residuals with upstream entity write histories o… |
| [codd-normalization-state](interventions/codd-normalization-state/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: retire; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: retire | 2026-12-26 | E.F. Codd 3NF/BCNF single-source-of-truth state normalization tests whether eliminating redundant cached counters and deriving summaries via pure rea… |
| [collision-pair-witness](interventions/collision-pair-witness/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: retire; Ember 1.1: retire; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Across 12 stateful candidate builds (9 1-way-green collision-buggy C0 builds + 3 oracle-valid C0 controls; 144 paired assignments / 225 live API call… |
| [cone-of-influence](interventions/cone-of-influence/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: hold | 2026-12-26 | Deterministic 1-hop Cone-of-Influence slicing (slicer.mjs) compares cross-function patch review accuracy and cost per correct verdict against full-mo… |
| [contrastive-cases](interventions/contrastive-cases/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | All 48 answers passed for $0.013022229. |
| [diagnosis-reset](interventions/diagnosis-reset/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Both models passed all eight tasks in silence and with the general reminder. |
| [dominator-guard-hoisting](interventions/dominator-guard-hoisting/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: hold | 2026-12-26 | Direct synthesis passed 18/48 tasks, the top-down checklist passed 14/48 and bottom-up hoisting passed 13/48 against the original oracle. |
| [epistemic-draft-refactor](interventions/epistemic-draft-refactor/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: retire; Ember 1.1: retire; HY4.1 Flash: hold; Mistral 5 Nano: retire | 2026-12-26 | Across 12 happy-path-first multi-column stateful reducers (144 paired assignments / 192 live API calls, $0.115223 total, 1 cutoff out of 144 jobs), s… |
| [failure-inoculation](interventions/failure-inoculation/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | The corrected mistake qualified on 0 of four routes. |
| [guarded-audit](interventions/guarded-audit/README.md) | decision | 2 (0/2/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Review decisions replay the same edits and charges. |
| [if-then-handoff](interventions/if-then-handoff/README.md) | decision | 2 (0/2/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Both models passed all eight decisions with prose and with conditional wording. |
| [independent-prediction](interventions/independent-prediction/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | This comparison is exploratory because the quota grading error left both models’ calibration eligibility unverified. |
| [manifest-actions](interventions/manifest-actions/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Each candidate was applied to a copy of the historical manifest. |
| [manifest-context](interventions/manifest-context/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Each candidate was applied to a copy of the historical manifest. |
| [near-miss-boundaries](interventions/near-miss-boundaries/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: retire; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: retire | 2026-12-26 | Across 120 single-turn calls ($0.093973 total), epsilon-boundary near-miss pairs showed strong model-family divergence: on Tencent HY4.1 Flash (think… |
| [negative-control-probes](interventions/negative-control-probes/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Across 40 model-task pairs per arm, full-contract passes shifted from 35/40 (direct-fix) and 35/40 (positive-repro-trace) to 35/40 (negative-control-… |
| [pairwise-collisions](interventions/pairwise-collisions/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: hold | 2026-12-26 | Pairwise traces passed 14/48 tasks against 15/48 for single-factor traces across 144 calls ($0.096146, zero cutoffs). |
| [product-catalog](interventions/product-catalog/README.md) | decision | 2 (0/2/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember met the efficiency threshold. |
| [prosecutor-judge](interventions/prosecutor-judge/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Prosecutor-Judge separation did not clear the advancement thresholds over matched two-call double-neutral review on the 4 tested routes (229 pinned c… |
| [review-allocation](interventions/review-allocation/README.md) | decision | 4 (0/4/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Shared-trace simulation. |
| [selection-menu](interventions/selection-menu/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | One additional pass per model with increased cost per pass. |
| [shadow-paging-commits](interventions/shadow-paging-commits/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: retire; Ember 1.1: hold; HY4.1 Flash: retire; Mistral 5 Nano: retire | 2026-12-26 | Two-phase shadow-frame commit (System R shadow paging / SSA compute-then-commit) compares multi-collection transactional atomicity against matched ma… |
| [shared-falsifiers](interventions/shared-falsifiers/README.md) | decision | 2 (0/2/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Independent tests detected 14 seeded faults versus 7 for ratified tests in 24 comparisons. |
| [unit-normalization](interventions/unit-normalization/README.md) | decision | 2 (0/2/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember met the efficiency rule. |
| [verdict-controls](interventions/verdict-controls/README.md) | decision | 2 (0/2/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Irrelevant edits brought 3 of 8 original errors to audit in expectation versus 2.5 for identical repeats. |
| [weakest-precondition-backward](interventions/weakest-precondition-backward/README.md) | decision | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: retire; HY4.1 Flash: hold; Mistral 5 Nano: retire | 2026-12-26 | Backward weakest-precondition tracing outperformed forward branch tracing on non-thinking HY4.1 Flash (11/12 vs 8/12 passes, 4/12 direct; -66.8% cost… |
| [verification-readback](interventions/verification-readback/README.md) | decision | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-25 | Ember passed all 21 assignments. |
| [adaptive-sampling](interventions/adaptive-sampling/README.md) | offline | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Only Mistral 5 Nano improved on confidence ranking. |
| [behavioral-battery](interventions/behavioral-battery/README.md) | offline | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Mean gain per route was 4 for higher risk and 5 for lower risk. |
| [blind-coverage](interventions/blind-coverage/README.md) | offline | 1 (0/1/0) | paired-routes: hold | 2026-12-26 | Requiring both nominations, different routes caught 1.42 versus 2.75 faults for the same route at 1,024 tokens and 2.50 versus 3.50 at 2,560. |
| [budget-triage](interventions/budget-triage/README.md) | offline | 1 (0/1/0) | DeepSeek V4.1: hold; Ember 1.1: hold; HY4.1 Flash: hold; Mistral 5 Nano: hold | 2026-12-26 | Switching after two early contracts detected 11 faults versus 11.75 expected with random allocation across the four routes. |
| [incident-memory](interventions/incident-memory/README.md) | offline | 1 (0/1/0) | deterministic: hold | 2026-12-26 | At six probes per candidate, the mixed suite detected 11 of 16 seeded faults versus 10 for ordinary regression. |
| [niche-routing](interventions/niche-routing/README.md) | offline | 2 (0/2/0) | router: hold | 2026-12-26 | The pilot table passed 118/120, losing two passes and gaining one versus fixed Flash. |
| [profile-transfer](interventions/profile-transfer/README.md) | offline | 1 (0/1/0) | Ember 1.1: hold; HY4.1 Flash: hold | 2026-12-26 | Ember chose the same interfaces under both policies. |

## Retired / Negative Results (10)

Ideas that did not beat control or caused regressions. Preserved here so future work does not repeat them.

| Intervention | Stage | Trials (Adv / Hold / Ret) | Model Standings | Latest | Takeaway |
| --- | --- | :---: | --- | :---: | --- |
| [deviation-guide-words](interventions/deviation-guide-words/README.md) | build | 2 (0/0/2) | Ember 1.1: retire; HY4.1 Flash: retire | 2026-12-26 | A second session that applies deviation guide words to each requirement repaired no more builds than a second session that reviews requirement by req… |
| [rule-proximity](interventions/rule-proximity/README.md) | build | 3 (0/0/3) | Ember 1.1: retire; HY4.1 Flash: retire | 2026-12-26 | Worked boundary examples beside the copied lines did not produce more accepted builds, so by the rule set beforehand they are retired as tested. |
| [clean-room-blind-witness](interventions/clean-room-blind-witness/README.md) | build | 1 (0/0/1) | Ember 1.1: retire; HY4.1 Flash: retire | 2026-12-25 | 0/4 rescues ($0.0971 total) despite 100% (15/15) black-box probe compile validity from PUBLIC_API_SURFACE.md. |
| [clipping-gated-polyclonal-escalation](interventions/clipping-gated-polyclonal-escalation/README.md) | build | 1 (0/0/1) | HY4.1 Flash: retire | 2026-12-25 | 0/1 clipped failure rescued and 0/2 passing controls broken at $0.2610/run (avg 7.6m — 14x costlier than peer workhorse witnesses). |
| [complementary-strand-tdd](interventions/complementary-strand-tdd/README.md) | build | 1 (0/0/1) | HY4.1 Flash: retire | 2026-12-25 | complementary-strand scored 1/4 on JS/TS (+1/-2 vs stock 2/4, -2 vs main-witness 3/4) and 0/4 on Go/Rust OSS (1/8 overall, $0.4724 total). |
| [fmea-spec-invariant-witness](interventions/fmea-spec-invariant-witness/README.md) | build | 1 (0/0/1) | cross-family-hy41-ember: retire | 2026-12-25 | 0/6 full rescues ($0.0319/run, 6.8m; partially improved js-f01 from 10/12 to 11/12) with 0/3 passing controls broken. |
| [mutation-guided-witness](interventions/mutation-guided-witness/README.md) | build | 1 (0/0/1) | HY4.1 Flash: retire | 2026-12-25 | antigen-self rescued 1/6 (js-f01, missed by plain self-witness; 0/3 controls broken or edited, $0.0148/run). |
| [n-version-differential-crossover](interventions/n-version-differential-crossover/README.md) | build | 1 (0/0/1) | cross-family-hy41-ember: retire | 2026-12-25 | Both nversion-select and nversion-crossover scored 3/6 (50.0%) on the 6 multi-stack development tasks (+1/-1 vs each individual stock baseline, faili… |
| [perturbation-capped-witness](interventions/perturbation-capped-witness/README.md) | build | 1 (0/0/1) | hy4-flash: retire | 2026-12-25 | Rescued 7/12 (58.3%, exact tie with shipped cap=3 — trading 2 rescues for 2 misses) with 0/6 broken ($0.0236/run, 5.4m), while triggering extra probe… |
| [section-sharded-witness](interventions/section-sharded-witness/README.md) | build | 1 (0/0/1) | cross-family-hy41-ember: retire | 2026-12-25 | Rescued 2/7 monolithic misses (js-f04 and js-f06; 0/2 Rust) with 0/3 passing controls broken, avg 4.1m, $0.0486/run (~2x monolithic cost) and extra p… |

## Proposed & Baseline Notes (9)

| Intervention | Trials | Latest | Description / Note |
| --- | :---: | :---: | --- |
| [agreement-selection](interventions/agreement-selection/README.md) | 1 | — | Build several times and keep the build the others' tests agree with — Does agreement with other builds' own tests pick out the accepted build? |
| [calibration-mix](interventions/calibration-mix/README.md) | 1 | — | Does catching injected faults predict which agent errors a check will catch? — A check can catch injected faults and miss every observed error |
| [graduated-assistance](interventions/graduated-assistance/README.md) | 0 | — | Graduated assistance after a failed public check — No trials logged yet. |
| [metamorphic-verification](interventions/metamorphic-verification/README.md) | 0 | — | Metamorphic verification — No trials logged yet. |
| [removal-sampling-witness](interventions/removal-sampling-witness/README.md) | 1 | — | Estimate the defects left from what each witness pass catches — Does the witness catch fall as hidden failures run out? |
| [repeated-and-crossover-panels](interventions/repeated-and-crossover-panels/README.md) | 1 | — | Panels for results that must stay the same and for what a failed step leaves behind — Do repeated-measures and crossover panels flag the builds a hidden grader rejects? |
| [sequential-trial-stopping](interventions/sequential-trial-stopping/README.md) | 1 | — | Stop a paired trial as soon as the outcome is clear — Would a sequential test have shortened the recorded trials? |
| [verifier-abstention](interventions/verifier-abstention/README.md) | 2 | — | Can confidence guide a limited audit? — Which errors reach a limited audit? |
| [zero-token-runtime-traps](interventions/zero-token-runtime-traps/README.md) | 1 | — | Zero-token deterministic runtime traps (strict replay, red-on-old, escrow rollback) — Offline screen of zero-token deterministic traps |

## Most Recent Trials (Latest 20)

Spend shows new recorded charges. Retained calls count toward the original run. A dash means no cost was recorded.

| Date | Trial | Stage | Outcomes | Spend | Finding |
| :---: | --- | --- | --- | ---: | --- |
| 2026-12-26 | [batch-edits/build-columns](interventions/batch-edits/trials/build-columns/result.json) | build | Ember 1.1: hold (8→9/10); HY4.1 Flash: hold (9→10/10) | $0.02 | Ember 1.1: Correct exports 8 to 9. |
| 2026-12-26 | [batch-edits/build-preview](interventions/batch-edits/trials/build-preview/result.json) | build | Ember 1.1: hold (8→8/8); HY4.1 Flash: hold (8→7/8) | $0.02 | Neither route cleared the efficiency rule for the preview and export workflow. |
| 2026-12-26 | [charnov-context-reset/einstellung-repair](interventions/charnov-context-reset/trials/einstellung-repair/result.json) | build | Ember 1.1: hold (10→10/10); HY4.1 Flash: advance (7→10/10); DeepSeek V4.1: hold (8→9/10); Mistral 5 Nano: hold (10→10/10) | $0.05 | Across 40 paired Turn-3 repairs per arm (4 models x 10 tasks), charnov-fact-reset solved 39/40 tasks versus 35/40 for c… |
| 2026-12-26 | [defect-scenario-sessions/three-tasks-ember](interventions/defect-scenario-sessions/trials/three-tasks-ember/result.json) | build | Ember 1.1: hold (8→9/12) | $2.29 | Over twelve fresh builds of three tasks, a session from acceptance tables, a session on failed writes and one review le… |
| 2026-12-26 | [deviation-guide-words/second-pass-ember](interventions/deviation-guide-words/trials/second-pass-ember/result.json) | build | Ember 1.1: retire (3→2/6) | $0.48 | A second session that applies deviation guide words to each requirement repaired no more builds than a second session t… |
| 2026-12-26 | [deviation-guide-words/second-pass-hy41](interventions/deviation-guide-words/trials/second-pass-hy41/result.json) | build | HY4.1 Flash: retire (1→1/8) | $0.32 | A second session that applies deviation guide words to each requirement repaired no more builds than a second session t… |
| 2026-12-26 | [double-entry-contracts/stateful-engines](interventions/double-entry-contracts/trials/stateful-engines/result.json) | build | Ember 1.1: hold (7→8/8); HY4.1 Flash: retire (3→3/8); DeepSeek V4.1: retire (6→2/8); Mistral 5 Nano: retire (5→2/8) | $0.26 | Of 32 builds per arm, 15 passed the oracle with trial-balance checks, 21 with smoke tests and 21 with extended tests. |
| 2026-12-26 | [factorial-grids/other-tasks-repair-ember](interventions/factorial-grids/trials/other-tasks-repair-ember/result.json) | build | Ember 1.1: retire (6→0/11) | $0.68 | On four tasks that were not used to write the prompts, a second session that works only from the acceptance tables repa… |
| 2026-12-26 | [factorial-grids/other-tasks-spec-ember](interventions/factorial-grids/trials/other-tasks-spec-ember/result.json) | build | Ember 1.1: retire (11→5/12) | $1.06 | On four tasks that were not used to write the prompts, acceptance tables in the specification lowered accepted builds f… |
| 2026-12-26 | [factorial-grids/review-plus-grid-ember](interventions/factorial-grids/trials/review-plus-grid-ember/result.json) | build | Ember 1.1: hold (7→8/16) | $1.33 | Adding the acceptance tables to a review session repaired all five rejected validator builds, where the review alone re… |
| 2026-12-26 | [factorial-grids/side-file-spec-ember](interventions/factorial-grids/trials/side-file-spec-ember/result.json) | build | Ember 1.1: retire (9→8/15) | $1.52 | Moving the acceptance tables to a file beside the specification kept neither property that was wanted: the validator ta… |
| 2026-12-26 | [factorial-grids/validator-repair-ember](interventions/factorial-grids/trials/validator-repair-ember/result.json) | build | Ember 1.1: advance (2→6/6) | $0.50 | Six of six builds were accepted after a second session that turns the acceptance tables into tests against two of six a… |
| 2026-12-26 | [factorial-grids/validator-repair-ember-new-builds](interventions/factorial-grids/trials/validator-repair-ember-new-builds/result.json) | build | Ember 1.1: advance (1→4/6) | $0.50 | Table sessions repaired all three rejected builds with failing rows. |
| 2026-12-26 | [factorial-grids/validator-spec-ember](interventions/factorial-grids/trials/validator-spec-ember/result.json) | build | Ember 1.1: advance (0→3/3) | $0.35 | Three of three builds from the specification with factorial acceptance tables were accepted against none of three from… |
| 2026-12-26 | [fault-sweep/fault-review-new-builds-ember](interventions/fault-sweep/trials/fault-review-new-builds-ember/result.json) | build | Ember 1.1: hold (3→5/6) | $0.53 | On three new rejected builds that fail the hidden check for a write that failed once, a second session told to make wri… |
| 2026-12-26 | [fault-sweep/repair-ember](interventions/fault-sweep/trials/repair-ember/result.json) | build | Ember 1.1: retire (4→3/4) | $0.22 | The sweep repaired no more builds than a second session told to write the same tests by hand, so by the rule set before… |
| 2026-12-26 | [fault-sweep/repair-hy41](interventions/fault-sweep/trials/repair-hy41/result.json) | build | HY4.1 Flash: retire (4→2/4) | $0.14 | The sweep repaired no more builds than a second session told to write the same tests by hand, so by the rule set before… |
| 2026-12-26 | [reference-edits/build-copy](interventions/reference-edits/trials/build-copy/result.json) | build | Ember 1.1: hold (8→8/8); HY4.1 Flash: hold (8→8/8) | $0.0067 | Ember 1.1: Correct exports 8 to 8. |
| 2026-12-26 | [reference-edits/build-transfer](interventions/reference-edits/trials/build-transfer/result.json) | build | Ember 1.1: hold (8→8/8); HY4.1 Flash: hold (8→8/8) | $0.0067 | All exports passed with and without references. |
| 2026-12-26 | [reference-edits/manifest-copy](interventions/reference-edits/trials/manifest-copy/result.json) | build | Ember 1.1: hold (7→8/8); HY4.1 Flash: hold (8→8/8) | $0.0066 | References met the separate efficiency threshold on both models. |
