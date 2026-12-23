# Pre-Registered Step 5 Protocol: Timing Hypothesis and Product vs. Frontier

This document pre-registers the two Step 5 evaluations for Pi Modulator. The two claims are **tested separately** because a strong timing effect does not prove frontier-level quality, and frontier-level quality from a full workflow does not prove that mid-session timing drove the gain.

## 1. Pre-Registration Freeze Checklist

Before spending on any Step 5 run, record an immutable pre-registration manifest (stored alongside the run archive and hashed with SHA-256) freezing all of the following:

1. **Models & endpoints**: Exact `provider/model` selector, backend/endpoint name, pinned model snapshot or date if exposed by the provider, thinking/reasoning level, and decoding parameters.
2. **Packs & prompts**: Exact pack IDs, versions, and SHA-256 digests (`--sha256`), plus exact `AGENTS.md` text for upfront arms.
3. **Engine & harness revision**: Exact Git commit SHA of `PathGuided/pi-modulator` and Pi CLI version (`pi --version`).
4. **Tools**: Identical enabled tool set across all compared arms (including discovery tools `grep`, `find`, `ls`, plus `read`, `edit`, `write`, `bash`). No arm may receive extra built-in discovery tools that the baseline lacks.
5. **Outer budgets**: Fixed per-task wall-clock timeout (`T_max`), per-task spend cap (`C_max`), and max turn/retry limits applied to the **combined** workflow (build + review + repair + retries).
6. **Held-out suite & grader**: Frozen `suite_id`, `bundle_sha256`, list of held-out repository SHAs, task count $M$, repeats per task $R$, and deterministic randomization seed.
7. **Decision thresholds**: Practical benefit margin, frontier non-inferiority margin $\delta_{\text{NI}}$, cost-per-pass ratio ceiling, and early-stopping criteria defined below.

No pack edits, prompt edits, budget changes, or grader edits are allowed once execution starts. Any deviation invalidates the run block as a pre-registered test and must be disclosed as exploratory.

---

## 2. Claim 1: Timing Hypothesis ("Does timing matter?")

### Hypothesis

Upfront guidance in `AGENTS.md` helps early in a session, but affordable models drift on long multi-file tasks and recover better when reminded at the point of failure than when given the same text upfront or repeated on unrelated turns.

### Experimental Design (Primary Fixed-Text Comparison: 5 Arms)

All five arms use the **same affordable model**, the **same enabled tools**, and the **same outer wall-clock and spend budget**. `Review` (fresh-context self-review) is **disabled across all five arms** in Claim 1 so that timing is not confounded with extra model sessions or review compute.

Only **fixed-text rules** (rules whose `tell` message is a static string with no interpolated runtime file excerpts, directory listings, or failure diffs) are included in the 5-arm comparison.

| Arm ID | Upfront `AGENTS.md` | Mid-Session Delivery | What It Isolates |
| --- | --- | --- | --- |
| `T0-none` | None | None (shadow telemetry only if zero-byte-verified; otherwise stock) | Unassisted baseline on the same tools and budget. |
| `T1-upfront` | Exact fixed-text guidance of all active study rules, placed once in static `AGENTS.md` | None | Effect of putting the exact same instructions in the stable prompt prefix. |
| `T2-trigger` | None | Exact fixed-text rule message delivered only when its detector matches | Effect of just-in-time delivery without upfront text. |
| `T3-upfront-plus-trigger` | Same static `AGENTS.md` as `T1-upfront` | Same trigger-timed delivery as `T2-trigger` | Whether combining upfront priming with mid-session reminders beats either alone. |
| `T4-yoked-reminder` | None | Same fixed-text rule messages and matched per-rule delivery counts as `T2-trigger`, injected on **non-trigger turns** | Separates **point-of-failure timing** from **mid-session repetition / recency**. |

#### Deterministic Yoking Procedure (`T4-yoked-reminder`)

To compare `T2-trigger` against `T4-yoked-reminder` without confounding text content or injection count:

1. For each `(task i, repeat r)`, obtain the realized delivery schedule from `T2-trigger`: the ordered list of `(rule_id, message_text, trigger_turn)` events actually delivered.
2. In the paired `T4-yoked-reminder` run for `(task i, repeat r)`, schedule the exact same multiset of `(rule_id, message_text)` deliveries using a deterministic non-trigger slot rule:
   - Assign each delivery to the nearest eligible **non-trigger turn** (at least 2 turns away from any turn where that rule's detector matched in the `T4` session, and never on a turn where that rule's detector currently matches).
   - Apply the exact same per-turn message cap and byte budget as `T2-trigger`.
