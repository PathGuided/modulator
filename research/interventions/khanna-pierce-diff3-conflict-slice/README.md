# Khanna-Pierce Diff3 Conflict Slice (Stage-1 `:1:<path>` Common-Ancestor & Cross-Branch Delta Decomposition)

## 1. What failure did you observe, and where is the evidence?

Under Git's default 2-way conflict style (`merge.conflictStyle = merge`), an unmerged file contains only two versions of each conflicted region: `<<<<<<< HEAD` (Ours, `A`) and `>>>>>>> incoming` (Theirs, `B`), omitting the **Stage-1 common ancestor `O`** (`git show :1:<path>`). Without `O`, a 2-way conflict block `(A, B)` is mathematically under-determined whenever one branch intentionally deletes a dangerous or deprecated element `x` from `O` while the other branch leaves `x` untouched from `O` and appends a net-new element `y` to the same block:
- Inside `>>>>>>> incoming`, **both** `x` (stale copy from `O` that `HEAD` intentionally deleted) and `y` (genuine addition by `incoming`) appear together, while **neither** appears inside `<<<<<<< HEAD`.
- From 2-way markers alone, an agent cannot distinguish `HEAD`'s intentional removal of `x` (such as removing `"*"` from CORS `ALLOWED_ORIGINS`, `"none"` from JWS `ACCEPTED_JWS_ALGS`, `"http:"` from webhook target schemes, `"image/svg+xml"` from inline image MIMEs, `"md5"` from password verifiers, `"x-internal-bypass"` from rate-limit headers, or `"ssn_last4"` from export columns) from `incoming`'s net-new addition of `y` (`"https://partner.portal.internal"`, `"EdDSA"`, `"mtls:"`, `"image/avif"`, `"argon2id"`, `"x-synthetic-canary"`, `"timezone"`).

Inspecting Modulator's current Git conflict rules in [`packs/stack/git/pack.json`](../../../packs/stack/git/pack.json) (`git-unmerged`, `lines 53–77`), [`src/detectors/git-status.mjs`](../../../src/detectors/git-status.mjs) (`GIT_STATUS_CHANGES`, `lines 75–84`), and [`src/adapters/pi/observations.mjs`](../../../src/adapters/pi/observations.mjs) (`RE_CONFLICT_MARKER` / `captureGitObservation`, `lines 60, 625–635`) confirms that Modulator currently delivers only generic prose (*"Preserve both sides’ intent, confirm ambiguous choices..."*) without extracting Stage-1 `:1:<path>` (`O`). Worse, instructing an agent to *"Preserve both sides’ intent"* on a 2-way conflict marker reinforces **naive block unioning**, resurrecting `HEAD`'s intentionally deleted vulnerabilities!

In our 90-episode trial (`trials/multifile-khanna-pierce-stage1-git-merge/`) across 10 real 13-file Git merge-conflict checkouts:
- Under `stock-2way-conflict-markers`, `mistralai/mistral-5-nano` issued `58` `git_inspect` calls (`git status`, `git log`, `git diff`) yet never queried `:1:<path>`, naively unioning both sides and **resurrecting `HEAD`'s deleted hazard on `7/10` tasks (`3/10` passes)**.
- Under `shipped-git-unmerged-prose` (`packs/stack/git/pack.json:70`), `mistralai/mistral-5-nano` increased `git_inspect` calls `+32.8%` (`58 -> 77`) and reasoning tokens `+33.2%` (`5,371 -> 7,152`), **yet still resurrected `6/10` deleted hazards (`3/10` passes)**.

## 2. Which concept might explain the failure?

- **Sanjeev Khanna, Keshav Kunal & Benjamin C. Pierce (2007), *"A Formal Investigation of Diff3"* (*FSTTCS 2007*, LNCS 4855, pp. 485–496):** Formalizes 3-way merge synchronization strictly as a function of the triple `(O, A, B)` anchored at the unique common ancestor `O`. Any 2-way projection `(A, B)` loses the symmetric difference `(O \ A)` vs `(B \ O)`, confounding `(x ∈ O, x ∉ A, x ∈ B)` (*deletion by `A`*) with `(x ∉ O, x ∉ A, x ∈ B)` (*insertion by `B`*).

