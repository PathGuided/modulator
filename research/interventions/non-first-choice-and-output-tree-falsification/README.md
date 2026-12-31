# Non-First Candidate Position & Mixed-Input Choice Falsification + Equivalent Output-Tree Diff (Study 21)

Standalone `$0` test-discriminability audit motivated by **Microbenchmark 009 (`run-2026-12-31`, `Modulator b76d882b`)** Opening & Section 1 (`Conan 2->3/6` Choice + Outside-View Generator vs `Vanilla 2` Choice Pass).

## Problem & Trace Grounding

1. **First-candidate default bias & compressed mixed-override lookup (Mechanism A):** When a chooser compresses ordinary requirement presence and outer version overrides into a single ancestor lookup and skips `override && !expanded`, an unexpanded intermediate real requirement is masked and the chooser falls back to index `0`. Tests that either test `override` alone (where index `0` is supposed to win) or place the desired candidate **first** pass even when the chooser always falls back to index `0`.
2. **Negative-leak-only generator checks vs equivalent canonical output-tree diff (Mechanism B):** Multi-file local-alias / dependency-mapping diffs often leave generator/emitter configuration keys untranslated, omitting custom files or emitting the wrong real-package file set while leaking **zero** alias strings. Negative substring checks (`assert "alias" not in output`) stay green on broken outputs; comparing the full generated output tree against an equivalent unaliased canonical control falsifies the bug immediately.

## Mechanism (`prototype/choice-and-output-falsification.mjs`)

The static audit uses code and test patterns as evidence of coverage. It makes no model calls and never blocks completion. The live runner reads the production diff and the current test files, including untracked tests. Patch replays can only inspect the supplied diff.
1. **`first_candidate_bias_and_mixed_override_choice` (Mechanism A):**
   - *Production precondition:* Modified function selects among an ordered candidate collection (`candidates`, `alternatives`, `providers`, `matches`, `versions`, `remaining`) with a positional `[0]` / `.first()` fallback while branching on `override` / `force` / `prefer` alongside consumer/requirement lookups.
   - *Test falsification check:* Looks for evidence of **both** (i) a paired `override`-only control (does not attract candidate `1`), and (ii) a mixed-provenance non-first winner case (candidate listed **second**, intermediate real consumer requires it + outer consumer overrides its version -> selects candidate `1` at the overridden version).
2. **`negative_leak_only_vs_equivalent_output_tree` (Mechanism B):**
   - *Production precondition:* Multi-file (`>= 2` production files) local-alias / rename mapping diff touching dependency/model/package interfaces.
   - *Test falsification check:* Flags test suites that only check negative alias-string absence (`not in` / `!includes`) or lack a positive output-tree / file-set equality comparison between an aliased setup and an equivalent canonical unaliased control.

## Offline Gate (`node research/interventions/non-first-choice-and-output-tree-falsification/check.mjs`)

- **Zero forbidden tokens & zero spoiler comments** asserted in `check.mjs`.
- **16 synthetic fixtures across 5 languages (Python, JS/TS, Go, Java, Rust):** `TP=8 FP=0 TN=8 FN=0` (`100.0%` precision & recall).
- **8 executable multi-file brownfield workspaces (10–12 files each, Python/Node/Go):** `6/6` broken targets (`3` Mech A + `3` Mech B) flagged live via `cwd` and fail the hidden oracle while F0 stock tests pass; `2/2` controls (`OXC/Django` AST+atomic shape; `Chi` flat hop shape) stay `100%` silent and pass the oracle.
- **39 real `009 + 006/008 + 005` replays:**
  - **Conan `TP=4 FN=0`:** Flags `Conan 009` on **both** `F0` and `Final` (both Mechanism A + Mechanism B), `Conan 006` (`p2-default-pack` + `p2-default-pack-second`), and `Conan 005`.
  - **Zero false positives (`0/35 = 0.0%` FP):** Completely silent across `OXC 009 [6/6]`, `Django 009 [6/6]`, `Chi 009 [6/6]`, `Caddy 009`, `PostgreSQL 009`, `Kubernetes 009`, `009` DeepSeek (`Jackson`, `OPA`, `Commander`, `Spring`, `MikroORM`, `Mypy`), `Meson 006 [6/6]`, `Commander 006 [6/6]`, `Jackson 006 [6/6]`, and all `005` non-target runs.

