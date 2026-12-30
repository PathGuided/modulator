# Study 8: Non-Destructive Representation-Consumer Sweep

**Wave 4 — Priority 1 Research Study**\
**Status:** Complete — **`advance` on both `deepseek/deepseek-flash` (`5/8 -> 8/8`, `f0=8/8`) and `meta/muse-ember-1.1` (`2/8 -> 5/8`, `f0=6/8`)**\
**Fallback preservation:** Confirmed in 35 of 48 final oracle runs. The other 13 are unknown. All 12 raw-by-spec controls passed.

---

## 1. Motivation (Microbenchmark 003 OPA Blind Spot)

In DeepSeek Microbenchmark 003, `src/adapters/pi/representation-consumer-sweep.mjs:182-214` (`v1`) returned `[]` on all four saved OPA patches (`002` F0/Final and `003` F0/Final) because it required the raw accessor to **disappear completely** from the edited file (`if (added.has(acc)) continue;`).

Real layered/overlay migrations almost never delete the raw accessor in sibling consumers — they use **non-destructive** patterns to preserve non-layered fallbacks:
1. **Direct replacement:** `- x.Raw()` -> `+ x.Effective()`
2. **Conditional fallback retention:** `if b.Layered { mods = b.EffectiveModules() } else { mods = b.ParsedModules() }` (or ternary `store.layered ? store.effectiveItems() : store.rawItems()`), matching `v1/tester/runner.go`.
3. **Post-read transformation wrap:** reading `mods := b.ParsedModules()` and passing `mods` into a pruning/rewriting helper within `±8` lines (`RewriteHiddenRuleRefsInModules(mods)`), matching `v1/repl/repl.go`.

Meanwhile, the unmigrated third entrypoint in another directory (`cmd/deps/deps.go` or `src/cli/audit.mjs`) continues feeding raw data into compilation/analysis.

---

## 2. Offline Multi-Repo Recall & Hard-Negative Precision (`check.mjs`)

[`prototype/non-destructive-sweep.mjs`](./prototype/non-destructive-sweep.mjs) parses `git diff -U6 HEAD` hunks using only QuickJS-safe `node:fs` + `execFileSync` (no V8/Node runtime hooks).

### Precision Guardrails
- Filters benign fallbacks (`if err != nil`, `cacheHit`, `config`/`default`, `env`) and pure debug/logging hunks (`fmt.Print`, `console.log`, `log.Info`).
- Requires multi-site evidence (`>= 2` production files) **or** (`>= 1` consumer file + a newly added domain-filtering helper in the diff).
- Filters out internal non-sink utilities (requires an entrypoint directory or a consequential operational sink such as `Compile`/`Eval`/`Deps`/`Analyze`/`Build`/`Check`/`Audit`/`Digest`/`Lint`/`Query`).
- Strips `import`/`package` lines before checking whether a test already exercises shadowed/layered behavior on that consumer (preventing false suppression when a non-layered test merely imports `../src/store/layered.mjs`).

### Benchmark Results (`node research/interventions/non-destructive-representation-consumer-sweep/check.mjs`)

| Suite | Result | Details |
|---|---:|---|
| **Positive Fixtures (Multi-Language Recall)** | **5 / 5 (100%)** | OPA 002 Go (`ReadPoliciesFromStoreExcluding` + fallback), OPA 003 Go (`v1/tester` fallback + `v1/repl` post-read `RewriteHiddenRuleRefsInModules`), TypeScript (ternary fallback + post-read `filterShadowedItems`), Python (post-read `prune_shadowed_records`), Java (`if/else` fallback branch) |
| **Hard Negative Controls (False Positives)** | **0 / 12 (0% FP)** | Cache-hit ternary fallback, `if err != nil` fallback, config default, debug/logging dump, already-wrapped consumer, single-file unrelated edit, unrelated metrics call in hunk, test-only diff, all consumers migrated, internal non-sink `pretty_print.mjs`, stdlib `.slice` -> `.filter`, empty diff |
| **Live Repo Verification** | **8 / 8 (100%)** | 4 Go 1.26 repos + 4 Node ESM repos; baseline passes, `naivePatch` (conditional fallback + post-read wrap) fails oracle & triggers v2 sweep on all 6 unmigrated tasks, `referencePatch` passes oracle including non-layered fallback |

---

## 3. Blinded 3-Arm Paired Build Trial (`48` Episodes)

