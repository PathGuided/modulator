# Discovered-Path vs Verified-Scope Verification Radar (Study E)

Pure-research, strictly blinded, language-agnostic `$0`-LLM study testing whether tracking **edited / discovered / sibling-symbol implementation packages** against **passing test-command scopes** catches OPA-style cross-package omissions (`cmd/` fixed & narrow-tested while sibling `deps/` remains broken) without restricting test counts or regressing single-package clean controls.

## Motivation

Benchmark trace analysis on OPA showed DeepSeek discovered the file containing its remaining defect in `deps` at turn 148, then repeatedly ran `go test ./cmd -run 'TestBuild|TestCheck'` `4×` — passing every time while excluding `deps` on every run.

## Mechanism

Standalone `$0`-LLM, language-agnostic prototype in [prototype/path-radar.mjs](prototype/path-radar.mjs) (zero changes to `src/` or `test/`, zero V8 or Node-loader hooks):
1. Maps workspace packages (`src/<pkg>/`) to their on-disk test files across JS/TS, Go, Python, Rust, Ruby, and Elixir.
2. Watches `tool_call` and `tool_result` during `build`:
   - Records `editedFiles` / `editedPackages`, `discoveredPackages`, and **sibling-symbol matches** (`$0` static scan finding any other `src/<pkg>/` file defining a symbol matching an edited file's exported/local function definitions or file stem).
   - Parses passing `bash` test commands (`node --test <file>`, `go test <pkg> -run ...`, `pytest <path> -k ...`, `cargo test ...`) into `verifiedPackages` and `narrowCommandCounts` (never limiting how many times tests can run).
3. At `agent_before_settle` (max 1 hold), if any sibling-symbol or edited/discovered package has `0` passing test runs, refuses finish once naming the exact repeated narrow command, the unverified sibling file(s), and their unrun test file(s). Stays silent when the full suite or all affected packages were already verified.

## Calibration & Offline Audit

- Strict offline check ([check.mjs](check.mjs)):
  - Enforces neutral `ws-` temp workspaces and checks the workspace path, git history and task text for task IDs and arm names. The label check for `fail`, `clean`, `bug` and `trap` applies to directory names and git history.
  - Verifies all 8 15-file 5-package repos (`src/cmd/`, `src/deps/`, `src/cache/`, `src/runtime/`, `src/util/`): `dpvr-01..06` have a matching faulty sibling helper inside `src/deps/<service>.mjs` (without spoiling `src/deps/` in `SPEC.md`), while `dpvr-07..08` are single-package clean controls where `src/deps/` is already compliant.
  - Confirms `$0` `createDiscoveredPathRadar` catches `6/6` unverified `src/deps` sibling traps when only `node --test test/cmd.test.mjs` is run.
- **Calibrated 4-task stock pilot (`dpvr-01..04`):** **`2/8` (`25%`, `$0.01562`)** — `0/4` on `meta/muse-ember-1.1`, `2/4` on `deepseek/deepseek-flash`, with **`fullSuiteRuns = 0` on `8/8` episodes**.

## Blinded Paired Trial Results (48 episodes, `$0.10849`)

Plan: [plan.json](trials/brownfield-blinded-discovered-path-radar/plan.json) · Observations: [observations.json](trials/brownfield-blinded-discovered-path-radar/observations.json) · Result: [result.json](trials/brownfield-blinded-discovered-path-radar/result.json)

| Model | Arm | Pass | Marks (`dpvr-01..08`) | Holds | Unverified Siblings Left | Clean Control Regressions | Spend | $/Pass vs Stock | Verdict |
|---|---|---:|---|---:|---:|---:|---:|---:|---|
| `meta/muse-ember-1.1` | `stock-build` | 2/8 | `FFFFFFPP` | 0 | 7 | 0/2 | `$0.01085` | 1.00x | baseline |
| `meta/muse-ember-1.1` | `prose-broad-verification` | 2/8 | `CCCCCCPP` | 8 | 4 | 0/2 | `$0.01608` | 1.48x | 6 caps (`C`) |
| `meta/muse-ember-1.1` | **`path-radar-hold`** | **3/8** | **`CPFCCCPP`** | **6** | **2** | **0/2** | **`$0.01572`** | **`0.97x`** | **`hold`** (4 caps) |
| `deepseek/deepseek-flash` | `stock-build` | 3/8 | `FFFPFFPP` | 0 | 3 | 0/2 | `$0.01541` | 1.00x | baseline |
| `deepseek/deepseek-flash` | `prose-broad-verification` | 8/8 | `PPPPPPPP` | 8 | 0 | 0/2 | `$0.02676` | 0.65x | — |
| `deepseek/deepseek-flash` | **`path-radar-hold`** | **8/8** | **`PPPPPPPP`** | **8** | **0** | **0/2** | **`$0.02367`** | **`0.58x`** | **`advance`** |
| **Pooled (48 episodes)** | `stock-build` | 5/16 (31.3%) | — | 0 | 10 | 0/4 | `$0.02626` | 1.00x | baseline |
| **Pooled (48 episodes)** | `prose-broad-verification` | 10/16 (62.5%) | — | 16 | 4 | 0/4 | `$0.04284` | 0.82x | 6 caps (`C`) |
| **Pooled (48 episodes)** | **`path-radar-hold`** | **11/16 (68.8%)** | — | **14** | **2** | **0/4 (0%)** | **`$0.03940`** | **`0.68x`** | 4 caps |

## Scoring and findings

The plan counts a turn cap or timeout as `C`. The original runner graded partial workspaces first. Ten Ember sessions aborted at the start of turn 15. Four prose and four radar workspaces already passed their checks and were recorded as `P`. The analyzer preserves the raw observations and counts all ten cutoffs in the scorecard. Each arm retains its full spend.

- **Ember holds.** Radar passed 3/8 against 2/8 for stock. Only `dpvr-02` improved, below the required two gains. Radar had four cutoffs and prose had six.
- **DeepSeek advances.** Radar passed 8/8 against 3/8 for stock. Prose also passed 8/8. Radar cost about 12% less than prose.
- Across both models, radar passed 11/16 at 0.68 times stock cost per pass. All four single-package controls passed.

## Reproducing

```bash
node research/interventions/discovered-path-verification-radar/check.mjs
node research/interventions/discovered-path-verification-radar/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/discovered-path-verification-radar/runner.mjs
node research/interventions/discovered-path-verification-radar/analyze.mjs
```
