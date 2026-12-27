# Denning Cross-File Source-to-Sink Taint Guard (`denning-crossfile-sink-taint-guard`)

## 1. What failure did you observe, and where is the evidence?

When implementing ordinary multi-file product feature tickets (adding dynamic `sortBy`/`sortDir` sorting, relative file export paths, archive inspection filenames, or nested tenant config overrides) in `src/services/*.mjs`, builders pass newly accepted request parameters into 1–2-hop direct or barrel-re-exported collaborators (`src/domain/index.mjs` $\to$ `src/repos/*.mjs`, `src/storage/*.mjs`, `src/runners/*.mjs`, `src/utils/*.mjs`). When those untouched downstream modules contain high-privilege sinks whose legacy callers only ever passed static constants—interpolated SQL `ORDER BY ${col}` clauses in `node:sqlite`, unconfined `path.join`/`resolve` filesystem I/O, `execSync(\`... ${arg}\`)` shell templates, or recursive `target[key] = src[key]` merges—benign feature unit tests (`test/unit.test.mjs`) pass `100%` green, and all existing structural post-edit guards (`#507` arity, `#541` return keys, `#550` async color, `#586` codegen provenance, `#614` exception contracts, `#633` JSON wire types, `#652` DDL schema diffs) stay completely silent.

In our [90-episode paired evaluation](trials/multifile-crossfile-sink-taint-slice/observations.json) across `10` 14-file Node.js v24 ESM repositories (`$0.05591` total spend), **`stock-edit-hook` scored only `7/30` (`23.3%`), shipping `23/30` (`76.7%`) exploitable 2-hop vulnerabilities** (`7/10` on `deepseek/deepseek-v4.1-flash-1214`, **`10/10 = 100%` exploitable sinks on `mistralai/mistral-5-nano` [`0/10` pass]**, and `6/10` on `tencent/hy4.1-flash`)—every single one passing `test/unit.test.mjs` green before calling `finish`.

## 2. Which concept might explain the failure?

- **Dorothy E. Denning (1976), ["A Lattice Model of Secure Information Flow"](https://doi.org/10.1145/360051.360056), *Communications of the ACM* 19(5):236–243** — Security and confinement invariants are end-to-end properties of the information-flow path from untrusted source parameters to privileged sinks (`SQL identifier`, `filesystem path`, `shell command`, `object prototype`), not local properties of either module in isolation. When source forwarding and sink execution sit in separate modules across a barrel boundary, local unit tests on the edited module observe only `low`-privilege functional equivalence while leaving `high`-privilege sink lattice transitions unchecked.
- **Mark Weiser (1981), "Program Slicing", *ICSE 1981*, pp. 439–449** — Forward 1–2-hop interprocedural slicing from newly forwarded dynamic call arguments to untouched sink expressions surfaces the latent confinement contract immediately on the `edit`/`write` turn at `$0-LLM` cost.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`taint-guard.mjs` $\to$ `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1596–1680`):**
  1. `stock-edit-hook` (`primary[0]`): Standard post-`edit`/`write` acknowledgment without cross-file parameter-to-sink taint slicing.
  2. `matched-trigger-sink-sanitization-prose` (active control): Fires on the **exact same `$0-LLM` 1–2-hop parameter-to-sink taint trigger** (`<= 4`/session, identical `(editedPath, sinkPath, sinkKind)` deduplication) with a 2-sentence generic security reminder (`[modulator: crossfile-sink-reminder]`) advising the builder to audit downstream helpers for SQL identifier interpolation, path confinement, shell interpolation, and recursive object merges—without naming the 2-hop sink `file:line` or code snippet.
  3. `denning-crossfile-sink-taint-slice` (`primary[1]`, `$0-LLM`, `< 2ms`): Emits `[modulator: crossfile-unvalidated-sink]` naming the exact untouched 1–2-hop downstream sink `file:line`, sink class (`sql_identifier_interpolation`, `filesystem_path_traversal`, `shell_command_injection`, `prototype_pollution_merge`), 4-line sink excerpt, and any existing workspace allowlist/confinement helper (`ALLOWED_*`, `execFileSync`, `realpath`/`relative` root check, `Object.hasOwn` key filter).
