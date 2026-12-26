# Can execution narrow the reviewer’s job?

**Advance DeepSeek for a further check on historical changes.** Filtering lowered cost per correct review on all four routes in the first screen. Three met the full rule. None met the full rule on new contracts. Asking two quick reviewers to agree also let wrong answers through.

## Remove satisfied expectations

A reviewer proposed six input and output examples. The host runs each input on one implementation and records whether its output agrees. A prediction can expose a bug only if it disagrees **and** the contract requires the predicted output. The host knows the first fact. The model must judge the second.

The [prompt](screen.mjs) asks for one qualifying ID, or 0 if none qualify. Both arms see the same contract, labels and stable IDs. Filtering drops only matches. The host uses the reference function for grading only. Each contract contributes one clean review and one faulty review in separate calls. A complete pair requires both. An incorrect nonzero answer on clean code is a false alarm. All charges count, including unfinished calls.

| Route | First passes / 12 | USD per pass change | New passes / 16 | USD per pass change | New complete pairs / 8 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ember 1.1 | 12 → 12 | −19% | 15 → 16 | −15% | 7 → 8 |
| HY4.1 Flash | 10 → 12 | −34% | 10 → 13 | −35% | 4 → 6 |
| DeepSeek V4.1 Flash 1214 | 12 → 12 | −30% | 16 → 15 | −11% | 8 → 7 |
| Mistral 5 Nano | 9 → 10 | −29% | 13 → 12 | +8% | 5 → 4 |

The [first screen](trials/menu/result.json) qualified HY, DeepSeek and Nano. On [eight new contracts](trials/fresh/result.json), HY recovered four reviews but lost the clean retry case to a cutoff. The [rule](trials/fresh/plan.json) disallows even one lost pass. Ember preserved every pass but fell short of the savings threshold. The provider reported 1,063 completion tokens for one Ember cutoff despite a requested cap of 1,024. The failed call and full charge remain in the score.

With [reasoning disabled](trials/speed/result.json), HY went from 4 to 6 passes and DeepSeek from 4 to 5 on the new cases. Even filtered, they falsely flagged 6 and 3 of the 8 clean implementations respectively. Only these two pinned routes support that setting.

## Historical transfer

[Six historical behaviors](../reusable-expectations/README.md#historical-fixes) supplied twelve new reviews per route, using independent calls from the reuse experiment. The [transfer screen](trials/fixes/result.json) qualified DeepSeek only. It recovered the clean DSH verdict after a cutoff, moved from 11 to 12 passes and saved 31% per pass. Ember held 12 passes and saved 21%. HY moved from 8 to 9 but lost the faulty Pi verdict. Nano stayed at 11 with one gain and one loss. DeepSeek’s earlier regression on the new synthetic tasks still warrants a larger sample.

## Escalate on disagreement

[Ten further contracts](transfer.mjs) remove a possible shortcut. Every review has exactly three disagreements regardless of implementation. The [plan](trials/rotation/plan.json) schedules six independent calls per review. Low reasoning and reasoning off each get an original, an identical repeat and a reversed list. A quick call also has a smaller token allowance, so comparisons here change both settings.

The host accepts a quick digit when two quick calls agree, including 0. Missing or different digits trigger a fresh low-reasoning decision. A digit naming an omitted option can still agree and fail grading. The [policy replay](policies.mjs) charges both quick calls and each escalation. The random comparison uses the same expected charges for the two quick calls, then escalates the same number of uniformly selected cases. Reported random passes are expectations.

| Route | Low / 20 | Quick / 20 | Identical gate / 20 | Reverse gate / 20 | Random / 20 | Wrong among agreements | USD per pass, low → reverse |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| HY | 20 | 6 | 9 | 15 | 15.1 | 5/7 | .00010336 → .00010343 |
| DeepSeek | 20 | 2 | 17 | 18 | 17.3 | 2/3 | .00006643 → .00014964 |

[Reversal](trials/rotation/result.json) escalated 13 HY and 17 DeepSeek reviews. Agreement often preserved the same error. Reversal also leaves the middle option fixed, where six of ten faulty witnesses sit. No original low-reasoning call needed recovery, so the two retry policies never activated. Their tie says nothing about which retry works better. The registry compares the six physical arms. The policy decisions are separate in each model’s result.

These synthetic paired tasks share inputs within a contract. One draw per arm cannot establish a stable rate. Model charges exclude producing and executing the proposed examples. No runtime profiles changed. Run `node research/interventions/test-recognition/replay.mjs` from the repository root to verify the schedules, recorded judgments, charges and decisions. Only normalized digits and outcome codes are retained.
