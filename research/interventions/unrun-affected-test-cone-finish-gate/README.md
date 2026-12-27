# Unrun Affected Test Cone Finish Gate (`unrun-affected-test-cone-finish-gate`)

## 1. What failure did you observe, and where is the evidence?

Comparing [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) + [`packs/universal/pack.json`](../../../packs/universal/pack.json) against [`packs/stack/python-pytest/pack.json`](../../../packs/stack/python-pytest/pack.json) (`lines 37–87`) exposes a sharp verification dilemma on multi-suite repositories:

1. **Scoped-Unit-Test Finish Tunnel Vision in `packs/universal/pack.json`:**
   - `verify-after-edit` (`packs/universal/pack.json:439-459`, detector `edits_unchecked` in `src/detectors/universal-build.mjs:748-766`) asks only whether *any* check command ran after the last source edit.
   - `green-checkpoint` (`packs/universal/pack.json:393-415`, detector `tests_regressed_twice` / `failedChecksAtFinish` in `src/detectors/universal-build.mjs:62-81`) tracks only checks that *already ran earlier in the session* and then regressed.
   - When a builder fixes a shared module `src/core/<module>.mjs` (preserving its return type while changing a semantic invariant such as slug separator, 1-based page offset, ascending comparator polarity, accounting parentheses sign, or millisecond scale) and runs only `node --test tests/unit/<module>.test.mjs` (`exit 0`), **both detectors stay silent and accept `finish` while existing downstream integration suites (`tests/integration/<consumer>.test.mjs`) in `RDEPS_transitive(changedFiles)` are broken on disk**. In our 90-cell trial (`trials/multifile-rdeps-affected-test-cone-vs-full-suite/`), `stock-any-green-check-finishes` suffered `4` silent downstream regressions (`3/7` shared-upstream tasks on `mistralai/mistral-5-nano`, `1/7` on `deepseek/deepseek-v4.1-flash-1214`), scoring `22/30 (73.3%)`.
2. **Zero-New-Coverage False-Refusal Tax in Unconditional Full-Suite Gates (`packs/stack/python-pytest/pack.json:53-84`):**
   - Blacklisting all path-scoped test commands (`exclude_command_patterns`) forces an unscoped full-suite rerun even when the builder edited an **isolated leaf module** (`src/leaves/<leaf>.mjs`, whose single unit test already covers `100%` of `RDEPS_transitive(changedFiles)`) OR when the builder already ran every affected downstream suite and skipped only unrelated batch suites (`tests/unrelated/heavy-batch.test.mjs`). In our trial, `unconditional-full-suite-prose-gate` falsely refused **`9/9 (100%)` of isolated-leaf episodes** plus **`4` shared-upstream `HY4.1 Flash` episodes** that had already verified `100%` of `RDEPS_transitive` (`13/19 = 68.4%` zero-new-coverage refusals), inflating spend by `+39.4%` (`$0.0398 -> $0.0555`) and inducing `3` late-turn cutoffs on `HY4.1 Flash` (`8/10 -> 6/10`).

## 2. Which concept might explain the failure?

- **Safe Regression Test Selection via Transitive Reverse Dependence (Gregg Rothermel & Mary Jean Harrold, 1997, *ACM Transactions on Software Engineering and Methodology* 6(2):173–210, *"A Safe, Efficient Regression Test Selection Technique"*)**:
  - *Theory:* Under a deterministic module import graph, any existing test suite `T` outside the transitive reverse-dependency cone `RDEPS_transitive(changedFiles)` cannot observe changes in `changedFiles` and yields zero diagnostic signal; conversely, every existing test suite `T ∈ Tests ∩ RDEPS_transitive(changedFiles)` is potentially affected and must be executed on `currentRev` for regression safety.
  - *Runtime Mechanism (`$0-LLM`, `< 2ms`):* Computing `unrunAffected = (Tests ∩ RDEPS_transitive(changedFiles)) \ verifiedTestsOnCurrentRev` at `finish` achieves **both** halves simultaneously: **`0%` false refusals** on isolated leaf modules and fully-covered cones, and **`100%` interception** of unexecuted downstream test suites in the import cone of edited files.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **Moment of intervention (`$0-LLM`, `< 2ms`, `maxRefusals = 1`):** Fires deterministically at `finish` attempt (`rdeps-cone-gate.mjs` `evaluateFinishTestConeForArm`).