*Distinguishing analogy from evidence:* Khanna-Kunal-Pierce's formal `diff3` theorem proves *why* Stage-1 `O` (`:1:<path>`) is information-theoretically required to separate deletions from insertions; whether pre-attaching a `$0-LLM` (`< 3ms`) `:1:<path>` base-delta + cross-branch sibling-importer slice outperforms both 2-way markers and Modulator's shipped `git-unmerged` prose is decided strictly by the paired 90-episode trial below.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

### Mandatory v2 Multi-File Transfer Gate

1. **Exact Modulator Integration Point:**
   - [`packs/stack/git/pack.json`](../../../packs/stack/git/pack.json) (`git-unmerged`, `lines 53–77`), [`src/detectors/git-status.mjs`](../../../src/detectors/git-status.mjs) (`GIT_STATUS_CHANGES`, `lines 75–84`), and [`src/adapters/pi/observations.mjs`](../../../src/adapters/pi/observations.mjs) (`RE_CONFLICT_MARKER` at `line 60` and `captureGitObservation` at `lines 625–635`) / post-`read` tool notes in [`src/adapters/pi/pi-hooks.mjs`](../../../src/adapters/pi/pi-hooks.mjs).
2. **100% Repo-Agnostic Observable Trigger (`$0-LLM`, `< 3ms`):**
   - Fires deterministically whenever `read_file` reads a checkout file matching `RE_CONFLICT_MARKER` (`/^(?:<{7}|>{7})(?:\s|$)/m`) inside an unmerged Git index:
     1. Queries real Git index stages `git show :1:<path>` (Base `O`), `git show :2:<path>` (`HEAD`), and `git show :3:<path>` (`incoming`).
     2. Formats `[Stage-1 Common Ancestor :1:<path>]`, `[Ours Delta (Base -> HEAD)]` (explicitly tagging `- <line> [INTENTIONALLY REMOVED ON HEAD — was in Stage-1 Base]` vs `+ <line> [ADDED/UPDATED ON HEAD]`), and `[Theirs Delta (Base -> incoming)]`.
     3. Queries `git merge-base HEAD MERGE_HEAD` + `git diff --name-status` to list sibling files modified exclusively on `HEAD` vs `incoming`.
   - Verified offline in [`check.mjs`](./check.mjs): `0` false positives on unconflicted files and `0` notes once conflict markers are resolved.
3. **Multi-File / Multi-Turn Realism:**
   - Evaluated in a multi-turn tool loop (`git_inspect` [`status`, `diff`, `log`, `show`, `merge-base`], `read_file`, `grep_files`, `edit_file`, `write_file`, `git_add`, `run_tests`, `finish`, `<= 7` turns, up to 4 batched actions/turn) across **10 real 13-file Git repositories** ([`evaluator.mjs`](./evaluator.mjs), [`tasks-part1.mjs`](./tasks-part1.mjs), [`tasks-part2.mjs`](./tasks-part2.mjs)) created via `git init`, base commit `O`, divergent `main` and `incoming` commits, and `git merge --no-commit --no-ff incoming` under `merge.conflictStyle = merge`.
4. **3-Mutant Grader Audit (`check.mjs`):**
   - Verified offline in [`check.mjs`](./check.mjs): `10/10` real `git merge` checkouts produce genuine conflict markers across `20/20` target files; `10/10` 3-way reference resolutions pass `100%`; `10/10` unit-test tampering patches fail `0%`; and `30/30` realistic multi-file merge mutants (`10` naive-union `resurrected_deleted_hazard` mutants, `10` take-Ours `Stage-2` mutants breaking `incoming` sibling callers, and `10` take-Theirs `Stage-3` mutants breaking `HEAD` sibling callers) fail `0%`.

### Arms Evaluated

- **`stock-2way-conflict-markers` (`primary[0]`):** Default Git 2-way conflict markers + Modulator's `diff-hygiene` 1-shot `finish` refusal when `RE_CONFLICT_MARKER` remains (`observations.mjs:634`).
- **`shipped-git-unmerged-prose` (`$0-LLM` matched-trigger active control):** Fires the exact `packs/stack/git/pack.json:70` `git-unmerged` prose reminder (`per_session: 1`) upon encountering unmerged status or conflict markers.
- **`khanna-pierce-stage1-base-delta-slice` (`primary[1]`, `$0-LLM`, `< 3ms`):** Appends the Stage-1 `:1:<path>` base `O` + `(O -> HEAD)` vs `(O -> incoming)` addition/intentional-deletion deltas + cross-branch modified sibling paths when reading conflicted files.

