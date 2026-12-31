# Enclosing-Function Sibling Continuation Scope Audit (Study 20)

Standalone `$0` refinement of Study 15 (`#981`, `post-callback-continuation-and-flush-escape`) motivated by **Microbenchmark 009 (`run-2026-12-31`, `Modulator b76d882b`)** Section 2.

## Problem & Why `#981` Needed Refinement

Replaying `#981` on saved `009` and `006` patches uncovered two structural limitations:
1. **Unchanged continuation line missed when secondary invoke handler is absent:** In `#981`, the sibling-continuation check only scanned `+` lines. When a diff added `defer exit()` inside a function whose outer continuation handoff (`Compile(next)`) was already on an **unchanged line**, `#981` stayed silent unless a separate invoke handler file also added `Compile(next)`.
2. **Unrelated bundled sub-rules caused noise and held Ember below `+2`:** Bundling `buffered_flush_replay` and `caught_error_multi_resource_rollback` flagged passing response-writer code on `Caddy 009` (where flush was already green) and passing `Django 009 [6/6]`.

## Mechanism (`prototype/sibling-continuation-audit.mjs`)

Pure `$0` static/structural check (QuickJS-safe, zero LLM calls, zero flush/rollback sub-rules, zero mandatory builder finish holds, zero benchmark/task identifiers):
1. **Full enclosing-function context (`cwd` + `fileContents` + unified-diff hunk context/headers):** Whenever a modified hunk introduces deferred scope/depth exit or enter/exit depth mutation, inspect the entire enclosing function body (including unchanged lines) for an outer continuation handoff (`Compile(next)`, `ServeHTTP(..., next)`, `call_next(...)`, `chain.doFilter(...)`, etc.). Whole newly added files (`oldCount === 0`) are split per function so unrelated methods cannot cross-contaminate.
2. **Intra-patch dry-run/explain asymmetry signal (`dry_run_vs_live_depth_asymmetry`):** Flags when another dry-run/explain/trace walker in the same patch calls synchronous `exitDepth()` before advancing to siblings while the live continuation path defers exit until after the outer continuation returns.
3. **Executable comment/string-stripped test falsification check:** Clears only when executable test assertions (after stripping comments and strings) cover:
   - legal sequential siblings at `max_depth = 1` succeeding (`200`, `peak_depth == 1`, `current_depth == 0`),
   - a true nested grandchild breach exceeding `max_depth = 1` (`508` / error), and
   - terminal/error-returning child unwind (no double-decrement/underflow) and live vs dry-run/explain peak-depth parity.

## Offline Gate (`node research/interventions/enclosing-function-sibling-continuation-audit/check.mjs`)

- **Zero forbidden tokens:** Asserts none of the benchmark/task tokens appear in `prototype/` or `tasks.mjs`.
- **14 synthetic fixtures across 5 languages (Go, JS/TS, Python, Java, Rust):** `TP=7 FP=0 TN=7 FN=0` (`100.0%` precision & recall), including disk/file-map enclosing context where `Compile(next)` is outside the hunk window and dry-run asymmetry detection.
- **8 executable Go / Node ESM / Python workspaces:** `6/6` broken sibling-continuation targets flagged live via `cwd` and fail the hidden oracle while F0 stock tests pass; `2/2` passing controls (flat hop counter; atomic middleware + AST depth walker) stay `100%` silent and pass the oracle.
- **38 real `009 + 006/008 + 005` replays:**
  - **Caddy `TP=3 FN=0`:** Flags `Caddy 009`, `Caddy 006-1`, and `Caddy 006-2`.
  - **Crucial stripped subroute-only test (`2/2` PASS):** Stripping the secondary invoke handler from `Caddy 009` and `Caddy 006-2` still triggers detection cleanly via enclosing-function context.
  - **Zero false positives (`0/35 = 0.0%` FP):** Completely silent across `Django 009 [6/6]` (fixing `#981`'s false alarm), `OXC 009 [6/6]`, `Chi 009 [6/6]`, `Conan 009`, `Kubernetes 009`, `PostgreSQL 009`, `009` DeepSeek (`MikroORM`, `Mypy`, `OPA`, `Spring`, `Commander`), `006` (`Spring`, `Meson`, `Commander`, `Jackson`, etc.), and all `005` runs.

## Live Blinded Paired Trial (`trials/brownfield-blinded-sibling-continuation-audit/result.json`)

32 executable episodes (`8` Go/Node/Python workspaces × `2` arms × `2` models, real-time `tool_result` first-green hook, `0` mandatory finish holds, total spend **`$0.25060`**, `0` cutoffs, `0` invalid):

| Model | Stock | Treatment (`sibling-continuation-audit`) | Net Gains | Controls Preserved | Static Control FP | Turns (Ctrl → Trt) | Spend (Ctrl → Trt) | Cost / Pass | Verdict |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `6/8` (`4/6` targets) | **`8/8` (`6/6` targets)** | **`+2` (`0` reg)** | `2/2` | **`0/2`** | `111 -> 103` (`-7%`) | `$0.04073 -> $0.03475` (`-15%`) | `$0.00679 -> $0.00434` (`-36%`) | **`advance`** |
| `deepseek/deepseek-flash` | `4/8` (`2/6` targets) | **`8/8` (`6/6` targets)** | **`+4` (`0` reg)** | `2/2` | **`0/2`** | `67 -> 53` (`-21%`) | `$0.09437 -> $0.08075` (`-14%`) | `$0.02359 -> $0.01009` (`-57%`) | **`advance`** |

### What the trial measured

All 12 treated target episodes received the enclosing-function advisory alone. The original runner used `git diff HEAD`, which omitted new walkers and tests. No episode received the dry-run asymmetry hint. The recorded gains therefore support the original advisory. The effect of the extra hint and the revised coverage checks remains unmeasured.

For each arm and model, both Go targets had tests that failed on frozen F0 and passed after repair. The original test probe collapsed untracked JS and Python test directories. Their test-authoring outcomes are unknown. The hidden oracle ran separately and the pass counts above are unchanged.

The corrected runner and offline check include new source and test files without changing the workspace index. The offline check verifies the asymmetry trigger on all six target workspaces. Additional fixtures exercise edits in separate hunks and incomplete test evidence. The detector uses structural comparisons as a proxy for coverage. Only the workspace oracle executes the scenarios.

## Recommendation

Advance the enclosing-function advisory for both profiles with zero mandatory finish holds. Evaluate the dry-run hint and revised coverage checks separately before attributing gains to either change.
