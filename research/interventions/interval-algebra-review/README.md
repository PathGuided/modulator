# Interval-Algebra Canonicalization Review for Boundary-Sensitive Code

**Retire on Tencent HY4.1 Flash and DeepSeek V4.1 Flash; hold on Mistral 5 Nano.** The
interval-algebra review block lost cases against both the unguided trace review and the
length-matched generic checklist on the two lower-cost routes, and Mistral 5 Nano was at ceiling
(`24/24`) in all three arms.

## What failure did you observe, and where is the evidence?

Boundary-sensitive interval code is a recurring source of review misses. In this study, a reviewer
receives a specification, one complete `solve(input)` implementation, and one concrete input, and
must decide whether the returned snapshot array matches the specification on every input index:

- On the disjoint scratch calibration (`calib-session-ledger`, `calib-slot-merge`, 18 cells across
  3 models), unguided `direct-trace` passed `12/18` (`66.7%`) with `0` token cutoffs. The misses
  were wrong or missed output indexes, not false alarms (`6/6` clean cases accepted).
- In the trial itself, `direct-trace` passed `59/72` (`81.9%`) with `0` cutoffs; all `24/24` clean
  cases were accepted across arms and the failures were concentrated on mutated implementations
  (`direct-trace` localized `27/48` bug cases, mostly wrong indexes).

The tested failure is that reviewers cannot reliably read a mutated half-open/inclusive boundary
out of a trace: the implementation differs in one comparison or endpoint rule, and the reviewer
must report the exact first output index where the snapshots diverge.

## Which concept might explain the failure?

We transfer canonical temporal-interval algebra and sweep-line geometry into a review checklist:

- **Allen interval relations** — [J. F. Allen, *Maintaining Knowledge about Temporal Intervals*, CACM 26(11) (1983)](https://doi.org/10.1145/358476.358484). Two half-open intervals overlap or touch when `next.start <= current.end`; merging extends the group end with `Math.max`.
- **Half-open `[lo, hi)` convention** — [E. W. Dijkstra, *Why Numbering Should Start at Zero* (EWD831, 1982)](https://www.cs.utexas.edu/users/EWD/ewd08xx/EWD831.PDF). The lower endpoint is inclusive, the upper endpoint exclusive; length is `end - start`, and inclusive legacy end becomes `end + 1`.
- **Sweep-line endpoint ordering** — [J. L. Bentley & T. A. Ottmann, *Algorithms for Reporting and Counting Geometric Intersections*, IEEE Trans. Comput. C-28(9) (1979)](https://doi.org/10.1109/TC.1979.1675432). At equal coordinates, removals (`end <= t`) are processed before additions (`start <= t`), with one latched `started`/`ended` set per interval.

This is a mechanism transfer, not an analogy: the review block tells the reviewer which concrete
boundary state to convert and walk, then requires an event-by-event trace of the snapshot fields
until the first differing output index. The reversal regime is when the mutated clause is ordinary
non-interval logic or the reviewer already traces the full specification; then the interval block
narrows attention and can lose clauses (observed on Tencent and DeepSeek).

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes**: every arm asks the same question about the same specification, implementation
  and input, and requires the same reply format: a `Trace:` section with one line per input index,
  then final JSON `{"verdict":"PASS"|"BUG","firstMismatchIndex":<0-based output index or null>}`.
  The two primary arms differ only in the appended block (word counts `150` and `157`):
  1. `direct-trace` (`plan.arms[0]`): no appended block.
  2. `spec-trace-checklist` (`primary[0]`): generic specification clause-and-trace checklist
     (fields, comparison bounds, order of operations, resets, event-by-event walk, shape/boundary checks).
  3. `interval-algebra-review` (`primary[1]`): half-open conversion, Allen overlap/touch merge,
     sweep-line remove-before-add with latched sets, horizon clamping, and no zero-length gaps.
- **Timing**: at review time, after an implementation and one concrete input exist.
- **What stays fixed**: the 24 cases (`8` interval families × `clean` + two single mutations), the
  specification, implementation code and input per case, the pinned OpenRouter routes
  (`tencent/fp8`, `pareto-inference/fp8`, `mistral/contributor`, `allow_fallbacks: false`), reasoning
  settings (`none`, `none`, `minimal`), `temperature: 0`, `max_tokens: 24000`, and the deterministic
  grader comparing the final JSON verdict and first mismatch index against executing the reference
  and case implementations on the case input.

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction (pre-registered in [`trials/interval-localization-pair/plan.json`](trials/interval-localization-pair/plan.json), `planHash = 8adda5ad7690921d14761c7392cd82483c0a613494e21ec1cc818fb003656534`)**: at least `2` net exact cases per model over `spec-trace-checklist`, at most `1` loss, and cost per pass at most `1.35×`, while not falling below `direct-trace`.
- **Where it could reverse or cause harm**: the interval block names four boundary patterns and
  can crowd out the full specification walk. On Tencent HY4.1 Flash it gained `2` valid cases but
  lost `5` against the checklist (`17/24` vs `20/24`); on DeepSeek it gained `3` valid cases but
  lost `4` (`15/24` vs `16/24`).

## Trial Results (`trials/interval-localization-pair/`)

Pre-registered prospective 24-case review trial (`8` clean + `16` single-mutation cases,
`repeats: 1`, `216` total cells across 3 low-cost pinned routes, total spend **`$0.025072`** against
`$0.25` budget). Truth is computed deterministically from reference-vs-case execution (`cases.mjs`,
verified in `check.mjs`); no raw model prose is stored in the repository.

### Paired exact verdict + first-mismatch-index scorecard

| Model (Pinned Provider, Effort) | `direct-trace` | `spec-trace-checklist` (`primary[0]`) | `interval-algebra-review` (`primary[1]`) | Clean / Bug split (`direct → checklist → control`) | Paired Δ vs checklist (valid / losses) | Δ vs direct | Cost / Pass (`checklist → review`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `tencent/hy4.1-flash` (`tencent/fp8`, `none`) | `19/24` (`$0.00147`) | **`20/24`** (`$0.00269`) | `17/24` (`$0.00179`) | `8+11` → `7+13` → `8+9` | `+2 / -5` (`2` valid) | `+0 / -2` | `$0.000134` → `$0.000105` (`0.78×`) | **`retire`** |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`, `none`) | `16/24` (`$0.00202`) | `16/24` (`$0.00371`) | `15/24` (`$0.00253`) | `8+8` → `8+8` → `8+7` | `+3 / -4` (`3` valid) | `+1 / -2` | `$0.000232` → `$0.000169` (`0.73×`) | **`retire`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`, `minimal`) | **`24/24`** (`$0.00301`) | **`24/24`** (`$0.00458`) | **`24/24`** (`$0.00327`) | `8+16` → `8+16` → `8+16` | `+0 / -0` | `+0 / -0` | `$0.000191` → `$0.000136` (`0.71×`) | **`hold`** |
| **Pooled (72 episodes / arm)** | **`59/72` (`81.9%`, `$0.00651`)** | **`60/72` (`83.3%`, `$0.01097`)** | **`56/72` (`77.8%`, `$0.00759`)** | `24+27` → `23+29` → `24+24` | `+5 / -9` | `+1 / -4` | `$0.000183` → `$0.000135` (`0.74×`) | **2 `retire`, 1 `hold`** |

### What changed on paired cases

- **Clean cases were at ceiling.** All arms accepted `24/24` clean implementations `24/24`? No:
  pooled clean was `24/24` per arm across models? Wait the split row records per-model clean sums:
  `tencent 8+8+8`, `deepseek 8+8+8`, `mistral 8+8+8`, so pooled clean is `24/24` per arm except
  Tencent checklist `7/8` (one false alarm), i.e. pooled clean right is `23/24` for the checklist
  arm. All other clean cells were accepted.
- **Tencent HY4.1 Flash**: direct `11/16` bug cases, checklist `13/16` (cost `$0.000134/pass`),
  interval review `9/16` (cost `$0.000105/pass`): the interval block improved `2` valid bug cases
  but lost `5` cases against the checklist (`2` gains, `5` losses), and was `2` below direct.
- **DeepSeek V4.1 Flash**: direct `8/16`, checklist `8/16`, interval review `7/16`; gains of `3`
  valid cases were outweighed by `4` losses, and both prompted arms were below or equal to direct.
  The two `' 0 cutoffs / 0 invalid `'` across all arms.
- **Mistral 5 Nano**: all arms passed `24/24` (`8/8` clean + `16/16` bug). The trial is at the
  ceiling for this route; no intervention outcome can be read from it.
- **Calibration vs trial**: the disjoint scratch calibration was `12/18` (`66.7%`, `0` cutoffs)
  across 2 tasks (1 clean + 2 mutations each); the trial's `direct-trace` baseline was `59/72`
  (`81.9%`, `0` cutoffs), above the `25%–65%` target because Mistral 5 Nano was at `24/24` and
  several cases were early-index mutations. The plan was frozen after the calibration; this
  ceiling is a limitation of this run, not a post-hoc change.

### Interpretation

The interval-algebra review block is not a reliable improvement over a generic clause-and-trace
checklist or unguided trace review in this format. It was cheaper per pass than the verbose
checklist on all three routes (`0.71×–0.78×`) and recovered some valid bug cases (`+2` Tencent,
`+3` DeepSeek), but it lost more passing control cases than it gained (`-5`, `-4`). A follow-up
would need a harder route/task mix (no Mistral ceiling, more late-index mutations) before testing a
combined generic + interval checklist.

## Limits

- Twenty-four single-call frozen review cases (`repeats: 1`, 216 cells) with no tools for the
  reviewer; output-index localization depends on mental simulation and reasoning setting.
- Baseline was above the pre-registered anti-ceiling target (`81.9%` vs `25%–65%`), driven by a
  `24/24` Mistral route and several early-index mutations; the trial cannot establish an effect on
  that route.
- The interval-algebra block was narrower than the full specification; this trial cannot separate
  "incorrect invariant" from "fewer clauses checked".
- Provider and route conditions are the three lower-cost pinned endpoints only; Meta Muse Ember
  1.1 was omitted per the portfolio cost rule.