- **What stays fixed:** Identical 14-file Node.js v24 ESM repositories, identical tools (`list_files`, `read_file`, `grep_files`, `edit_file`, `write_file`, `run_tests`, `finish`), `maxTurns = 6`, `reasoning.effort = "low"`, `temperature = 0.2`, `maxTokens = 24576`, and pinned OpenRouter providers (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Surfacing the exact untouched 1–2-hop sink `file:line` and sink class on the edit turn eliminates Green-Unit-Test Tunnel Vision across all four sink classes, advancing pass rates over `stock-edit-hook` while matching or beating `matched-trigger-sink-sanitization-prose`.
- **Nearby harm / reversal regime:**
  1. **Already-Sanitized Wrapper Functions:** If an intermediate helper validates against a dynamic schema (e.g., `zod`/`ajv`) whose allowlist token pattern is unrecognized by the static guard check, firing a warning adds `~6` lines of redundant tool-result context (bounded by `(editedPath, sinkPath, sinkKind)` deduplication and `<= 4` deliveries/session).
  2. **Deep (`> 2`-Hop) or DI-Injected Sinks:** Static 2-hop ESM/barrel traversal stays silent (`0` false alarms, `0` protection) when sinks sit behind runtime dependency-injection registries or `>= 3` indirection hops.

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:** `src/adapters/pi/pi-hooks.mjs` (`onToolResult` post-`edit`/`write` `!isError` pipeline at `lines 1596–1680`), gated by `PI_MODULATOR_SINK_TAINT_GUARD !== '0'`, capped at `<= 4` deliveries/session, and deduplicated by `${editedPath}::${sinkPath}::${sinkKind}`.
2. **100% Repo-Agnostic Observable Trigger:** Compares `tracked.prevEditContent` vs current on-disk `nextText` on non-test JS/TS modules; fires only when a newly added/modified call forwards a non-literal expression into a 1–2-hop direct/barrel-resolved function containing an unguarded SQL template, path-join `fs` operation, shell-string `exec`/`execSync`, or unguarded dynamic-key recursive merge.
3. **Multi-File / Multi-Turn Realism:** Evaluated across `10` 14-file Node.js v24 ESM workspaces executing real `node:sqlite` `DatabaseSync`, `node:fs`, `node:child_process`, and prototype-merge exploit probes in live multi-turn tool loops.
4. **3-Mutant Grader Audit (`check.mjs`):** Verifies `10/10` `naivePatch`es pass `test/unit.test.mjs` (`100%`) while failing `security_boundary` (`0%`), `10/10` multi-file `referencePatch`es pass (`100%`), `10/10` open-DOF `altValidPatch`es pass (`100%`), test tampering fails (`0%`), and **`30/30` multi-file `mutantPatch`es fail (`0%`)**.

---

## Trial Results: `trials/multifile-crossfile-sink-taint-slice/`

- **Pre-Registration & Disjoint Calibration:** Disjoint 2-task scratch calibration (`calib-cc2-helpdesk-ticket-sqlite-sort`, `calib-cc2-tenant-theme-config-merge`; enforced disjoint by `FORBIDDEN_CALIB_RE` in `check.mjs`) verified non-ceiling stock baseline and `0` cutoffs before freezing `plan.json` (`planHash = 0dfb32047b04b3e927c1a01ac81ece3dc3feb162bf83348ca9eafabb2ad012ed`).
- **Total Prospective Spend:** **`$0.05591`** across `90` multi-turn episodes (`0` cutoffs, `0` invalid cells).

### Paired Per-Model Scorecard (`N = 10` 14-File Repositories per Model $\times$ `3` Arms = `90` Episodes)

| Pinned Model (`provider`) | `stock-edit-hook` (`primary[0]`) | `matched-trigger-sink-sanitization-prose` | `denning-crossfile-sink-taint-slice` (`primary[1]`) | Exploitable Sinks Shipped (`stock -> prose -> slice`) | Cost / Pass (`stock -> prose -> slice`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `3/10` (`$0.00303`) | `9/10` (`$0.00374`) | **`9/10` (`+6/-0`, `$0.00400`)** | `7 -> 1 -> 1` (`-85.7%`) | `$0.00101 -> $0.00042 -> $0.00044` (`0.44x` stock) | **`advance`** |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `0/10` (`$0.00230`) | `9/10` (`$0.00500`) | **`10/10` (`+10/-0`, `$0.00505`)** | **`10 -> 1 -> 0` (`-100%`)** | `n/a -> $0.00056 -> $0.00051` (`-9.1%` vs prose, `-9.3%` ms) | **`advance`** |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `4/10` (`$0.00591`) | `10/10` (`$0.01377`) | **`10/10` (`+6/-0`, `$0.01312`)** | **`6 -> 0 -> 0` (`-100%`)** | `$0.00148 -> $0.00138 -> $0.00131` (`-4.8%` vs prose) | **`advance`** |
| **Pooled (`30` pairs / arm)** | **`7/30` (`23.3%`, `$0.01124`)** | **`28/30` (`93.3%`, `$0.02251`)** | **`29/30` (`96.7%`, `+22/-0`, `$0.02216`)** | **`23 -> 2 -> 1` (`-95.7%`)** | **`$0.00161 -> $0.00080 -> $0.00076` (`-52.5%` stock)** | **`3 advance`** |

### Key Findings

1. **Unanimous `3-for-3 ADVANCE` (`7/30 -> 29/30 = 96.7%`, `+22` Gains / `0` Losses Across All 90 Cells):**
   - `23/23` (`100%`) of stock failures passed `test/unit.test.mjs` and shipped live 2-hop SQL injection, path-traversal, shell-injection, or prototype-pollution vulnerabilities.
   - `denning-crossfile-sink-taint-slice` eliminated **`95.7%` (`23 -> 1`, and `16 -> 0` across `Mistral` + `HY4.1`)** of shipped vulnerabilities while beating `matched-trigger-sink-sanitization-prose` (`29/30` vs `28/30`) at **lower pooled USD spend (`$0.02216` vs `$0.02251`)**.

## Offline Reproduction & Verification

```bash
node research/interventions/denning-crossfile-sink-taint-guard/check.mjs
node research/interventions/denning-crossfile-sink-taint-guard/analyze.mjs
node research/trials/registry.mjs
```
