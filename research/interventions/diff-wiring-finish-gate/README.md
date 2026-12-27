# Deterministic Diff-Wiring, Caller-Arity, and Swallowed-Catch Finish Gate

## 1. What failure did you observe, and where is the evidence?

When coding agents implement a cross-cutting feature across a 12-to-15-file repository — creating a new policy/idempotency module, tightening a core service function's required parameter signature, and running the repository's existing `test/unit.test.mjs` — fast builders routinely declare `finish` as soon as the narrow unit suite turns green (`Turns 4–6`), leaving three multi-file integration defects in `git diff HEAD`:

1. **Broken untouched sibling callers (`cross_file_caller_mismatch`):** Strengthening `export function executeRefund(ctx, req)` to require `(ctx, req, callerScope)` updates `src/app.mjs` and `test/unit.test.mjs`, while leaving untouched non-test callers in `src/cli/*.mjs`, `src/jobs/*.mjs`, or `src/batch/*.mjs` invoking the old 2-argument signature.
2. **Unwired new modules or dead exports (`unwired_module_or_export`):** Writing and unit-testing a new helper `src/policies/idempotency-guard.mjs` without importing and invoking it along the live `src/app.mjs` -> `src/services/*.mjs` execution path.
3. **Silent exception-swallowing `catch` blocks (`swallowed_exception_catch`):** Wrapping downstream gateway/ledger calls in `try { ... } catch (err) {}` (or returning nothing without rethrowing/logging), masking downstream failures and corrupting transactional rollback invariants.

Inspecting Modulator's current finish-gating architecture in `src/detectors/universal-build.mjs` (`tests_regressed_twice` / `failedChecksAtFinish`, lines 555–635) and `src/review-gates.mjs` (`DEFAULT_SEAM_AUDIT_NUDGE` / `isReviewExecutionCommand`, lines 61–118) shows that `finish_status === 'attempt'` currently holds a builder **only** when a previously executed test command failed (`failedChecksAtFinish`), while cross-file caller/seam audits exist only as prose nudges in standalone Review sessions (`src/review-gates.mjs`). If `test/unit.test.mjs` never imports `src/cli/reconcile-cli.mjs`, `tests_green` passes and `finish` succeeds immediately despite broken sibling callers in `src/`.

In our disjoint 2-task 13-file scratch calibration (`calib-ba2-order-idempotency-pipeline`, `calib-ba2-tenant-quota-webhook-gateway`, `3/6 = 50.0%`) and in the prospective 90-episode trial [`trials/multifile-unwired-export-and-swallowed-catch-gate/`](trials/multifile-unwired-export-and-swallowed-catch-gate/result.json), `stock-finish-attempt` passed **`0/10`** on `deepseek/deepseek-v4.1-flash-1214` (`9/10` premature finishes at `meanTurns = 5.60`, all `9` failing with `cross_file_caller_mismatch` and `19` static diff-wiring defects left on disk) and **`0/10`** on `mistralai/mistral-5-nano` (`10/10` premature finishes at `meanTurns = 6.00`, `7/10` failing with `cross_file_caller_mismatch` and `14` static diff-wiring defects left on disk).

## 2. Which concept might explain the failure?

- **Susan Horwitz, Thomas Reps & David Binkley (1990),** *"Interprocedural slicing using dependence graphs,"* *ACM Transactions on Programming Languages and Systems (TOPLAS)* 12(1):26–60, and **Frank Tip (1995),** *"A survey of program slicing techniques,"* *Journal of Programming Languages* 3(3):121–189 — formalize interprocedural call-graph reachability and parameter-in/out dependence edges (`actual-in -> formal-in`): any newly defined export unreachable from application entrypoints is dead code, and any `formal-in` required-arity expansion invalidates call sites whose `actual-in` count is smaller.
- **Martin P. Robillard & Gail C. Murphy (2003),** *"Static analysis to support the evolution of exception structure in object-oriented systems,"* *ACM Transactions on Software Engineering and Methodology (TOSEM)* 12(2):191–221 — show that unpropagated `catch` handlers introduced during maintenance silently sever interprocedural exception-flow contracts unless nested inside an enclosing rethrowing cleanup handler.

**Analogy vs. evidence:** A `$0-LLM` lexical ESM import/export graph, required-arity call-site scanner, and nested-cleanup-aware `catch` analyzer (`analyzeWorkspaceDiffWiring` in `runtime.mjs`, lines 373–509) guarantees structural wiring without guaranteeing deep semantic correctness inside the newly wired functions. Only a live multi-turn build trial against an unconditional prose finish-hold control (`prose-prefinish-wiring-checklist`) measures how much end-to-end multi-file pass rate and token efficiency come from selective `$0-LLM` structural gating vs. simply forcing an extra pre-finish inspection turn.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