- **Exact transform:**
  1. If an unscoped full-suite test command passed on `currentRev`, accepts `finish` immediately (`0` refusals).
  2. Otherwise parses static relative ESM `import`/`export ... from '...'` edges across workspace `.mjs`/`.js` files (`buildReverseImportGraph`), runs BFS from `changedFiles = diffChangedFiles(headFiles, currentFiles)` (`computeAffectedTestCone`), and computes `unrunAffected = affectedTests.filter(t => !verifiedTestsOnCurrentRev.has(t))`.
  3. If `unrunAffected.length === 0`, accepts `finish` with **`0` extra turns and `$0` tax**.
  4. If `unrunAffected.length > 0`, holds `finish` once (`maxRefusals = 1`) naming the exact unexecuted affected test files:
     `[Unexecuted Affected Test Suites]: Your check only ran <ranList>, leaving downstream test suite(s) in the import cone of <changedFiles> unverified: <unrunAffected>. Run: run_check node --test <unrunAffected> and reconcile any broken downstream consumers before finishing.`
- **What stays fixed:** Model weights, pinned single-provider routes, reasoning effort (`low`), temperature (`0.2`), `maxTokens` (`32768`), 9-turn budget, and initial workspace prompts are identical across all 3 arms.

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** `100%` elimination of unexecuted-downstream-suite regressions on shared-upstream edits, higher multi-file completion accuracy than `stock-any-green-check-finishes`, and lower turn/USD/cutoff cost than `unconditional-full-suite-prose-gate` (`0%` vs `100%` isolated-leaf false refusals).
- **Where it could miss / boundary conditions:** Static ESM/TS import-DAG `RDEPS_transitive` does not trace dynamic string-interpolated `import(expr)`, dependency-injection containers wired by string name, child-process CLI invocations, or non-JS config/fixture edits (`.json`, `.yaml`, `.sql`); when `changedFiles` contains non-JS config assets or dynamic plugin loaders, falling back to an unscoped suite check is required.

---

## v2 Multi-File Runtime Transfer Gate

1. **Exact Modulator Integration Point:** New `affected_tests_unrun` finish detector in [`src/detectors/universal-build.mjs`](../../../src/detectors/universal-build.mjs) alongside `edits_unchecked` (`lines 748–766`) and `failedChecksAtFinish` (`lines 62–81`), paired with a finish-refusal rule in [`packs/universal/pack.json`](../../../packs/universal/pack.json) (`limit: { per_session: 1 }`).
2. **100% Repo-Agnostic Observable Trigger:** `git diff --name-only HEAD` + static workspace relative import graph + passing test command paths recorded on `currentRev`.
3. **Multi-File / Multi-Turn Realism:** Evaluated in a 9-turn multi-file loop (`read_file`, `grep_files`, `edit_file`, `run_check node --test ...`, `finish`) across **10 disjoint 14-file multi-suite ESM repositories** (`10` `src/` modules + `4` separate test suites per repo: `7` shared-upstream semantic-coupling changes + `3` isolated leaf-module changes).
4. **3-Mutant + Test-Tampering Grader Audit (`check.mjs`):** Verifies offline that all `10/10` reference workspaces pass `100%`, all `40/40` multi-file mutants (`10` unrepaired, `10` core-only scoped tunnel-vision traps / leaf bugs, `10` partial single-consumer fixes, and `10` `tests/` tampering attempts) score `0%`, and `computeAffectedTestCone` achieves `10/10` precision (`0/3` leaf false refusals, `7/7` tunnel-vision traps caught, `0/10` unrelated batch suites pulled in).

---

## Prospective Trial Results (`trials/multifile-rdeps-affected-test-cone-vs-full-suite/`)

- **Pre-registered `planHash`:** `2d27cc9d5c1f4ad889ab1a9d4d1323568abd5971cad36bdfadef9b42f1898bb4`
- **Design:** `3` arms × `10` 14-file multi-suite ESM workspaces × `3` pinned OpenRouter endpoints = `90` multi-turn episodes (`effortOverride: "low"`, `maxTokens: 32768`, `temperature: 0.2`, total trial spend **`$0.1255`** vs `$0.22` budget).

### Aggregate Arm Summary (`N = 30` episodes per arm: `21` Shared-Upstream + `9` Isolated-Leaf)