3. If `T4-yoked-reminder` finishes before all scheduled yoked messages fire, do **not** extend the session or drop the run; record `scheduled_yoked_count` and `delivered_yoked_count` and keep the run in the primary analysis.
4. Keep the grader strictly blind to whether a run came from `T2-trigger` or `T4-yoked-reminder` (the yoking schedule lives only in the harness orchestration layer).

### Separate Sub-Study 1B: Live Runtime Facts vs. Pure Timing

Rules that inject live adapter-captured observations (such as current file lines on `edit-mismatch`, nearby paths on `missing-path`, or specific regressed test names on `green-checkpoint`) supply **new runtime information** that could not exist in `AGENTS.md` at Turn 0. Mixing them into the 5-arm study would confound *timing* with *extra facts*.

Test live-fact rules separately in a 3-arm comparison on the same held-out tasks (tools, budgets, and Review=OFF held fixed):

| Arm ID | Configuration | Purpose |
| --- | --- | --- |
| `T0-none` | No added guidance | Baseline (shared with Claim 1 if run in the same randomized block). |
| `T2-trigger` | Trigger-timed **fixed-text** reminder only (no live file/path/test excerpt) | Timing alone. |
| `T2-live-facts` | Same trigger + bounded adapter-captured live excerpt (`{current}`, `{nearby}`, `{regressed}`) | Incremental value of live runtime facts over pure timing. |

### Primary, Behavioral, and Cost Metrics (Claim 1)

