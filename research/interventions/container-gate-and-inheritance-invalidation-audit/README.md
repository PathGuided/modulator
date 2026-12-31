# Container-Wide Readiness Gate & MRO/Base-Class Inheritance Invalidation Audit (Study 22)

Standalone `$0` structural + test-falsification audit motivated by **Microbenchmark 009 DeepSeek Flash (`run-2026-12-31`, `Modulator b76d882b`)** (`mypy 1->3/6`, `-2` vs `008` `5/6` and `-1` vs Vanilla mean).

## Problem & Trace Grounding

Two structural failures survived multiple review rounds on `mypy 009`:
1. **Container-wide readiness gate blocking acyclic element resolution (`container_gate_over_element_readiness`):** Element/member lookup helpers checked a container-wide completion flag (`!container.<resolved_flag>`) before checking the requested element's own `value_ready` state. Across mutually referencing containers (`A.first -> B.first -> A.second -> B.second`), every individual element dependency is acyclic (and resolves cleanly in iterative element-level fixpoint evaluation, as in `Vanilla 2` and `008`), yet container-wide gating froze intermediate elements.
2. **MRO/base-class hook traversal without base-class incremental invalidation (`mro_hook_without_base_invalidation_test`):** Production evaluation walked the inheritance / MRO chain for an overridable value-generator hook while incremental dependency/cache tracking only recorded direct references — omitting base-class invalidation edges. Editing only a base class (leaving the subclass untouched) in a long-lived incremental daemon produced stale cached outputs diverging from a fresh cold run.

## Mechanism (`prototype/container-inheritance-audit.mjs`)

Pure `$0` static/structural check (QuickJS-safe, Rust-lifetime-safe comment/string stripping, zero LLM calls, zero mandatory finish holds, zero benchmark/task identifiers, max `1` delivery on first green):
1. **Sub-check A (`container_gate_over_element_readiness`):** Fires when a modified evaluator tracks both container-level completion state and per-element readiness state AND gates element lookup on `!container.<resolved_flag>` before reading element readiness — clearing only when tests verify an interleaved cross-container ping-pong dependency in **both** evaluation/import orders alongside a true element-level self-cycle.
2. **Sub-check B (`mro_hook_without_base_invalidation_test`):** Fires when a diff both traverses an inheritance/MRO/bases chain for a hook AND modifies an incremental dependency/cache/diff module without registering base-class invalidation edges — clearing when base-class MRO/bases invalidation edges are emitted OR when a 3-step incremental-vs-cold base-only add/remove parity test is present.

## Offline Gate (`node research/interventions/container-gate-and-inheritance-invalidation-audit/check.mjs`)

- `check.mjs` checks for a list of benchmark tokens and explicit `BUG:` markers.
- **16 synthetic fixtures across 5 languages (Python, JS/TS, Go, Java, Rust):** `TP=8 FP=0 TN=8 FN=0` (`100.0%` precision & recall).
- **8 executable multi-file brownfield workspaces (Python/Node/Go):** `6/6` broken targets (`3` Sub A + `3` Sub B) flagged live via `cwd` and fail the hidden oracle while F0 stock tests pass; `2/2` controls stay `100%` silent and pass the oracle.
- **40 real archived patches (`009 + 006/008 + 005 + 009 Vanilla 2`):**
  - **Target `mypy 009`:** Fires **both** Sub-check A and Sub-check B on **both** `F0` and `Final`.
  - **Passing design validation:** Stays **`clean`** on `mypy 009 Vanilla 2` (element-level fixpoint + MRO base deps) AND on `mypy 008 Final` (after `008` added base-class invalidation edges; notably fires Sub-check B on `008 F0` before that fix!).
  - **Zero false positives (`0/39 = 0.0%` FP):** Completely silent across `Jackson 009 [6/6]`, `OPA 009 [6/6]`, `Commander 009 [6/6]`, `Django 009 [6/6]`, `OXC 009 [6/6]`, `Chi 009 [6/6]`, `Meson 006 [6/6]`, `Caddy`, `Kubernetes`, `PostgreSQL`, `Conan`, `Spring`, `MikroORM`, `TypeScript`, and all `005` runs.

## Live Paired Trial (`trials/brownfield-blinded-container-inheritance-audit/result.json`)

The prompt and workspace names conceal arm assignment. The six targets have 11–13 files each. The two controls have only 4 and 5 files, and the Python control identifies itself in `SPEC.md`. These differences can reveal control status, so the control results have limited value for estimating false prompts in other repositories.

32 executable episodes (`8` brownfield workspaces × `2` arms × `2` models, max `1` non-blocking first-green delivery, `0` finish holds, total spend **`$0.12475`**, `0` cutoffs, `0` invalid; stock calibration pilot `2/8 = 25.0%`):

| Model | Stock | Treatment | Sub A (Ctrl → Trt) | Sub B (Ctrl → Trt) | Discriminating Tests Authored (Fail F0, Pass Repaired) | Controls Preserved | Control FP | Turns | Spend | Cost / Pass | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `2/8` | **`8/8`** (`+6` net, `0` reg) | `0/3 -> 3/3` | `0/3 -> 3/3` | **`0/6 -> 6/6`** | `2/2` | **`0/2` (`0%`)** | `67 -> 64` (`-4%`) | `$0.03596 -> $0.04733` | `$0.01798 -> $0.00592` (`-67%`) | **`advance`** |
| `meta/muse-ember-1.1` | `4/8` | **`8/8`** (`+4` net, `0` reg) | `0/3 -> 3/3` | `2/3 -> 3/3` | **`0/6 -> 6/6`** | `2/2` | **`0/2` (`0%`)** | `116 -> 101` (`-13%`) | `$0.02255 -> $0.01891` (`-16%`) | `$0.00564 -> $0.00236` (`-58%`) | **`advance`** |

## Recommendation

**Advance & promote for `both` profiles (`marathoner` and `sprinter`)** as a standalone `$0` pre-F0 1-bullet first-green advisory / isolated-reviewer audit block (`0` mandatory finish holds, `0/39` real-patch FP, double `advance` with `12/12` discriminating tests authored).