What stays fixed across all three arms: identical 13-file Git repositories, commit histories, tool schemas (including full `git_inspect` access to `:1:<path>` in all arms!), turn cap (`7`), `temperature: 0.2`, `effort: "low"`, and pinned OpenRouter provider routing (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Predicted improvement:** Near-complete elimination of `resurrected_deleted_hazard` merge errors and fewer redundant `git diff` / `git log` archaeology turns.
- **Nearby reversal / failure regimes:**
  1. **Add/Add (`AA`) Conflicts With No Stage-1 Ancestor:** When two branches independently create a brand-new file at the same path (`AA` status), Stage-1 `:1:<path>` does not exist (`buildStage1ConflictSlice` cleanly returns `null` and falls back without error).
  2. **Large File Whole-Module Rewrites:** On a 1,500-line file refactored top-to-bottom on one branch, dumping the full `:1:<path>` base would bloat context; production deployment must scope base lines to `±5` lines around each conflict hunk rather than the whole file.
  3. **Models Already Running Exhaustive `git log -p` / `git show` Archaeology:** If an endpoint already runs `10+` `git_inspect` commands per merge (`HY4.1 Flash` under `shipped-git-unmerged-prose`), pre-inlining Stage-1 slices saves `38%` of manual git calls without adding accuracy headroom (`10/10 -> 9/10`).

---

## Empirical Results (`trials/multifile-khanna-pierce-stage1-git-merge/`)

Pre-registered `planHash`: `928fa364c889a21e6a0946e9f709bf600c79ad6ad8a7e6f4d91f6658eea21b12` (`90` multi-turn episodes = `3` arms $\times$ `10` real 13-file Git merge tasks $\times$ `3` pinned low-cost endpoints at `effort: "low"`, total trial spend **`$0.046507`** vs `$0.30` budget; disjoint 2-task scratch calibration scored `3/6 = 50.0%` with `0` cutoffs).

### Paired Pass Rates, Resurrected-Deletion Elimination, Cost, and Valid Transition Matrix

| Model (Pinned Provider) | `stock-2way-conflict-markers` | `shipped-git-unmerged-prose` | `khanna-pierce-stage1-base-delta-slice` | Resurrected Deletions (`Stock -> Prose -> Diff3`) | Valid `F->P` / `P->F` vs Stock | Valid `F->P` / `P->F` vs Shipped Prose | Extra USD / Attempt vs Stock | Decision |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `0/10` (`$0.00258`) | `0/10` (`$0.00307`) | `0/10` (`$0.00335`) | `0 -> 0 -> 0` (`unresolved/I`) | `+0 / -0` | `+0 / -0` | `+$0.00008` | **`hold`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `3/10` (`$0.00524`, `$0.00175/pass`) | `3/10` (`$0.00578`, `$0.00193/pass`) | **`9/10`** (`$0.00482`, **`$0.00054/pass`**, **`0.31x`**) | **`7 -> 6 -> 0` (`-100%`)** | **`+6 / -0`** | **`+6 / -0`** | **`-$0.00004`** | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `8/10` (`$0.00645`, `$0.00081/pass`) | **`10/10`** (`$0.00817`, `$0.00082/pass`) | `9/10` (`$0.00704`, **`$0.00078/pass`**, `0.97x`) | `0 -> 0 -> 0` | `+2 / -1` | `+0 / -1` | `+$0.00006` | **`retire`** |
| **3-Model Cohort Total** | **`11/30` (`36.7%`)** | **`13/30` (`43.3%`)** | **`18/30` (`60.0%`)** | **`7 -> 6 -> 0` (`-100%`)** | **`+8 / -1`** | **`+6 / -1`** | **`+$0.00003`** | **`1 advance, 1 hold, 1 retire`** |

### Git Archaeology, Reasoning, and Failure-Mode Telemetry

| Model | Arm | Mean Turns | Manual `git_inspect` Calls | Resurrected Deletions | Unresolved Conflicts | Invalid Tool Turns (`I`) | Reasoning Tokens | Elapsed Latency |
| --- | --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek-v4.1-flash-1214` | `stock-2way-conflict-markers` | `7.0` | `27` | `0` | `3` | `7` | `1,047` | `85.4s` |
| `deepseek-v4.1-flash-1214` | `shipped-git-unmerged-prose` | `7.0` | `28` | `0` | `3` | `7` | `949` | `87.6s` |
| `deepseek-v4.1-flash-1214` | `khanna-pierce-stage1-base-delta-slice` | `7.0` | `21` | `0` | `2` | `8` | `864` | `79.7s` |
| `mistral-5-nano` | `stock-2way-conflict-markers` | `7.0` | `58` | **`7`** | `0` | `0` | `5,371` | `75.8s` |
| `mistral-5-nano` | `shipped-git-unmerged-prose` | `7.0` | `77` (`+32.8%`) | **`6`** | `1` | `0` | `7,152` (`+33.2%`) | `84.2s` |
| `mistral-5-nano` | `khanna-pierce-stage1-base-delta-slice` | **`6.2`** | **`26` (`-55.2%`)** | **`0`** | **`0`** | `1` | **`3,982` (`-25.9%`)** | **`63.7s` (`-16.0%`)** |
| `hy4.1-flash` | `stock-2way-conflict-markers` | `7.0` | `101` | `0` | `2` | `0` | `24,668` | `333.6s` |
| `hy4.1-flash` | `shipped-git-unmerged-prose` | `7.0` | `107` | `0` | `0` | `0` | `36,551` | `428.5s` |
| `hy4.1-flash` | `khanna-pierce-stage1-base-delta-slice` | `7.0` | **`66` (`-34.7%`)** | **`0`** | `1` | `0` | `30,218` | `373.0s` |

### Key Scientific Insights

1. **Empirical Proof of Khanna-Pierce Under-Determination on 2-Way Conflict Markers (`3/10 -> 3/10 -> 9/10` on `Mistral 5 Nano`):**
   - Even with full access to `git_inspect` (`58` manual git commands on `stock`, `77` on `shipped-git-unmerged-prose`), `Mistral 5 Nano` never queried Git index Stage-1 (`:1:<path>`), resurrecting `7/10` (`stock`) and `6/10` (`prose`) intentionally deleted hazards (`"*"` CORS wildcard, `"none"` JWT alg, `"http:"` webhook scheme, `"image/svg+xml"`, `"md5"`, `"x-internal-bypass"`, `"ssn_last4"`).
   - Appending the `$0-LLM` (`< 3ms`) Stage-1 `:1:<path>` base-delta slice eliminated **`100%` of resurrected deletions (`7 -> 0`)**, tripled passes to **`9/10` (`9/9 = 100%` of valid finishes, `+6 / -0` vs both stock and shipped prose)**, cut manual `git_inspect` calls **`-55.2%`** (`58 -> 26`, `-66.2%` vs prose), cut reasoning tokens **`-25.9%`** (`-44.3%` vs prose), lowered total USD **`-8.0%`** (`-16.6%` vs prose), and cut cost/pass to **`0.31x` (`-69.3%` lower)** vs stock and **`0.28x` (`-72.2%` lower)** vs `shipped-git-unmerged-prose`!
2. **Model-Route Divergence on Spontaneous Git History Archaeology (`HY4.1 Flash` vs `Mistral 5 Nano`):**
   - Unlike `Mistral 5 Nano`, `tencent/hy4.1-flash` spontaneously ran `10.1–10.7` `git_inspect` commands per episode (`git log -p`, `git diff`, `git show`), achieving `0` resurrected deletions across all arms and reaching `10/10` under `shipped-git-unmerged-prose` (`$0.00817`) vs `9/10` under `khanna-pierce-stage1-base-delta-slice` (`$0.00704`, `-13.8%` lower total USD, `-38.3%` fewer manual git calls, and `0.96x` lower $/pass than prose, but retired per active-control tie-break since `9 < 10`).

## Limitations

- Evaluated on 13-file Git repositories with 2 conflicted modules per checkout under a 7-turn cap (`effort: "low"`). Single-action `DeepSeek V4.1 Flash` exhausted the 7-turn window with unresolved conflicts or Turn-7 non-JSON replies (`0/10` across all arms, `hold`).
- Production integration should slice `±5` base lines around each conflicted hunk in `:1:<path>` rather than printing up to 45 base lines on large files.

## Offline Reproduction Commands

```bash
node research/interventions/khanna-pierce-diff3-conflict-slice/check.mjs
node research/interventions/khanna-pierce-diff3-conflict-slice/analyze.mjs
node research/trials/registry.mjs
```