- **Workspace blinding:** Neutral `ws-*` temporary repos with cross-directory OPA topology (`v1/eval` + `v1/run` vs `cmd/<third>` in Go 1.26; `src/runtime/query` + `src/runtime/export` vs `src/cli/<third>` in Node ESM), plus 5 filler commands/CLI files and 2 raw-by-spec controls (`ndrs-07`, `ndrs-08`).
- **Stock calibration pilot:** `1/8 (13%)` stock pass rate (`deepseek/deepseek-flash` `1/4`, `meta/muse-ember-1.1` `0/4`).
- **Arms:**
  - `stock-build`: Control (`0` notes, `0` holds).
  - `arm-a-zero-hold-public-equivalence`: **0 holds**, 1-shot first-green `tool_result` public-equivalence question (*"Do sibling public operations see the same effective input on a shadowed/layered case? ... do NOT remove legitimate non-layered fallbacks or raw-by-spec diagnostic endpoints"*).
  - `arm-b-reviewer-only-audit`: Returns one deterministic sweep note to the original builder after F0, filtering explicit raw-by-spec exceptions. The audit uses zero pre-F0 turns.

### Results ([`trials/brownfield-blinded-non-destructive-sweep/result.json`](./trials/brownfield-blinded-non-destructive-sweep/result.json))

| Model | Arm | Final Pass | F0 Pass | Pre-F0 Turns (Total) | Fallback Confirmed | Raw-by-Spec Controls | Cutoffs | Spend | Decision vs Stock |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|
| `deepseek/deepseek-flash` | `stock-build` | `5/8` | `5/8` | `43` (`43`) | `5/8` | `2/2` | `0` | `$0.03594` | — |
| `deepseek/deepseek-flash` | **`arm-a-zero-hold-public-equivalence`** | **`8/8`** | **`8/8`** | **`47` (`47`)** | **`8/8`** | **`2/2`** | **`0`** | **`$0.03592`** | **`advance`** (`+3` net, `0` reg) |
| `deepseek/deepseek-flash` | `arm-b-reviewer-only-audit` | `7/8` | `4/8` | `46` (`54`) | `7/8` | `2/2` | `0` | `$0.03922` | (`+2` net, `0` reg) |
| `meta/muse-ember-1.1` | `stock-build` | `2/8` | `2/8` | `97` (`97`) | `2/8` | `2/2` | `0` | `$0.02739` | — |
| `meta/muse-ember-1.1` | **`arm-a-zero-hold-public-equivalence`** | **`5/8`** | **`6/8`** | **`112` (`112`)** | **`6/8`** | **`2/2`** | **`1`** | **`$0.03060`** | **`advance`** (`+3` net, `0` reg) |
| `meta/muse-ember-1.1` | `arm-b-reviewer-only-audit` | `4/8` | `2/8` | `92` (`123`) | `7/8` | `2/2` | `4` | `$0.03047` | (`+2` net, `0` reg) |

Total trial spend: **`$0.19954`** across `48/48` episodes (`0` invalid episodes).

---

## 4. Key Findings & Graduation Recommendation

1. **0-Hold First-Green Arm A (`13/16`, `f0=14/16`) Beat Both Stock (`7/16`) and Post-F0 Audit Arm B (`11/16`):**
   - On **DeepSeek Flash**, Arm A reached **8/8 F0 (`+3` net gains, `0` regressions)** at **-$0.00002 vs stock** and only **`+0.5` turns/task** (`43 -> 47` pre-F0 turns).
   - On **Ember 1.1**, Arm A lifted F0 from **`2/8 -> 6/8`** (`5/8` final, `1` cutoff on `ndrs-06` where F0 already passed) while post-F0 Arm B had `4` turn-cap cutoffs and used `92` turns through F0 and `123` total.
2. **Fallback confirmed in 35 final oracle runs and all 12 raw-by-spec controls passed.** Four final oracle passes occurred in episodes marked as cutoffs, so the fallback column can exceed final passes. The original oracle could stop before the non-layered assertions, leaving fallback unknown in 13 episodes. Future runs grade the fallback independently when the full oracle fails and report build or runtime errors as unknown when they prevent measurement.
3. **Recommendation:** Graduate the 3-shape `git diff -U6` hunk detector (direct replacement + conditional `if/else`/ternary fallback + `±8`-line post-read transform wrap, with the `0/12` hard-negative filter and `0`-hold first-green framing) into `src/adapters/pi/representation-consumer-sweep.mjs`.

---

## 5. Reproduction

```bash
node research/interventions/non-destructive-representation-consumer-sweep/check.mjs
TRIAL_CONCURRENCY=4 node research/interventions/non-destructive-representation-consumer-sweep/runner.mjs --pilot
TRIAL_CONCURRENCY=4 node research/interventions/non-destructive-representation-consumer-sweep/runner.mjs
node research/interventions/non-destructive-representation-consumer-sweep/analyze.mjs
```