- **Primary outcome**: Independent blind task pass rate across **all assigned runs** (intention-to-treat).
- **Opportunity-level behavioral metrics** (logged identically in every arm using the engine's detector trace):
  - Total opportunities matched, suppressions by reason, delivered actions, delivery failures.
  - Compliance within turn window (`within_window`), late completion before finish (`late_pass`), `miss`, `incomplete`, `unknown`, `unmeasured`.
  - **Early vs. late compliance**: Split opportunities using a pre-specified turn threshold fixed before launch (default: **Early** = turns `1..15`, **Late** = turns `> 15`; also report quartile-of-session-budget bins `0–25%` vs. `>50%` of elapsed wall-clock budget).
- **Efficiency & cache metrics**:
  - Total injected bytes (explicitly separating static start bytes from mid-session tail bytes).
  - Prompt cache hit share:
    $$\text{CacheHitShare} = \frac{\text{cacheReadTokens}}{\text{inputTokens} + \text{cacheReadTokens} + \text{cacheWriteTokens}}$$
  - Repetition count (messages delivered per session), total tokens, wall-clock seconds, and cost per passing task (including failed attempts).

### Survivorship & Selection-Bias Caveat (Mandatory Rule)

An intervention that improves early behavior can cause easier or well-guided runs to **finish earlier**, changing which runs are still active on late turns (`turn > 15`). Conditioning on "runs that reached turn 16" therefore introduces post-treatment selection bias.

Therefore:
1. **Primary comparisons MUST keep all assigned runs** (every `(task, repeat)` scheduled for that arm), counting early completions, timeouts, and failures in full.
2. **Report attrition at late opportunities explicitly**: for every arm, publish `runs_reaching_late / total_assigned_runs` and median turn count of runs reaching vs. finishing before the late threshold.
3. **Treat conditional late-turn comparisons as descriptive only**: use them to inspect mechanisms (e.g., whether late compliance drops in `T1-upfront` relative to `T2-trigger`), never as standalone causal proof of a treatment effect.

### Decision Criteria (Claim 1)

Using task-clustered 95% confidence intervals (Section 4):

- **Timing effect supported**: (`T2-trigger` or `T3-upfront-plus-trigger`) beats `T4-yoked-reminder` by $\ge +5.0$ percentage points on primary task pass rate with 95% CI $> 0$ (or shows $\ge +10.0$ pp higher within-window recovery rate at matched opportunities alongside non-inferior task pass rate and lower or equal cost per pass).
- **Repetition / prompt effect only (timing not supported)**: `T2-trigger` beats `T0-none`, but `T2-trigger` vs. `T4-yoked-reminder` is within $\pm 5.0$ pp with 95% CI wholly inside $[-5.0, +5.0]$ pp (or `T1-upfront` matches `T2-trigger` and `T3-upfront-plus-trigger` at lower cost/higher cache hit share).
- **Live facts drive the effect**: In Sub-Study 1B, `T2-live-facts` beats `T2-trigger` by $\ge +5.0$ pp (95% CI $> 0$) while `T2-trigger` does not beat `T0-none`.
- **Not enough runs**: See Section 4.6.

---

## 3. Claim 2: Product vs. Frontier ("Does the product deliver frontier-quality work for less?")

### Hypothesis

An affordable model running Pi Modulator's default pack delivers task quality within a prespecified non-inferiority margin of a named frontier model while costing meaningfully less per passing task (including failed attempts, review, repair, and retries).

### Experimental Design (4 Arms)

All arms execute the **exact same held-out tasks**, with the **same enabled tools** and the **same outer per-task wall-clock timeout and spend ceiling**.

| Arm ID | Model | Modulator Configuration | Purpose |
| --- | --- | --- | --- |
| `P0-stock` | Affordable model (pinned) | Stock Pi (no modulator pack, no `Review`) | Unassisted affordable baseline. |
| `P1-rules-only` *(mandatory ablation)* | Affordable model (pinned) | Default pack **in-session rules only** (`Review` explicitly disabled), same outer budget | Isolates the value of in-session modulation without a second review/repair session. |
| `P2-default-product` | Affordable model (pinned) | Full default pack (in-session rules + `Review` + bounded repair if enabled in default pack), same outer budget | Full product workflow as shipped to users. |
| `P3-frontier-ref` | Named frontier reference model (pinned `provider/model` + thinking level) | Stock Pi (no modulator pack, no `Review`), same tools and outer budget | Frontier quality and cost benchmark. |

> **Reference-absence rule:** If `P3-frontier-ref` is omitted from a run, **no frontier-parity or cost-vs-frontier claim is permitted**. The evaluation is strictly limited to comparing `P1-rules-only` and `P2-default-product` against `P0-stock`.

### Full-Workflow Scoring Rules

1. **Same outer budget**: Every phase of `P2-default-product` (build + fresh-context review + repair + verification retries) is charged against the **exact same outer wall-clock ceiling (`T_max`) and spend cap (`C_max`)** given to `P0-stock`, `P1-rules-only`, and `P3-frontier-ref`.
2. **All failures count**: Timeouts, budget-cap stops, unfinished builds, refusal-loop exhaustions, and repair passes that break previously passing tests all score `pass = false` (`0`). Their full API cost and wall time remain in the cost numerator.
3. **No post-hoc phase cherry-picking**: Never score `P2-default-product` on its pre-review snapshot if repair regressed the tree, and never exclude a review pass's spend when it returned `pass` with zero findings.
4. **Infrastructure errors**: Defined strictly as harness/provider transport faults (`429`, `502`/`503`/`529`, `ECONNRESET`, `ETIMEDOUT`, `socket hang up`, non-timeout host crashes) — **never** agent wall-clock timeouts (`SIGTERM` from `T_max`), context overflows, or syntax/logic failures. Infra errors may be retried at most once per `(task, arm, repeat)` under the same seed; report raw infra-error counts per arm. If a run still fails with an unrecovered infra error after its single retry, keep it in the primary intention-to-treat count (`pass = 0`, incurred spend retained) and publish a paired sensitivity check excluding unrecovered infra errors. If unrecovered infra errors exceed `5%` of assigned runs in any arm or differ by `> 2.0` percentage points between any two arms, flag the study as degraded (`Not enough runs`) before interpreting verdicts.

### Decision Criteria (Claim 2)

To claim **"frontier-quality work for less"**, `P2-default-product` must satisfy **all three** pre-registered gates simultaneously using task-clustered 95% CIs:

| Gate | Comparison | Required Threshold |
| --- | --- | --- |
| **1. Beats stock** | `P2-default-product` vs. `P0-stock` | Point estimate $\hat{\Delta}_{\text{pass}} \ge +5.0$ pp **and** 95% CI lower bound $> 0$. |
| **2. Within frontier margin** | `P2-default-product` vs. `P3-frontier-ref` | 95% CI lower bound of $(\hat{P}_{P2} - \hat{P}_{P3}) \ge -\delta_{\text{NI}}$ where $\delta_{\text{NI}} = 5.0$ pp. |
| **3. Lower cost per passing task** | `P2-default-product` vs. `P3-frontier-ref` | 95% CI upper bound of $(\text{CPP}_{P2} / \text{CPP}_{P3}) \le 0.70$ (at least 30% lower cost per passing task, including all failed attempts). |

Additionally, evaluate the **`P1-rules-only` ablation** transparently:
- Report `P1-rules-only` vs. `P0-stock` and `P2-default-product` vs. `P1-rules-only` on both pass rate and cost per pass.
- Do not make fresh-context `Review` a default-on phase unless `P2-default-product` beats `P1-rules-only` on pass rate (95% CI $> 0$) without degrading cost per passing task beyond the pre-registered ceiling.

---

## 4. Statistical Definitions, Uncertainty, Sample Size, and Stopping Rules

### 4.1 Core Estimands

Let $i \in \{1, \dots, M\}$ index independent held-out tasks, $r \in \{1, \dots, R\}$ index repeats, and $a$ index an experimental arm. Let $y_{i,a,r} \in \{0, 1\}$ be the blind binary pass indicator and $c_{i,a,r} \ge 0$ be total USD spend for run $(i, a, r)$ across all phases and retries.

- **Task-level pass rate**:
  $$\hat{p}_{i,a} = \frac{1}{R} \sum_{r=1}^{R} y_{i,a,r}$$
- **Arm pass rate (equal weight per task)**:
  $$\hat{P}_a = \frac{1}{M} \sum_{i=1}^{M} \hat{p}_{i,a}$$
- **Paired arm difference**:
  $$\hat{\Delta}_{A-B} = \frac{1}{M} \sum_{i=1}^{M} \left(\hat{p}_{i,A} - \hat{p}_{i,B}\right)$$
- **Cost per passing task (including all failed attempts)**:
  $$\text{CPP}_a = \frac{\sum_{i=1}^{M} \sum_{r=1}^{R} c_{i,a,r}}{\sum_{i=1}^{M} \sum_{r=1}^{R} y_{i,a,r}}$$
  If $\sum_{i,r} y_{i,a,r} = 0$, $\text{CPP}_a = \infty$. Also report mean cost per assigned run $\bar{C}_a = \frac{1}{MR}\sum_{i,r} c_{i,a,r}$, median wall-clock seconds, and task passes gained vs. lost (count of tasks where $\hat{p}_{i,A} > \hat{p}_{i,B}$ vs. $\hat{p}_{i,A} < \hat{p}_{i,B}$).

### 4.2 Randomization & Interleaving

Execute runs in interleaved blocks by repeat $r = 1 \dots R$ and task $i = 1 \dots M$:
- Within each `(task i, repeat r)` cell, shuffle arm execution order using a pre-committed PRNG seed (except where `T4-yoked-reminder` requires `T2-trigger`'s realized delivery schedule within the same repeat block, in which case `T2-trigger` runs before `T4-yoked-reminder` while all remaining arms are randomly interleaved around them).
- Interleaving prevents provider latency shifts, silent model updates, or rate-limit windows from landing disproportionately on one arm.

### 4.3 Task-Clustered Uncertainty

Repeated runs on the same task share repository structure, prompt difficulty, and edge cases; treating $M \times R$ runs as independent Bernoulli trials dramatically understates uncertainty.

Compute 95% confidence intervals via **non-parametric task-clustered bootstrap** ($B = 10{,}000$ resamples, fixed RNG seed):
1. In each bootstrap replicate $b$, sample $M$ tasks with replacement from $\{1, \dots, M\}$.
2. Retain **all $R$ repeats and all arms** belonging to each sampled task (preserving within-task correlation and arm pairing).
3. Compute $\hat{\Delta}^{(b)}_{A-B}$, $\text{CPP}^{(b)}_a$, and $\text{CPP}^{(b)}_A / \text{CPP}^{(b)}_B$ on the resampled task set.
4. Report the 2.5th and 97.5th percentiles (BCa or percentile; state which is used and keep it fixed — default: percentile bootstrap for transparency and stability at $M \ge 20$, alongside paired task-level $t$-interval as a sensitivity check).
5. If any bootstrap replicate yields zero passes in the denominator of $\text{CPP}_a$, report the upper bound of $\text{CPP}_a$ as $\infty$ (do not drop zero-pass replicates).

### 4.4 Sample Size & Power Planning

Because uncertainty is clustered at the **task** level, the standard error of $\hat{\Delta}_{A-B}$ scales with $\sigma_d / \sqrt{M}$, where $\sigma_d = \text{SD}(\hat{p}_{i,A} - \hat{p}_{i,B})$ across tasks. Adding repeats $R$ reduces within-task variance (diminishing returns beyond $R = 3$), whereas adding independent tasks $M$ shrinks cross-task variance directly.

Approximate 95% CI half-width ($\approx 1.96 \cdot \sigma_d / \sqrt{M}$) and 80%-power minimum detectable effect ($\text{MDE}_{80\%} \approx 2.8 \cdot \sigma_d / \sqrt{M}$) across planning scenarios (assuming $R = 3$ repeats per task):

| Independent Tasks ($M$) | Total Runs per Arm ($M \times 3$) | Half-Width ($\sigma_d = 0.20$) | Half-Width ($\sigma_d = 0.30$) | $\text{MDE}_{80\%}$ ($\sigma_d = 0.25$) | Suitable Scope |
| ---: | ---: | ---: | ---: | ---: | --- |
| 10 | 30 | $\pm 12.4$ pp | $\pm 18.6$ pp | 22.1 pp | Smoke / screening only; almost always `"not enough runs"` for a 5 pp margin. |
| 20 | 60 | $\pm 8.8$ pp | $\pm 13.1$ pp | 15.7 pp | Minimum viable Step 5 comparison for moderate-to-large gains ($\ge 12\text{–}15$ pp). |
| 30 | 90 | $\pm 7.2$ pp | $\pm 10.7$ pp | 12.8 pp | Recommended Step 5 target across $\ge 2$ held-out repositories. |
| 50 | 150 | $\pm 5.5$ pp | $\pm 8.3$ pp | 9.9 pp | Required for tight non-inferiority ($\delta_{\text{NI}} = 5.0$ pp) when $\sigma_d \le 0.20$. |

**Practical guidance**:
- Prefer $M = 30, R = 3$ over $M = 10, R = 9$ for the same total run budget ($90$ runs/arm).
- For Claim 2 frontier non-inferiority ($\delta_{\text{NI}} = 5.0$ pp), plan $M \ge 30$ independent tasks across at least 2 held-out repositories; if budget only covers $M = 15\text{–}20$, expect non-inferiority to return `"not enough runs"` unless `P2-default-product` actually outperforms `P3-frontier-ref` by several points.

### 4.5 Stopping Rules

1. **No early stopping for efficacy**: Run the full pre-registered $(M, R)$ schedule before making a positive claim. Peeking at intermediate results and stopping when a CI temporarily crosses zero inflates false positives and violates this protocol.
2. **Pre-registered harm / futility circuit breaker** (evaluated once at the 50% task milestone, $M/2$ completed tasks):
   - Stop an experimental arm early **only** if:
     - **Clear harm**: The upper bound of the **99% task-clustered CI** for $\hat{\Delta}_{\text{arm} - \text{stock}}$ is $< 0$, **or**
     - **Spend runaway**: Mean cost per assigned run exceeds $2.0\times$ the pre-registered per-run budget estimate.
3. **Harness or grader fault stop**: Stop immediately if a verified harness bug, tool mismatch, or grader bug affects runs. Fix the defect, log it publicly, invalidate affected runs, and restart cleanly.
4. **Hard budget stop**: If an external funding cap stops execution before $(M, R)$ completes, freeze immediately, include all completed repeat blocks without cherry-picking tasks, and apply the Section 4.6 verdict rules to the completed data.

### 4.6 Verdict Table and `"Not Enough Runs"` Criteria

Every primary comparison MUST emit one of four explicit verdicts — never round an ambiguous interval up to a win or down to equivalence.

| Verdict | Exact Condition (95% Task-Clustered CI for $\hat{\Delta}$) | Action |
| --- | --- | --- |
| **Supported / Pass** | Meets every required gate for the claim (e.g., CI lower bound $> 0$ and point estimate $\ge$ practical margin; for Claim 2, all three gates pass). | Publish claim with full CIs, cost per pass, and limitations. |
| **Harm / Inferior** | CI upper bound $< 0$ (for superiority), OR CI upper bound $< -\delta_{\text{NI}}$ (for non-inferiority), OR cost-per-pass ratio CI lower bound $> 1.0$ when claiming cost reduction. | Reject or retire the rule/pack configuration; publish the negative result. |
| **No Practical Benefit (Retire)** | Entire 95% CI lies strictly below the practical benefit margin (e.g., upper bound $< +5.0$ pp for a superiority claim) with adequate precision (CI half-width $\le 5.0$ pp). | Retire the intervention — even if the true effect is slightly above zero, it is too small to justify complexity/cost. |
| **Not enough runs** | **Any** of: (a) 95% CI straddles both the null/inferiority threshold and the practical benefit margin (cannot distinguish useful benefit from null/harm), (b) completed tasks $M_{\text{completed}} < 10$, or (c) unresolved infra-error imbalance (`> 5%` in any arm or `> 2.0` pp arm gap). | Report `"not enough runs"` explicitly; state the achieved CI width and the additional tasks $M$ required to resolve the interval. Do not claim benefit or equivalence. |