| Arm | Overall Pass Rate | Shared-Upstream Pass Rate (`21`) | Unrun Downstream Regressions | Isolated-Leaf False Holds (`9`) | Total Zero-New-Coverage Holds | Cutoffs | Mean Turns (Leaf Turns) | Total USD | Mean Latency |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `stock-any-green-check-finishes` (`primary[0]`) | `22/30` (`73.3%`) | `16/21` (`76.2%`) | `4` | `0/9` (`0%`) | `0` | `1` | `5.50` (`3.67`) | `$0.0398` | `31.17s` |
| `unconditional-full-suite-prose-gate` (pytest-style ban) | `24/30` (`80.0%`) | `18/21` (`85.7%`) | `0` | **`9/9` (`100%`)** | **`13/19` (`68.4%`)** | **`3`** | `6.70` (**`5.67`**) | **`$0.0555` (`+39.4%`)** | `40.89s` |
| **`rothermel-rdeps-unrun-test-cone-gate` (`primary[1]`)** | **`27/30` (`90.0%`)** | **`21/21` (`100.0%`)** | **`0`** | **`0/9` (`0%`)** | **`0/7` (`0%`)** | **`0`** | `6.63` (**`4.22`**) | **`$0.0303` (`-23.9%` / `-45.4%`)** | **`24.10s`** |

### Per-Model Paired Scorecard & Promotion Decisions

| Model (Pinned Route) | `stock-any-green-check-finishes` | `unconditional-full-suite-prose-gate` | `rothermel-rdeps-unrun-test-cone-gate` | Primary Valid `+G/-L` | vs Unconditional Full-Suite | Isolated-Leaf False Holds (`Full -> RDEPS`) | Spend (`Stock / Full / RDEPS`) | Verdict |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `8/10` (`PPPPPPFPPF`) | `9/10` (`PPPPPPPPPF`) | **`9/10` (`PPPPPPPPPF`)** | `+1/-0` | `+0/-0` (`-0.70` turns) | `3/3 -> 0/3` | `$0.0046 / $0.0051 / $0.0050` | **`hold`** (`8/10 -> 9/10` ceiling; `minNetGains=2`) |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `6/10` (`PFPPFPFPPF`) | `9/10` (`PPPPPPPPPF`) | **`9/10` (`PPPPPPPPPF`)** | **`+3/-0`** | `+0/-0` (`0/3` vs `3/3` leaf holds) | `3/3 -> 0/3` | `$0.0039 / $0.0059 / $0.0066` | **`advance`** (`promising`) |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`PCPPPPPPPF`) | `6/10` (`CPCPCPPPPF`) | **`9/10` (`PPPPPPPPPF`)** | `+0/-0` (`+1 C->P`) | **`+3/-0` (`-58.2%` spend!)** | `3/3 -> 0/3` (`7 -> 0` total false holds) | `$0.0313 / $0.0444 / $0.0186` | **`hold`** (`8/10 -> 9/10` vs stock; `-40.6%` spend) |

### Key Mechanism Findings

1. **`21/21 (100%)` Shared-Upstream Completion & `100%` Eradication of Scoped-Test Tunnel Vision:** On `mistralai/mistral-5-nano`, builders ran only `node --test tests/unit/<module>.test.mjs` and called `finish` on Turn 3–4 across `3/7` shared-upstream tasks (`bt2-02`, `bt2-05`, `bt2-07`) plus `1/7` on `deepseek/deepseek-v4.1-flash-1214` (`bt2-07`). `rothermel-rdeps-unrun-test-cone-gate` intercepted every unverified cone (`7/7` holds had genuine unrun downstream affected suites), rescuing `100%` of those episodes (`16/21 -> 21/21`; the sole `1/10` miss on each model was isolated-leaf `bt2-10`'s dangling-`'P2DT'` regex edge case, unrelated to cross-file RDEPS).
2. **Why Unconditional Full-Suite Bans Harm `HY4.1 Flash` (`8/10 -> 6/10`, `+42.1%` Spend) While `RDEPS` Saves `-58.2%` Spend:** `HY4.1 Flash` proactively executed `unit + integrationA + integrationB` via targeted `run_check` commands while skipping `tests/unrelated/heavy-batch.test.mjs`. `unconditional-full-suite-prose-gate` falsely rejected `finish` on `7/10` `HY4.1` episodes (`3` leaves + `4` already-cone-complete shared tasks), pushing `3` episodes into late-turn CoT length cutoffs (`$0.0444`), whereas `rothermel-rdeps-unrun-test-cone-gate` recognized that `100%` of `RDEPS_transitive(changedFiles)` was already green (`0` false holds, `0` cutoffs, `9/10`, `$0.0186`).

---

## Limitations & Threats to Validity

- Static import-graph traversal sees relative `.js`/`.mjs`/`.ts` imports and re-exports; workspaces routing calls through dynamic `import(variable)`, event-bus string topics without shared module imports, or JSON/YAML config mutations need fallback rules when `changedFiles` includes non-module assets.

## Offline Reproduction & Verification

```bash
node research/interventions/unrun-affected-test-cone-finish-gate/check.mjs
node research/interventions/unrun-affected-test-cone-finish-gate/analyze.mjs
node research/trials/registry.mjs
```