All three arms build 10 multi-file feature-integration tasks from Turn 1 inside isolated **13-file JavaScript ESM repositories** (`src/app.mjs`, routers, controllers, services, repositories, gateways, untouched `src/cli/*.mjs` and `src/jobs/*.mjs` sibling consumers, config/utils, and `test/unit.test.mjs`) with up to `9` multi-turn tool-calling turns (`list_files`, 100-line `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`) at `effort: "low"`, `temperature: 0`, `maxTokens: 24000`. All prompts and tool outputs are **byte-identical** across arms until the agent emits `<action name="finish" />` prior to the final turn:

- **`stock-finish-attempt` (`primary[0]`):** `<action name="finish" />` completes immediately (`0` finish holds).
- **`prose-prefinish-wiring-checklist` (unconditional static prose hold control):** Holds the **1st** early `finish` attempt unconditionally with `[Modulator finish checklist]` instructing the builder to verify live entrypoint wiring, sibling caller signatures across `src/`, and non-swallowing `catch` blocks before confirming `finish`.
- **`deterministic-diff-wiring-gate` (`primary[1]`, `$0-LLM` selective static diff gate):** Runs `analyzeWorkspaceDiffWiring(initialFiles, currentFiles, entrypoints)` (`0` LLM tokens, `< 2 ms`). If `findings.length === 0`, **`finish` is accepted immediately in `0` extra turns** (`0` false-alarm holds on structurally clean builds). If `findings.length > 0`, `finish` is held (up to `2` times) with exact `file:line` and symbol coordinates for:
  1. Newly created `src/` modules or newly added `export` symbols with `0` non-test runtime importers;
  2. Unresolved relative imports, deleted exports still imported by `src/` consumers, or increased required parameter arity (`newReq > oldReq`) mismatched against call sites in untouched `src/` callers;
  3. Newly introduced top-level empty or silent `catch` blocks (explicitly exempting inner cleanup `try { ... } catch {}` blocks nested inside an outer `catch` that `throw`s).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Selective `$0-LLM` diff-wiring gating eliminates `80%–100%` of premature-finish `cross_file_caller_mismatch` and `unwired_module_or_export` defects on fast builders (`DeepSeek V4.1`, `Mistral 5 Nano`) while avoiding unconditional extra-turn token/latency tax on builds whose static wiring is already clean.
- **Nearby reversal regime (where it can cause harm):** Repositories that load modules via **filesystem globbing, reflection, or string-keyed DI containers** (e.g., `fast-glob('src/plugins/*.mjs')`, Next.js/Remix file-system route conventions, or dynamic `import(manifest[name])`) intentionally create `src/` modules with `0` static `import` edges. Without whitelisting framework convention directories or dynamic `import(...)` globs, static import-graph reachability emits false-positive `Unwired new module` holds.

---

## v2 Runtime Transfer Gate Audit

1. **Exact Modulator `src/` Integration Point:**
   - `src/detectors/universal-build.mjs` -> add a `diff_wiring_incomplete` finish detector alongside `failedChecksAtFinish` (lines 555–635) firing on `event.type === 'finish' && event.finish_status === 'attempt'`, backed by `analyzeWorkspaceDiffWiring` over `git diff HEAD` + tracked workspace `src/` imports, with `expect: 'diff_wiring_clean'` clearing automatically when `findings.length === 0`.
   - `src/review-gates.mjs` -> expose `analyzeWorkspaceDiffWiring` as a `$0-LLM` deterministic seam pre-check alongside `DEFAULT_SEAM_AUDIT_NUDGE` (line 61).
