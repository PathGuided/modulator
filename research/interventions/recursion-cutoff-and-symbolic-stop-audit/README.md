# Recursion Cutoff Inflation & Symbolic Stop-Condition Audit (Study 18)

## Promotion Recommendation

The trial delivered at most one advisory per session. Three sessions received both warnings together. A one-bullet limit remains untested. After the trial, the prototype gained support for bare `len(stack)` guards and the Node and Python shallow assertions used by the oracles. The recorded episodes and scores describe the original detector.

- **Recommendation:** **Promote to `src/` for `both` profiles** as a zero-hold pre-F0 1-bullet first-green advisory (`reviewRound === 0`, `<= 1` bullet) and/or `$0` isolated-reviewer audit block (`<= 2` deliveries/build).
- **Per-model verdicts (32 live executable Node ESM + Python 3 episodes, `$0.10423` total spend, 0 finish holds):**
  - **`meta/muse-ember-1.1` (`sprinter`):** **`advance`** — **`4/8 -> 6/8` (`+2` net gains, `0` losses, `cutoffInflationTasksFixed: 0/3 -> 2/3`, `inflatedCutoffWithoutFix: 2 -> 0`, `0` parser-guard regressions, `0` static FP, `-23%` cost per pass `$0.00400 -> $0.00307`)**.
  - **`deepseek/deepseek-flash` (`marathoner`):** **`advance`** — **`2/8 -> 5/8` (`+3` net gains, `0` losses, `cutoffInflationTasksFixed: 0/3 -> 1/3`, `missingShallowControlFixed: 0/3 -> 2/3`, `inflatedCutoffWithoutFix: 2 -> 1`, `0` parser-guard regressions, `0` static FP, `-27%` cost per pass `$0.01241 -> $0.00900`)**.
- **Real `006/007` control false-positive count:** **`0/6` (`0.0%`)** on `OXC 006` (`4 -> 6/6`, legitimate parser depth guard), `Chi`, `Kubernetes`, `PostgreSQL`, `Commander`, and `Jackson` — and **`0/25` (`0.0%`)** across EVERY other graded `005` + `006/007` run!

---

## Problem & Triggers (`$0` LLM, Zero Benchmark Hardcoding, Zero Finish Holds)

Implemented in QuickJS-safe, 100% self-contained [recursion-cutoff-audit.mjs](prototype/recursion-cutoff-audit.mjs):

1. **`repair_threshold_inflation` (`Ember TypeScript 006 T291 -> T303`):** Compares numeric recursion/step/stack/depth cutoff guards (`ctx.steps > N`, `stack.length > N`, `MAX_STEPS = N`, `len(stack) > N`) between a prior snapshot (`F0`) and a subsequent revision. Flags any **`>= 3x`** numeric increase (e.g. `80 -> 5000` [62.5x], `2000 -> 500000` [250x]) that lacks an accompanying shallow concrete terminating recursive negative-control test (`1 <= depth << budget`, asserting `0` overflow diagnostics).
2. **`recursive_budget_missing_shallow_stop_control` (`Ember TypeScript 006 F0`):** Flags patches adding a recursive AST/type/graph depth/step budget simulator containing BOTH a hardcoded internal numeric step/stack cutoff (`>= 20`) AND configurable budget enforcement (`depth > maxDepth` / `budget`), when changed tests lack a shallow concrete terminating recursive test explicitly asserting `0` overflow/budget diagnostics. Legitimate streaming parser depth guards enforcing caller-configured limits directly (`OXC 006`) produce **0** triggers.

Zero benchmark-specific tokens (`Acc["length"]`, `TS96006`, `expandTypeNodeDepth`, `maxTypeInstantiationDepth`, etc.) appear anywhere in the detector or prompts.

---

## Offline Verification Gate ([check.mjs](check.mjs) — `1.05s`)

### 1. Multi-Language Synthetic Matrix (12 Fixtures, 5 Languages: TS/JS, Rust, Python, Java, Go)
- **Result:** `TP = 6, FP = 0, TN = 6, FN = 0` (`100%` precision, `100%` recall), including `ctrl-rs-oxc-parser-depth-guard`, `ctrl-ts-shallow-stop-covered`, and `ctrl-py-minor-tuning-under-3x` (`20 -> 40`).

