# Pre-Registered Protocol: Timing Hypothesis and Product vs. Frontier

Register two separate claims: a timing comparison cannot establish frontier quality, and a full workflow comparison cannot identify which individual rule helped. Complete the manifest below and rehearse the [holdout and grading controls](grader-and-holdout-contract.md) before launch.

**Contents**
- [1. Pre-Registration Freeze Checklist](#1-pre-registration-freeze-checklist)
- [2. Claim 1: Timing Hypothesis ("Does timing matter?")](#2-claim-1-timing-hypothesis-does-timing-matter)
- [3. Claim 2: Product vs. Frontier ("Does the product deliver frontier-quality work for less?")](#3-claim-2-product-vs-frontier-does-the-product-deliver-frontier-quality-work-for-less)
- [4. Statistical Definitions, Uncertainty, Sample Size, and Stopping Rules](#4-statistical-definitions-uncertainty-sample-size-and-stopping-rules)

## 1. Pre-Registration Freeze Checklist

Record these choices in an immutable manifest before the first paid run. Store it with the run archive and publish its SHA-256 digest.

1. **Models and endpoints.** Pin the `provider/model` selector, endpoint, snapshot or date if available, reasoning level and decoding parameters.
2. **Packs and prompts.** Freeze pack IDs, versions, digests, detector implementations, exact task prompts and the `AGENTS.md` addition for upfront arms. Verify resolved inputs. The runner's `--sha256` pins a profile, so record other digests separately.
3. **Engine and harness.** Record the exact repository commit, coordinator revision and Pi CLI version (`pi --version`).
4. **Tools.** Give every arm the same tools, including `grep`, `find`, `ls`, `read`, `edit`, `write` and `bash`.
5. **Outer budgets.** Set a wall-clock deadline (`T_max`), spend cap (`C_max`), turn limit and retry limit per assignment across build, review, repair and retries.
6. **Suite and grader.** Record `suite_id`, `bundle_sha256`, repository SHAs, task count $M$ and repeats per task $R$.
7. **Decision rules.** Freeze the primary contrasts, margins, confidence interval method, randomization algorithm and seeds, interim cost estimates, and the stopping and verdict rules below. Record the price schedule and how spend and cap stops will be verified. Set a separate cost ceiling for the review ablation.

No pack edits, prompt edits, budget changes, or grader edits are allowed once execution starts. Any deviation invalidates the run block as a pre-registered test and must be disclosed as exploratory.

---

## 2. Claim 1: Timing Hypothesis ("Does timing matter?")

### Hypothesis

Upfront guidance in `AGENTS.md` helps early in a session, but affordable models drift on long multi-file tasks and recover better when reminded at the point of failure than when given the same text upfront or repeated on unrelated turns.

### Experimental Design (Primary Fixed-Text Comparison: 5 Arms)

All five arms use the **same affordable model**, the **same enabled tools**, and the **same outer wall-clock and spend budget**. `Review` (fresh-context self-review) is **disabled across all five arms** in Claim 1 so that timing is not confounded with extra model sessions or review compute.

Use only static `tell` messages. Disable refusals (including `if_ignored`), tool mutations, live excerpts and other interventions in every arm. Keep the repository's own instructions, task text, adapter, tools and passive telemetry identical. Verify in rehearsal that observation alone changes neither model inputs nor permitted actions.

The development runner applies this to `--candidate-pack` too: the timing arms use only `tool_result` rules with a fixed `do.tell` text. Before any model call, it stops if none of the pack's rules can fire in an arm that needs them, and names each rule with the cause. If only some rules are left out, it prints a warning. The same check covers `p1-rules-only`, `p2-default-pack` and the rule under test in `rule-enabled`, which use every rule event but still leave out rules for another role or model.

| Arm ID | Upfront `AGENTS.md` | Mid-Session Delivery | What It Isolates |
| --- | --- | --- | --- |
| `T0-none` | None added | None | Unassisted baseline with passive telemetry. |
| `T1-upfront` | Exact fixed-text guidance of all active study rules, placed once in static `AGENTS.md` | None | Effect of putting the exact same instructions in the stable prompt prefix. |
| `T2-trigger` | None | Exact fixed-text rule message delivered only when its detector matches | Effect of just-in-time delivery without upfront text. |
| `T3-upfront-plus-trigger` | Same static `AGENTS.md` as `T1-upfront` | Same trigger-timed delivery as `T2-trigger` | Whether combining upfront priming with mid-session reminders beats either alone. |
| `T4-yoked-reminder` | None | Queue the exact messages delivered in the paired T2 run for eligible non-trigger turns. | Compare the trigger policy with a schedule targeting the same text and counts. |

#### Deterministic Yoking Procedure (`T4-yoked-reminder`)

1. For each task and repeat, run T2 first within the pair. Record each delivered message's rule ID, exact text, turn and delivery sequence. Use this ordered list as T4's queue. An empty queue stays empty.
2. At each T4 turn, evaluate the detectors before delivery. A message becomes due at its recorded T2 turn. Deliver the first due message whose rule matched on neither the current nor preceding T4 turn and whose text fits the remaining shared caps. Repeat in queue order while possible. Defer ineligible messages to the next turn. Use the same delivery point, byte limits, cooldowns and message limits as T2.
3. For example, a message due on turn 5 with a T4 match on turn 5 must wait until at least turn 7. A future match cannot invalidate an earlier delivery. Freeze this one-sided rule before launch.
4. End at normal completion or budget exhaustion. Log scheduled, delivered, failed and undelivered messages by rule, including empty queues and deferrals. Keep every pair in the analysis. Never extend sessions or select pairs by realized counts.

Keep schedules away from graders. Report timing offsets and differences in actual text, counts and bytes. The comparison estimates performance under these two delivery policies in the specified order. Early finishes can change exposure and provider drift can favor the later arm. An isolated timing claim would require equal exposure and independent control of execution order.

### Separate Sub-Study 1B: Live Runtime Facts vs. Pure Timing

Rules that inject live adapter-captured observations (such as current file lines on `edit-mismatch`, nearby paths on `missing-path`, or specific regressed test names on `green-checkpoint`) supply **new runtime information** that could not exist in `AGENTS.md` at Turn 0. Mixing them into the 5-arm study would confound *timing* with *extra facts*.

Use a separate three-arm comparison on the same held-out tasks. Hold tools, budgets and Review=OFF fixed. Match each live rule to its own static variant with the same detector, trigger, base message and delivery limits. Reuse a primary arm only if its complete configuration and randomized block are identical.

| Arm ID | Configuration | Purpose |
| --- | --- | --- |
| `T0-none` | No added guidance | Baseline (shared with Claim 1 if run in the same randomized block). |
| `T2-trigger` | Trigger-timed **fixed-text** reminder only (no live file/path/test excerpt) | Timing alone. |
| `T2-live-facts` | Same trigger + bounded adapter-captured live excerpt (`{current}`, `{nearby}`, `{regressed}`) | Incremental value of live runtime facts over pure timing. |

### Primary, Behavioral, and Cost Metrics (Claim 1)

- **Primary outcome.** Measure blind task pass rate across **all assigned runs** (intention-to-treat).
- **Behavioral measures**
  - Total opportunities matched, suppressions by reason, delivered actions, delivery failures.
  - Compliance within turn window (`within_window`), late completion before finish (`late_pass`), `miss`, `incomplete`, `unknown`, `unmeasured`.
  - **Early and late compliance.** Freeze the threshold before launch. By default, compare turns 1–15 with later turns. Also report the first 25% and final 50% of the wall-clock budget separately.
- **Efficiency and cache use**
  - Total injected bytes (explicitly separating static start bytes from mid-session tail bytes).
  - Prompt cache hit share
    $$\text{CacheHitShare} = \frac{\text{cacheReadTokens}}{\text{inputTokens} + \text{cacheReadTokens} + \text{cacheWriteTokens}}$$
    Report this as unavailable when the denominator is zero or usage is missing.
  - Repetition count (messages delivered per session), total tokens, wall-clock seconds, and cost per passing task (including failed attempts).

### Survivorship & Selection-Bias Caveat (Mandatory Rule)

An intervention that improves early behavior can cause easier or well-guided runs to **finish earlier**, changing which runs are still active on late turns (`turn > 15`). Conditioning on "runs that reached turn 16" therefore introduces post-treatment selection bias.

Keep early completions, timeouts and failures in the primary comparison. For each arm publish `runs_reaching_late / total_assigned_runs` and median turn counts for runs reaching the late threshold and those finishing earlier. Treat comparisons conditioned on reaching a late turn as descriptive only.

### Decision Criteria (Claim 1)

- **Primary contrast.** Compare T2 with T4 on blind pass rate across all assignments. Support the trigger policy only if the gain is at least 5 percentage points (pp), the 95% task-clustered interval has a lower bound above zero and Section 4.6 permits a positive verdict. State the order and exposure limitations alongside the verdict.
- **Secondary contrasts.** Report T2 vs. T1 for upfront guidance, T2 vs. T0 for any guidance effect and T3 vs. T1 for adding reminders to upfront text. State an advantage over upfront guidance only when T2 vs. T1 also clears the same margin and interval criterion. If the T2 vs. T4 interval lies wholly inside ±5 pp, report compatibility with practically similar results. This alone cannot identify repetition as the mechanism.
- **Behavioral evidence.** Report recovery and late-turn differences descriptively. Neither an opportunity subset nor a T3 win can substitute for the primary comparison.
- **Sub-study 1B.** Assess the incremental benefit of live facts against their matched static variant using the same 5 pp and positive lower-bound criteria. Report the static vs. T0 comparison separately. Inconclusive evidence for static guidance does not show that its effect is zero.

---

## 3. Claim 2: Product vs. Frontier ("Does the product deliver frontier-quality work for less?")

### Hypothesis

An affordable model running Modulator's default pack delivers task quality within a prespecified non-inferiority margin of a named frontier model while costing meaningfully less per passing task (including failed attempts, review, repair, and retries).

### Experimental Design (4 Arms)

All arms execute the **exact same held-out tasks**, with the **same enabled tools** and the **same outer per-task wall-clock timeout and spend ceiling**.

| Arm ID | Model | Modulator Configuration | Purpose |
| --- | --- | --- | --- |
| `P0-stock` | Affordable model (pinned) | Stock Pi (no modulator pack, no `Review`) | Unassisted affordable baseline. |
| `P1-rules-only` *(mandatory ablation)* | Affordable model (pinned) | Default pack **in-session rules only** (`Review` explicitly disabled), same outer budget | Isolates the value of in-session modulation without a second review/repair session. |
| `P2-default-product` | Affordable model (pinned) | Same pack as P1 with `Review` and its bounded repair policy enabled under the same outer budget. | Evaluate the proposed full workflow. Call it the shipped default only if that configuration is actually enabled by default. |
| `P3-frontier-ref` | Named frontier reference model (pinned `provider/model` + thinking level) | Stock Pi (no modulator pack, no `Review`), same tools and outer budget | Frontier quality and cost benchmark. |

> Without `P3-frontier-ref`, limit comparisons to P0, P1 and P2. **Make no frontier quality or cost claim.**

### Full-Workflow Scoring Rules

1. **Same outer budget.** Charge every phase of P2 against the same deadline and spend cap as P0, P1 and P3.
2. **All failures count.** Score timeouts, cap stops, incomplete phases, exhausted refusal loops and regressions as zero. Retain all incurred spend and report all elapsed time. Grade the final candidate once, after the last required phase, using the [blind pass rule](grader-and-holdout-contract.md#fail-closed-pass-formula). Never substitute the pre-review patch.
3. **Retries in both studies.** A verified transport or host fault (such as a provider 429 or 503) permits one retry per assignment with the same seed and only the remaining time, spend and turns. Count both attempts' costs once and score the final attempt. Agent timeouts, context limits and code errors are ordinary failures.
4. **Infrastructure losses in both studies.** Unrecovered faults score zero. Publish raw and unrecovered counts per arm and a sensitivity analysis dropping the entire paired cell if either arm has an unrecovered fault. Use all assignments for the primary analysis. Apply the imbalance guard in Section 4.6.

### Decision Criteria (Claim 2)

To claim **"frontier-quality work for less"**, `P2-default-product` must satisfy **all three** pre-registered gates simultaneously using task-clustered 95% intervals.

| Gate | Comparison | Required Threshold |
| --- | --- | --- |
| **1. Beats stock** | `P2-default-product` vs. `P0-stock` | Point estimate $\hat{\Delta}_{\text{pass}} \ge +5.0$ pp **and** 95% CI lower bound $> 0$. |
| **2. Within frontier margin** | `P2-default-product` vs. `P3-frontier-ref` | 95% CI lower bound of $(\hat{P}_{P2} - \hat{P}_{P3}) \ge -\delta_{\text{NI}}$ where $\delta_{\text{NI}} = 5.0$ pp. |
| **3. Lower cost per passing task** | `P2-default-product` vs. `P3-frontier-ref` | 95% CI upper bound of $(\text{CPP}_{P2} / \text{CPP}_{P3}) \le 0.70$ (at least 30% lower cost per passing task, including all failed attempts). |

#### Rules-only comparison

- Report `P1-rules-only` vs. `P0-stock` and `P2-default-product` vs. `P1-rules-only` on both pass rate and cost per pass.
- Before launch freeze a maximum acceptable P2/P1 cost-per-pass ratio. Recommend default-on review only if the P2 minus P1 pass-rate interval is strictly positive and the ratio's upper bound is at most that ceiling. A missing ceiling or inconclusive ratio cannot justify promotion. Pass the ceiling to `ab.mjs analyze` as `--max-cpp-ratio`. It decides only this recommendation. The verdict in Section 4.6 does not use it.
- P2 differs from P1 only when its builds can run a review. The model, a disabled or silent review rule, `--no-review` or a zero budget can prevent that. `ab.mjs run` checks this before it starts Pi and stops when P1 and P2 would be the same. With no P1 arm, or when only some tasks are affected, it prints a warning and continues.
- For each arm report the assigned runs and how many could run a review, were reviewed, skipped the review, had a failed review, received findings and entered repair. Include the reasons and the review and repair cost. Report a value that was not recorded as unknown, not as zero.
- Keep skipped and failed reviews in the comparison. When no P2 build was reviewed, make no claim about the effect of reviews. `ab.mjs analyze` then labels the comparison "Review effect not measured".

---

## 4. Statistical Definitions, Uncertainty, Sample Size, and Stopping Rules

### 4.1 Core Estimands

Let $i \in \{1, \dots, M\}$ index independent held-out tasks, $r \in \{1, \dots, R\}$ index repeats, and $a$ index an experimental arm. Let $y_{i,a,r} \in \{0, 1\}$ be the blind binary pass indicator and $c_{i,a,r} \ge 0$ be total USD spend for run $(i, a, r)$ across all phases and retries.

- **Task-level pass rate**
  $$\hat{p}_{i,a} = \frac{1}{R} \sum_{r=1}^{R} y_{i,a,r}$$
- **Arm pass rate (equal weight per task)**
  $$\hat{P}_a = \frac{1}{M} \sum_{i=1}^{M} \hat{p}_{i,a}$$
- **Paired arm difference**
  $$\hat{\Delta}_{A-B} = \frac{1}{M} \sum_{i=1}^{M} \left(\hat{p}_{i,A} - \hat{p}_{i,B}\right)$$
- **Cost per passing task (including all failed attempts)**
  $$\text{CPP}_a = \frac{\sum_{i=1}^{M} \sum_{r=1}^{R} c_{i,a,r}}{\sum_{i=1}^{M} \sum_{r=1}^{R} y_{i,a,r}}$$
  If $\sum_{i,r} y_{i,a,r} = 0$, $\text{CPP}_a = \infty$. Also report mean cost per assigned run $\bar{C}_a = \frac{1}{MR}\sum_{i,r} c_{i,a,r}$, median wall-clock seconds, and task passes gained vs. lost (count of tasks where $\hat{p}_{i,A} > \hat{p}_{i,B}$ vs. $\hat{p}_{i,A} < \hat{p}_{i,B}$).

### 4.2 Randomization & Interleaving

Shuffle the task list with the registered seed. Complete all repeats of each task before moving to the next task, so the midpoint consists of fully paired tasks. Within a task, run one block per repeat. Shuffle arm order separately in each block. In the timing study, swap the T2 and T4 positions if needed to ensure T2 precedes T4. Record the seed, planned order, actual order and timestamps.

This spreads provider variation across arms but leaves T2 and T4 in a fixed relative order. Disclose that limitation. Seal each block's blind grades before unblinding. Restrict interim inspection to the checks in Section 4.5.

### 4.3 Task-Clustered Uncertainty

Repeated runs share the same task difficulty and edge cases. Treating all $M \times R$ runs as independent can understate uncertainty.

Use a task-clustered bootstrap with 10,000 resamples and a fixed seed.

1. In each bootstrap replicate $b$, sample $M$ tasks with replacement from $\{1, \dots, M\}$.
2. Retain **all $R$ repeats and all arms** belonging to each sampled task (preserving within-task correlation and arm pairing).
3. Compute $\hat{\Delta}^{(b)}_{A-B}$, $\text{CPP}^{(b)}_a$, and $\text{CPP}^{(b)}_A / \text{CPP}^{(b)}_B$ on the resampled task set.
4. Use the 2.5th and 97.5th percentiles for 95% intervals and the 0.5th and 99.5th percentiles for the interim 99% interval. Report a paired task-level $t$ interval for pass differences as a sensitivity check.
5. Keep zero-pass samples. For an arm with no passes in any given resample, record infinite CPP for that sample and flag the arm's upper bound as unbounded. Never divide by an infinite or zero reference CPP, or treat missing spend as zero. Require finite CPPs for both arms and a strictly positive reference CPP in the original data and every resample. Otherwise report the ratio interval as unavailable and withhold the cost claim. Report how often this occurred.

### 4.4 Sample Size & Power Planning

The approximate standard error of the paired difference is $\sigma_d / \sqrt{M}$, where $\sigma_d$ is the standard deviation of task-level pass-rate differences at the planned repeat count. Estimate it on development tasks. Extra repeats reduce within-task variation but cannot replace independent tasks. When tasks share a repository, report results by repository and limit generalization to the sampled repositories.

The table uses $R=3$ repeats per task. Approximate the 95% interval half-width by $1.96\sigma_d/\sqrt{M}$ and the minimum detectable difference at 80% power by $2.8\sigma_d/\sqrt{M}$.

| Independent Tasks ($M$) | Total Runs per Arm ($M \times 3$) | Half-Width ($\sigma_d = 0.20$) | Half-Width ($\sigma_d = 0.30$) | $\text{MDE}_{80\%}$ ($\sigma_d = 0.25$) | Suitable Scope |
| ---: | ---: | ---: | ---: | ---: | --- |
| 10 | 30 | $\pm 12.4$ pp | $\pm 18.6$ pp | 22.1 pp | Screening only for a 5 pp margin. |
| 20 | 60 | $\pm 8.8$ pp | $\pm 13.1$ pp | 15.7 pp | Moderate-to-large differences. |
| 30 | 90 | $\pm 7.2$ pp | $\pm 10.7$ pp | 12.8 pp | Wider than the 5 pp margin in both scenarios. |
| 50 | 150 | $\pm 5.5$ pp | $\pm 8.3$ pp | 9.9 pp | Still wider than 5 pp at $\sigma_d = 0.20$. |

**Planning guidance**

- Prefer $M = 30, R = 3$ over $M = 10, R = 9$ for the same total run budget ($90$ runs/arm).
- Plan across at least two held-out repositories. For a target half-width $h$, estimate $M = \lceil(1.96\sigma_d/h)^2\rceil$. At $\sigma_d=0.20$, a 5 pp half-width needs about 62 tasks. This is a precision target. For approximately 80% power to clear a 5 pp non-inferiority margin with equal true pass rates, the same normal approximation gives $\lceil(2.8\times0.20/0.05)^2\rceil=126$ tasks. Neither calculation guarantees that the cost gate will pass.

### 4.5 Stopping Rules

1. **No early stopping for efficacy.** Complete the registered schedule before making a positive claim. Stopping when an interval temporarily crosses zero inflates false positives.
2. **Interim safety check.** Once, after $\lceil M/2 \rceil$ complete tasks, compare each experimental arm with its stock baseline (T0 or P0). Stop the affected comparison if the 99% upper bound for the pass difference is below zero or mean spend exceeds twice the frozen estimate for that arm. Record the reason and the interim interval. Stop dependent comparisons too, including T4 if T2 stops.
3. **Harness or grader fault.** Stop, disclose the defect and invalidate affected results. Follow the [contamination rules](README.md#holdout-contamination-rules) before any new registration.
4. **Funding stop.** Stop immediately. Report all completed blocks, partial assignments and costs separately. Keep unstarted assignments visible in the schedule. Never infer a win from the completed subset.

### 4.6 Verdicts

For each primary claim use the first applicable rule below. Apply the same ordering to any separately registered comparison using its own gates. With no P3, issue no frontier verdict. Report the affordable arms separately.

| Order | Condition | Verdict |
| --- | --- | --- |
| 1 | Invalid data, fewer than 10 completed tasks, unrecovered infrastructure errors above 5% in any compared arm or an arm gap above 2 pp. | **Not enough runs**. Disclose invalidation or degradation and withhold claims. |
| 2 | The prespecified 99% harm boundary stopped this comparison against its own primary baseline. | **Harm / Inferior** for that comparison only. |
| 3 | Incomplete registered schedule for any other reason, including a spend stop. | **Not enough runs**. State the stop reason. |
| 4 | A required superiority interval has upper bound below zero, a non-inferiority interval has upper bound below −5 pp, or a required cost ratio has lower bound above 1. | **Harm / Inferior**. Identify the failed comparison. |
| 5 | Every required gate passes with all required intervals available. | **Supported / Pass**. Report each estimate, interval and limitation. |
| 6 | The primary superiority interval is at most 10 pp wide, and both its upper bound and the upper 95% score bound on the gain (Newcombe's hybrid method) are below +5 pp. | **No Practical Benefit (Retire)**. |
| 7 | All remaining cases, including an inconclusive margin, unavailable required interval or undefined cost comparison. | **Not enough runs**. Report the uncertainty and what would resolve it. |

For example, a 4 pp gain with a [1, 8] pp interval falls through to rule 7. A [−4, −2] pp interval for superiority meets rule 4 before rule 6. When every task ties, the bootstrap interval has zero width, so the score bound decides: rule 6 then needs at least 73 tasks. If the schedule is cut short, rule 3 blocks a positive result even when the observed gain is large. For imprecise pass estimates, report the achieved width and the estimated additional tasks for a future registration using Section 4.4.