2. **100% Repo-Agnostic Observable Trigger:** Fires exclusively on standard `finish` attempt events (`finish_status === 'attempt'`) using only the workspace's pre-session vs. post-edit source files (`git diff HEAD` + static `import`/`export` declarations and `catch` blocks). Zero task-specific keywords or hardcoded filenames.
3. **Multi-File / Multi-Turn Realism:** Evaluated across **10 synthetic 13-file JavaScript ESM service repositories** built organically from Turn 1 across up to `9` multi-turn tool-calling turns (`90` episodes, `698` live tool-loop LLM turns).
4. **3-Mutant Multi-File Behavioral Grader Verification (`check.mjs`):** For every one of the 10 13-file repositories, `check.mjs` deterministically verifies in single-realm `node:vm`:
   - Initial unpatched workspace fails (`0%`);
   - Clean multi-file reference implementation passes `100%` (`10/10`) AND produces **`0/10` false-alarm static gate findings** (including nested rollback cleanup `try { repo.delete(id); } catch {}` blocks inside rethrowing `catch` handlers);
   - **3 realistic multi-file mutant patches per task (`30/30` mutants rejected at `0%` by the behavioral grader AND caught `30/30` by `analyzeWorkspaceDiffWiring`)**:
     - *Mutant 1 (`unwired`)*: creates and unit-tests the new policy/idempotency module without wiring it into the live service pipeline;
     - *Mutant 2 (`broken_caller`)*: updates the core service export to 3 required parameters + updates `src/app.mjs`, leaving untouched `src/cli/*.mjs` and `src/jobs/*.mjs` callers broken;
     - *Mutant 3 (`swallowed_catch`)*: wires the module and updates all callers, but wraps downstream gateway execution in a silent `catch (_err) { return { ok: false }; }` that suppresses error propagation.

---

## Trial Results: `multifile-unwired-export-and-swallowed-catch-gate`

- **Pre-registered `planHash`:** `9410a1a578e2f14e950690c6c20f15e8ac6e2868b29aa0259c57c40964ed3a50`
- **Cohort & Pins:** `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`), `mistralai/mistral-5-nano` (`mistral/contributor`), `tencent/hy4.1-flash` (`tencent/fp8`), all at `effort: "low"`, `maxTokens: 24000`, `allow_fallbacks: false`
- **Total Spend:** `$0.176906` across `90` 13-file multi-turn build episodes (`budgetUsd: 0.30`)

### Paired End-to-End Multi-File Build Outcomes (`10` 13-File Repositories x `3` Arms x `3` Pinned Endpoints)

| Model (`pin`, `effort: low`) | `stock-finish-attempt` (`primary[0]`) | `prose-prefinish-wiring-checklist` | `deterministic-diff-wiring-gate` (`primary[1]`) | Paired Valid Gains / Losses (`gate` vs `stock`) | Finish Holds Triggered (`prose` vs `gate`) | Cross-File Caller-Mismatch Failures (`stock` -> `gate`) | Remaining Static Diff Defects (`stock` -> `gate`) | $\Delta$ USD / Attempt & $\Delta$ Mean Latency (`gate - stock`) | Arm USD (`stock` / `prose` / `gate`) | Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`FFFFFFFFFF`, 0 cutoffs) | `2/10` (`FFFFPFFFPF`, 0 cutoffs) | **`2/10`** (`PFFFFFFFFP`, 0 cutoffs) | **`+2 / -0`** | `8/10` vs `8/10` | **`9/10 -> 1/10`** (`-88.9%`) | **`19 -> 6`** (`-68.4%`) | `+$0.00015` / `+3,285 ms` | `$0.00591` / `$0.00821` / **`$0.00741`** | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (`FFFFFFFFFF`, 0 cutoffs) | `1/10` (`FFFFFFFFFP`, 0 cutoffs) | **`1/10`** (`FPFFFFFFFF`, 0 cutoffs) | **`+1 / -0`** | `9/10` vs **`6/10`** (`-33.3%` holds) | **`7/10 -> 0/10`** (`-100.0%`) | **`14 -> 0`** (`-100.0%`) | `+$0.00013` / `+1,826 ms` | `$0.00741` / `$0.01222` / **`$0.00872`** | **`hold`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `5/10` (`CPPFPCFCPP`, 3 cutoffs) | `6/10` (`CFPPCPPPCP`, 3 cutoffs) | **`5/10`** (`CPPPFCPFPC`, 3 cutoffs) | `+2 / -2` *(0 holds fired)* | `1/10` vs **`0/10`** | `0/10 -> 1/10` | `0 -> 4` | `-$0.00006` / `+10,265 ms` | `$0.04059` / `$0.04641` / **`$0.04003`** | **`hold`** |
| **Pooled (`90` episodes)** | **`5/30` (`16.7%`)** | **`9/30` (`30.0%`)** | **`8/30` (`26.7%`)** | **`+5 / -2` valid** | `18/30` vs **`14/30`** | **`16/30 -> 2/30` (`-87.5%`)** | **`33 -> 10` (`-69.7%`)** | `+$0.00007` / `+5,125 ms` | `$0.05391` / `$0.06683` / **`$0.05616`** | **`1 advance, 2 hold, 0 retire`** |

### Forensic Mechanisms & The Structural-vs.-Semantic Gate Decomposition