## Live Blinded Paired Trial (`trials/brownfield-blinded-choice-and-output-falsification/result.json`)

**Scope of the evidence.** The original runner passed only `git diff HEAD` to the audit. All six targets started with untracked tests, so the audit missed those tests and any new unstaged files. It could repeat a warning after a participant supplied coverage. The grader evaluated the workspace separately. The recorded scores and decisions describe that original treatment. They do not establish the effect of suppressing repeat warnings in the revised runner.

32 executable episodes (`8` brownfield workspaces × `2` arms × `2` models, `<= 2` non-blocking deliveries on passing test runs: 1-bullet counterexample pre-F0 + `$0` reviewer block if still unresolved, `0` finish holds, total spend **`$0.13979`**, `0` cutoffs, `0` invalid; stock calibration pilot `2/8 = 25.0%`):

| Model | Stock | Treatment | Mech A (Ctrl → Trt) | Mech B (Ctrl → Trt) | Discriminating Tests Authored (Fail F0, Pass Repaired) | Controls Preserved | Control FP | Turns | Spend | Cost / Pass | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `2/8` | **`8/8`** (`+6` net, `0` reg) | `0/3 -> 3/3` | `0/3 -> 3/3` | **`0/6 -> 6/6`** | `2/2` | **`0/2` (`0%`)** | `67 -> 65` (`-3%`) | `$0.03449 -> $0.05978` | `$0.01725 -> $0.00747` (`-57%`) | **`advance`** |
| `meta/muse-ember-1.1` | `5/8` | `7/8` (`+3` gains, `1` loss) | `1/3 -> 2/3` | `2/3 -> 3/3` | **`1/6 -> 5/6`** | `2/2` | **`0/2` (`0%`)** | `100 -> 113` | `$0.01984 -> $0.02568` | `$0.00397 -> $0.00367` (`-8%`) | **`retire`** *(strict `maxLosses: 0`)* |

### Per-Model Notes
- **`deepseek/deepseek-flash` (`advance`):** Cleared every gate overwhelmingly (`2/8 -> 8/8`, `+6` gains, `0` losses, `6/6` discriminating tests authored, `0/2` control FP, `-57%` cost/pass).
- **`meta/muse-ember-1.1` (`retire` under strict `maxLosses: 0`):** Achieved `+3` gains (`5/8 -> 7/8`), lifted discriminating tests authored from `1/6 -> 5/6`, cut cost/pass `-8%`, and had `0/2` control FP, but recorded `1` paired loss on `s21-js-provider-selector-bias` (where stock happened to repair it without a discriminating test while treatment delivered 2 notes and missed the fix). Hold for `sprinter` until single-delivery (`n <= 1`) on Ember is verified.

## Recommendation

DeepSeek cleared the original decision threshold. Verify the revised audit in a separate trial before promoting it for `marathoner`. Ember had one paired loss. Keep `sprinter` on hold and evaluate a single delivery separately.

### Reproduction

Run `node analyze.mjs` from this study directory to check the saved scorecard offline. The original plan, episodes and scorecard are frozen. The plan lists 38 archive replays. The offline check found 39 in the available archive.

A replication requires a new `trials/<id>/plan.json` documenting the revised treatment and citing the original trial. Keep the same tasks, arms, models and single repeat for this runner. Select that plan with `--trial=<id>` in both the runner and analyzer. The runner refuses to overwrite existing episodes. A failed session earns no pass. Unknown charges stop new assignments and leave the observations incomplete and unscored.