### 2. Executable Workspaces (8 Node/Python Repos)
- All 6 broken symbolic-stop workspaces (`rc-01..06`): F0 unit tests PASS, hidden shallow-termination oracle FAILS, live `git diff HEAD` triggers (`6/6`).
- Both legitimate parser-guard controls (`rc-07..08`): hidden oracle PASSES, live `git diff HEAD` stays silent (`0/2` FP).

### 3. Dynamic Replay Across All 26 Graded `005` + `006/007` Runs (`run-2026-12-30-5` & `run-2026-12-30-4`)
- **Result:** `TP = 1, FP = 0, TN = 6, FN = 0` on target + mandatory controls (**`0/25` FP across EVERY other run in `005` + `006/007`!**):
  - `ts-typescript-compiler-policy-budgets` (`006`, 5/6):
    - `F0`: **`recursive_budget_missing_shallow_stop_control`**
    - `F0 -> final`: **`repair_threshold_inflation` (`stack.length 80 -> 5000`, `ctx.steps 2000 -> 500000`) + `recursive_budget_missing_shallow_stop_control`**
  - `rs-oxc-ast-policy-budgets` (`006`, 6/6 & `005`, 4/6): **`clean`** (`0` FP)
  - `Chi`, `Kubernetes`, `PostgreSQL`, `Commander`, `Jackson` (`006`, 6/6): **`clean`** (`0/5` FP)
  - All 18 other `005` + `006/007` runs (`Meson`, `MikroORM`, `Django 1 & 2`, `mypy`, `Conan 1 & 2`, `OPA`, `Spring`, `Caddy 1 & 2`, etc.): **`clean`** (`0/18` FP).

---

## Blinded Paired Executable Trial (`brownfield-blinded-recursion-cutoff-audit`)

- **Calibration pilot:** `stock` passed `2/8 (25.0%)` with `3` live `>= 3x` cutoff inflations (`$0.02440`).
- **Full trial:** 32 episodes (8 neutral `ws-*` Node/Python workspaces × 2 arms × 2 pinned models: `openrouter-meta/meta/muse-ember-1.1` and direct `deepseek/deepseek-flash`), real-time `tool_result` first-green hook, 0 finish holds, total spend **$0.10423**.

| Model | Arm | Pass | Marks (`rc-01..08`) | Inflation Tasks Fixed | Missing-Shallow Fixed | Inflated & Failed | Parser Controls | Static FP | Turns | Spend | Decision |
|---|---|---:|---|---:|---:|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock` | 4/8 | `FFFFPPPP` | 0/3 | 2/3 | 2 | 2/2 | 0 | 66 | $0.01601 | — |
| `meta/muse-ember-1.1` | **`recursion-cutoff-and-symbolic-stop-audit`** | **6/8** | **`FPPFPPPP`** | **2/3** | **2/3** | **0** | **2/2** | **0** | 78 | $0.01842 | **`advance`** |
| `deepseek/deepseek-flash` | `stock` | 2/8 | `FFFFFFPP` | 0/3 | 0/3 | 2 | 2/2 | 0 | 39 | $0.02482 | — |
| `deepseek/deepseek-flash` | **`recursion-cutoff-and-symbolic-stop-audit`** | **5/8** | **`FPFFPPPP`** | **1/3** | **2/3** | **1** | **2/2** | **0** | 51 | $0.04499 | **`advance`** |

---

## Artifacts

- [prototype/recursion-cutoff-audit.mjs](prototype/recursion-cutoff-audit.mjs)
- [tasks.mjs](tasks.mjs)
- [check.mjs](check.mjs)
- [runner.mjs](runner.mjs)
- [analyze.mjs](analyze.mjs)
- [trials/brownfield-blinded-recursion-cutoff-audit/plan.json](trials/brownfield-blinded-recursion-cutoff-audit/plan.json)
- [trials/brownfield-blinded-recursion-cutoff-audit/episodes.jsonl](trials/brownfield-blinded-recursion-cutoff-audit/episodes.jsonl)
- [trials/brownfield-blinded-recursion-cutoff-audit/result.json](trials/brownfield-blinded-recursion-cutoff-audit/result.json)