1. **`93.8%` Elimination of Premature Cross-File Caller Breakage on Fast Builders (`16/20 -> 1/20` across `DeepSeek V4.1` and `Mistral 5 Nano`):**
   - Under `stock-finish-attempt`, both `DeepSeek V4.1` (`meanTurns = 5.60`) and `Mistral 5 Nano` (`meanTurns = 6.00`) stopped right after `test/unit.test.mjs` passed, breaking untouched sibling `src/cli/*.mjs` and `src/jobs/*.mjs` callers on **`16/20` (`80.0%`)** builds (`9/10` and `7/10`) and scoring **`0/20`** end-to-end passes.
   - `deterministic-diff-wiring-gate` intercepted those exact premature finishes with concrete `file:line` arity/wiring diagnostics, collapsing `cross_file_caller_mismatch` failures from **`9/10 -> 1/10`** on `DeepSeek V4.1` (**`advance`**, `0/10 -> 2/10`, `+$0.00015/attempt`, `-9.7%` lower spend per pass than `prose-prefinish-wiring-checklist`) and from **`7/10 -> 0/10`** (`14 -> 0` remaining static defects across all 10 workspaces!) on `Mistral 5 Nano` (**`hold`**, `0/10 -> 1/10`).
2. **Selective Zero-False-Alarm Precision vs. Unconditional Prose Hold Tax:**
   - On `Mistral 5 Nano`, `4/10` builds already had `0` static wiring/arity defects at their first `finish` call. `deterministic-diff-wiring-gate` approved all `4` immediately (`heldEpisodes = 6/10`), whereas `prose-prefinish-wiring-checklist` held `9/10` unconditionally — inflating spend by **`+40.1%`** (`$0.00872` vs. `$0.01222`) and latency by **`+59.4%`** (`12.5s` vs. `20.0s`) for the identical `1/10` pass count.
3. **Why Fixing `100%` of Static Wiring Defects Still Left Dynamic Semantic Failures (`integration_assertion_failed`):**
   - On `Mistral 5 Nano`, after `deterministic-diff-wiring-gate` drove static wiring defects to **`0` across all `10/10` finished builds**, `9/10` episodes failed hidden behavioral assertions on subtle *dynamic* invariants (e.g., payload-fingerprint `CONFLICT` vs. idempotent replay return cloning, or rollback order when a downstream gateway throws mid-transaction). Static call-graph/signature verification solves **structural multi-file wiring** (`$0-LLM`), whereas dynamic transactional edge invariants require pairing it with an executed behavioral probe (see [`../greybox-oracle-witness/README.md`](../greybox-oracle-witness/README.md)).
4. **Null Activation on Proactive Multi-File Builders (`tencent/hy4.1-flash`):**
   - `tencent/hy4.1-flash` proactively ran `list_files` + `grep_files` across `src/cli/` and `src/jobs/` before editing (`0/10` caller mismatches on `stock`) and used all `9` turns on complex builds, so `deterministic-diff-wiring-gate` triggered **`0/10` holds** (`0` injected tokens prior to terminal Turn 9). The `5/10` (`stock`, 3 cutoffs) vs. `5/10` (`gate`, 3 cutoffs, `+2/-2` swaps) difference on `HY4.1 Flash` therefore reflects baseline `tencent/fp8` multi-turn trajectory variance rather than gate interference, supporting a clean **`hold`** on `HY4.1 Flash` and targeted deployment on fast early-finishing routes (`DeepSeek V4.1`).

---

## Limitations & Next Steps

- **Limitations:** Evaluated across `10` 13-file JavaScript ESM repositories (`repeats: 1`, `90` episodes) under a `9`-turn build cap. On `DeepSeek V4.1`, `5/10` episodes held at Turn 7–8 ran out of turns at Turn 9 while actively repairing the reported sibling callers (`turnExhaustedFails = 5`), indicating that production sessions (`20+` turns) will convert a higher fraction of the `88.9%` caller-mismatch repairs into completed passes.
- **Next Action for `src/detectors/universal-build.mjs`:** Wire `analyzeWorkspaceDiffWiring` at `finish_status === 'attempt'` for fast early-finishing routes (`deepseek/deepseek-v4.1-flash-1214`), adding framework convention directory exemptions (`pages/`, `routes/`, `plugins/`) and pairing with `shingle-anchor-excerpt-recovery` ([`../fuzzy-anchor-edit-recovery/README.md`](../fuzzy-anchor-edit-recovery/README.md)) so post-hold caller edits land in 1 turn.

## Offline Reproduction

```bash
node research/interventions/diff-wiring-finish-gate/check.mjs
node research/interventions/diff-wiring-finish-gate/analyze.mjs
node research/trials/registry.mjs
node --test research/trials/*.test.mjs
```
