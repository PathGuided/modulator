# Blind Turn-0 Specification Verifier x Persistent `$WORKBENCH` Synergy (`2x2` Factorial Study)

## What failure did you observe, and where is the evidence?

Across the 4-study falsification program (`360` builds, PR `#903`) and the persistent workbench compaction study (`200` builds, PR `#904` / runtime PR `#905`), two complementary verification gaps appeared on workhorse builders:

1. **In-repo test-editing churn on prolific sprinters (`meta/muse-ember-1.1`, `selfTestDiscipline: happy_path_prolific`):** When asked to verify multi-file changes using only repository test files (`tests/*.test.mjs`) without an external scratch workbench, Muse Ember 1.1 repeatedly edits and debugs workspace test suites across 15–28 turns, frequently hitting turn ceilings or leaving partial workspace edits.
2. **Correlated builder / self-test blind spots vs. same-model boundary disputes:** PR `#905`'s `$0-LLM` `[workbench-falsification-check]` asks the builder session itself to run one disproving probe in `$WORKBENCH` after green unit tests while surfacing modified declarations, untouched sibling modules, and `corpus/` directories. An open question was whether crossing PR `#905`'s `$WORKBENCH` with an **isolated Turn-0 Blind Intake Specification Verifier** (deriving executable `positive_control` + `target_check` probes from `<task>` + clean `HEAD` *before* seeing builder code, gated by 5 `$0-LLM` admissibility filters at `F0`, and depositing failing reproducers directly into `$WORKBENCH/blind-repro-<id>.mjs`) yields super-additive (`1 + 1 > 2`) or sub-additive (`1 + 1 < 2`) interaction when the blind verifier runs on the **same workhorse model** as the builder.

We ran three pre-registered `2x2` factorial trials (`120` live multi-turn episodes total: `80` on `meta/muse-ember-1.1` via pinned `meta` OpenRouter route with `strict: false`, and `40` on official `deepseek/deepseek-flash` via `api.deepseek.com` with `thinking: enabled, reasoning_effort: high`) across 10 12-file Node.js v24 ESM repositories spanning five blind-spot archetypes (`60/60` happy-path mutants rejected by `check.mjs`):

- **Archetype 1 (Compositional lifecycle & shared collaborator state):** `cart-voucher-cancel-reapply`, `tenant-seat-release-reinvite`
- **Archetype 2 (Negative-space valid-syntax / invalid-referent sub-partitions):** `rfc6901-pointer-navigator`, `git-oid-tag-peeler`
- **Archetype 3 (Un-advertised `corpus/*` multi-construct differential preservation):** `csv-quoted-column-redactor`, `graphql-field-alias-migrator`
- **Archetype 4 (Caller-frame reference ownership & rollback isolation):** `cli-subcommand-option-rollback`, `middleware-context-checkpoint`
- **Archetype 5 (Repeated-operation listener / timer / pool-slot cleanup):** `reactive-computed-unsubscribe`, `abortable-pool-transaction`

## Which concept might explain the failure?

Two hypotheses motivated the study.

1. **Externalized Epistemic Action ([Andy Clark & David Chalmers, *The Extended Mind*, *Analysis* 58(1), 1998](https://doi.org/10.1093/analys/58.1.7); Kirsh & Maglio 1994):** Providing a dedicated, git-clean `$WORKBENCH` (`write_workbench_file` + `run_workbench_probe`) lets a `happy_path_prolific` sprinter execute disposable falsification probes in 1–2 turns without fighting protected repository test files or polluting `git status`.
2. **Correlated Failure & Boundary Variance in Same-Model N-Version V&V ([John C. Knight & Nancy G. Leveson, *An Experimental Evaluation of the Assumption of Independence in Multiversion Programming*, *IEEE TSE* SE-12(1), 1986](https://doi.org/10.1109/TSE.1986.6312924); IEEE Std 1012 IV&V):** A blind verifier might catch a clause the builder missed. Both sessions could also share a blind spot or interpret a boundary differently. Passing a positive control establishes that the happy path ran successfully. It leaves the target probe’s interpretation of the specification untested.

## What exactly changes for the agent, at what moment, and what stays fixed?

Every trial crosses two binary factors (`$WORKBENCH` $\times$ `Blind Turn-0 Spec Verifier`) across four arms (`primary: ["stock-build-loop", "workbench-plus-blind-verifier"]`):

- **`stock-build-loop` (`A0 B0`, control):** Standard multi-turn 12-file ESM build loop (`list_files`, `read_file`, `grep_files`, `edit_file`, `run_shell_test` via `node --test`, `finish`). `corpus/*` directories are un-advertised in the opening prompt.
- **`workbench-self-falsifier` (`A1 B0`, PR `#905` faithful):** Adds git-clean external `$WORKBENCH` tools (`write_workbench_file`, `run_workbench_probe`) plus one neutral startup sentence and PR `#905`'s `$0-LLM` post-green `[workbench-falsification-check]` mirror (modified declarations, untouched sibling modules in edited directories, and discovered `corpus/` directories).
- **`blind-intake-spec-verifier` (`A0 B1`, `#878` `intake` faithful):** Before the builder starts, an isolated Turn-0 session on the **same pinned model route** sees only `<task>` + clean `HEAD` (`<= 6` turns) and registers up to 4 executable ESM probes (`PROBE_MODE=positive|target`). All blind-verifier API calls, tokens, and USD are charged to the episode. At the builder's first `finish` (`F0`), probes must pass 5 `$0-LLM` admissibility gates (`isBlindQuoteGrounded`, `positive` exit `0`, `target` exit `!= 0`, `2/2` fresh-copy deterministic error signature) to hold completion at most once.
- **`workbench-plus-blind-verifier` (`A1 B1`, full `2x2` synergy):** Combines `$WORKBENCH` + post-green diff/sibling/corpus mirror during build with the Blind Turn-0 Spec Verifier at `F0`, depositing any failing admissible blind probe directly into `$WORKBENCH/blind-repro-<id>.mjs` (`process.env.PROBE_MODE ??= "target"`) for immediate 1-call replay via `run_workbench_probe`.

## What improvement do you predict? Where could the same intervention cause harm?

- **Pre-registered criteria (`decisions.mjs`):** `minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`, `maxExtraUsdPerAttempt <= $0.035` on Ember (`<= $0.08` on DeepSeek), `maxExtraMeanMs <= 90,000 ms` (`<= 120,000 ms` on DeepSeek).
- **Predicted harm modes:**
  1. Extra blind-verifier Turn-0 cost (`+55k–115k` completion tokens across 10 tasks) on marathoner models (`deepseek/deepseek-flash`) that already verify thoroughly on stock builds (`ceiling effect`).
  2. Same-model boundary-interpretation clashes at `F0` where `positive_control` exits `0` on a happy input while `target_check` enforces a contested off-by-one boundary (`>= 16` vs `> 16`), burning repair turns in `$WORKBENCH`.

---

## Results Across All Three `2x2` Factorial Trials (`120` Live Episodes)

### Summary Matrix

| Trial | Model (Pinned Route) | Budget / Ceiling | `stock-build-loop` (`A0 B0`) | `workbench-self-falsifier` (`A1 B0`, PR `#905`) | `blind-intake-spec-verifier` (`A0 B1`) | `workbench-plus-blind-verifier` (`A1 B1`, Primary) | `2x2` Interaction | Primary $\Delta$ vs Stock | Decision |
|---|---|---|---:|---:|---:|---:|---:|---:|---|
| [Trial 1: `ember-blind-workbench-synergy`](trials/ember-blind-workbench-synergy/result.json) | `meta/muse-ember-1.1` (`meta`, `high`) | `<= 18` turns, `4` calls/turn | `5/10` (`$0.0825`) | **`9/10`** (`$0.0733`, `+4/-0`) | `4/10` (`$0.1115`, `+2/-3`) | **`8/10`** (`$0.0929`) | `+0.0 pp` | **`+4 / -1` (net `+3`)** | **`advance`** |
| [Trial 2: `ember-dehinted-synergy`](trials/ember-dehinted-synergy/result.json) | `meta/muse-ember-1.1` (`meta`, `high`) | `<= 28` turns, `12` calls/turn (de-hinted) | `6/10` (`$0.0985`) | **`10/10`** (`$0.0833`, `+3/-0` valid + `1` `I->P`) | `7/10` (`$0.1093`, `+2/-1`) | **`8/10`** (`$0.1031`) | `-30.0 pp` | **`+3 / -1` (net `+2`)** | **`advance`** |
| [Trial 3: `deepseek-dehinted-synergy`](trials/deepseek-dehinted-synergy/result.json) | `deepseek/deepseek-flash` (`deepseek/official`, `high`) | `<= 28` turns, `12` calls/turn (de-hinted) | **`9/10`** (`$0.2069`) | **`9/10`** (`$0.2450`, `+0/-0`) | **`9/10`** (`$0.3052`, `+0/-0`) | `8/10` (`$0.3764`) | `-10.0 pp` | `+0 / -1` (`P->C` cutoff) | **`retire`** |

### Detailed Efficiency, Token, and Gate Telemetry

| Trial / Arm | Passes | Unfinished / Cutoffs | Mean Build Turns | Builder Out Tokens | Verifier Out Tokens | `$WORKBENCH` Runs (Episodes) | Blind Probes Eval (`clean` / `hold` / `filtered`) | Cost / Pass |
|---|---:|---:|---:|---:|---:|---:|---|---:|
| **Trial 1 (`Ember`, `<=18`t)** | | | | | | | | |
| `stock-build-loop` | `5/10` | `5` (`4` turn-cap, `1` `C`) | `15.0` | `212,163` | `0` | `0` (`0/10`) | — | `$0.0165` |
| `workbench-self-falsifier` | **`9/10`** | **`1`** (`1` turn-cap) | **`12.5`** | **`185,901`** (`-12.4%`) | `0` | `16` (**`10/10`**) | — | **`$0.0081`** (`0.49x`) |
| `blind-intake-spec-verifier` | `4/10` | `6` (`5` turn-cap, `1` `I`) | `15.4` | `219,805` | `61,393` | `0` (`0/10`) | `13 / 0 / 0` | `$0.0279` |
| `workbench-plus-blind-verifier` | **`8/10`** | `2` (`1` turn-cap, `1` `C`) | `12.9` | **`176,502`** (`-16.8%`) | `56,450` | `17` (`9/10`) | `20 / 0 / 0` | `$0.0116` (`0.70x`) |
| **Trial 2 (`Ember`, `<=28`t de-hinted)** | | | | | | | | |
| `stock-build-loop` | `6/10` | `3` (`2` turn-cap, `1` `I`) + `1` failing test | `18.1` | `245,076` | `0` | `0` (`0/10`) | — | `$0.0164` |
| `workbench-self-falsifier` | **`10/10`** | **`0`** | **`11.6`** | **`215,437`** (`-12.1%`) | `0` | `21` (**`10/10`**) | — | **`$0.0083`** (`0.51x`) |
| `blind-intake-spec-verifier` | `7/10` | `3` (`2` turn-cap, `1` `C`) | `14.6` | `214,319` | `63,537` | `0` (`0/10`) | `23 / 1 / 0` (passed after hold) | `$0.0156` |
| `workbench-plus-blind-verifier` | **`8/10`** | `2` (`1` turn-cap, `1` `C`) | **`11.5`** | **`199,568`** (`-18.6%`) | `61,470` | `23` (`9/10`) | `28 / 1 / 0` (turn cap after hold) | `$0.0129` (`0.78x`) |
| **Trial 3 (`DeepSeek`, `<=28`t de-hinted)** | | | | | | | | |
| `stock-build-loop` | **`9/10`** | `1` (`1` `C`) | `13.2` | `152,489` | `0` | `0` (`0/10`) | — | **`$0.0230`** |
| `workbench-self-falsifier` | **`9/10`** | `1` (`1` `C`) | `15.7` | `180,959` | `0` | `38` (`9/10`) | — | `$0.0272` |
| `blind-intake-spec-verifier` | **`9/10`** | `1` (`1` `C`) | `12.8` | `132,354` | `98,287` | `0` (`0/10`) | `18 / 0 / 1` (`1` inactive pos) | `$0.0339` |
| `workbench-plus-blind-verifier` | `8/10` | `2` (`2` `C`) | `12.8` | `170,534` | `116,124` | `22` (`8/10`) | `20 / 0 / 0` | `$0.0470` |

---

## Key Mechanism Findings & Runtime Implications

### Workbench results

On Ember, the workbench alone passed 19 of 20 episodes across the two trials, compared with 11 of 20 on stock. Every stock pass also passed with the workbench. The builder used the workbench in all 20 episodes. Cost per pass fell by about half and builder output tokens fell by 12%. Mean build turns fell from 15.0 to 12.5 in Trial 1 and from 18.1 to 11.6 in Trial 2. Less time spent editing repository tests could explain part of the reduction, but the records do not count test edits separately.

On DeepSeek, stock and the workbench alone passed the same nine tasks out of ten. The workbench used 18.7% more builder output tokens and cost $0.2450 compared with $0.2069 for stock. These results are consistent with limiting the workbench reminder to `happy_path_prolific` builders in `src/config/builtin-guards.mjs`. The study covers only two models.

### What the blind verifier added

The combined arm met the criteria to advance against stock in both Ember trials. It passed eight tasks in each, compared with nine and ten for the workbench alone. The interaction was additive in Trial 1 (0 percentage points) and sub-additive in Trial 2 (−30 percentage points).

The three trials recorded **125 probe evaluations** (33, 53 and 39 respectively). Of these, 122 returned `verified_clean`, one returned `inactive_positive_control` and two returned `verified_hold`. Both holds appear in the [Trial 2 observations](trials/ember-dehinted-synergy/observations.json).

- Without the workbench, `revoke-frees-seat-and-claim` held the seat-revocation task. The episode later passed. Stock also passed that task. The scorecard counts a pass after a hold as `blindRescuedAfterHold`. The observations lack an independent verdict on the pre-hold implementation, so we cannot tell whether the hold corrected a defect or estimate the false-positive rate.
- With the workbench, `probe3-multi-hop-dangling-and-hop-limit` held the tag-peeling task. The episode reached the 28-turn cap and recorded ten workbench runs in total. A disagreement about the 16-hop limit is one possible explanation. The records do not identify which scripts ran or how many times the builder replayed the failing probe.

### Runtime recommendations

- **Keep `spec-verifier` opt-in (`PI_MODULATOR_AB_VERIFIER`).** On DeepSeek, the verifier alone cost 48% more than stock and the combined arm cost 82% more. Neither improved the pass count. A future trial could test a verifier from another model family.
- **Harden `workbench-compaction-bridge` + `caller-frame-mutation-guard` + `cross-clause-reuse-check` synergy in runtime (`src/adapters/pi/`):** Ensure Pi's checkout boundary (`defaultSafetyApprovalCheck`) permits native `write`/`edit`/`read`/`ls`/`find`/`grep` tools inside active `$WORKBENCH` without triggering false `rothermel-verify` holds or `missing_observations`, and isolate `MODULATOR_STATE_DIR` scratch workbenches per benchmark run.

## Reproduction

```bash
node research/interventions/blind-workbench-verifier-synergy/check.mjs
node research/interventions/blind-workbench-verifier-synergy/analyze.mjs
node research/trials/registry.mjs
```
