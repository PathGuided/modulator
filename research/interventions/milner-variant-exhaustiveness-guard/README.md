# Milner Variant Exhaustiveness Guard (`milner-variant-exhaustiveness-guard`)

## 1. What failure did you observe, and where is the evidence?

In JavaScript and type-stripped TypeScript (`node --test`), adding a new string-literal or enum variant $v_{\text{new}}$ (e.g. `'hardware_bound_mtls'`, `'cryogenic_ln2'`, `'shadow_mirror'`) to a domain module produces **zero compiler or runtime exhaustiveness error** across untouched sibling modules (`switch` statements falling into `default:`, object lookup tables returning `undefined`, `Set` classifiers returning `false`, and `===` chains). Because untouched sibling dispatch sites do not yet contain $v_{\text{new}}$ and often dispatch on raw string literals without importing the central enum module, grepping for $v_{\text{new}}$ returns `0` matches and import-edge post-edit guards stay silent.

In our [90-episode paired evaluation](trials/multifile-sumtype-exhaustiveness-slice/observations.json) (`$0.1226` spend across `10` 14-file Node.js ESM workspaces with `4` raw-literal dispatch sites each), `DeepSeek V4.1` (`10/10`) and `Mistral 5 Nano` (`8/10`) proactively searched for existing peer variant strings under `stock-edit-hook`, whereas `tencent/hy4.1-flash` missed `15` sibling dispatch sites (`5/10`, `3` cutoffs)—and emitting a **2-sentence generic exhaustiveness prose reminder (`matched-trigger-exhaustiveness-prose`) collapsed `HY4.1 Flash` from `5/10` down to `1/10` (`24` missed sites; pooled `23/30 -> 17/30`)** by triggering broad exploratory grep/read loops!

## 2. Which concept might explain the failure?

- **Robin Milner (1978), "A Theory of Type Polymorphism in Programming", *JCSS* 17(3):348–375; Luc Maranget (2007), ["Warnings for Pattern Matching"](https://doi.org/10.1017/S0956796807006223), *J. Functional Programming* 17(3):387–421** — Sum-type exhaustiveness checking identifies pattern matrices (`switch`, lookup records, `Set` classifiers) covering an existing constructor peer set $\{v_1, \dots, v_k\}$ (`k >= 2`) that omit newly introduced constructor $v_{\text{new}}$. Co-occurrence of `>= 2` sibling literals recovers latent sum-type dispatch sites across zero-import JS files in `< 2.6ms` at `$0-LLM`.

## 3. What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes (`exhaustiveness-guard.mjs` $\to$ `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1596–1678`):**
  1. `stock-edit-hook` (`primary[0]`): Standard post-`edit`/`write` acknowledgment.
  2. `matched-trigger-exhaustiveness-prose` (active control): Fires on the **exact same `$0-LLM` new-variant trigger** with a 2-sentence reminder naming $v_{\text{new}}$ and its peer variants without file/line slices.
  3. `milner-sibling-cooccurrence-exhaustiveness-slice` (`primary[1]`, `$0-LLM`, `< 2.6ms`): Scans untouched workspace modules for `switch` blocks, object lookup tables, `Set`/array classifiers, and equality chains co-occurring with `>= 2` peer sibling literals while lacking $v_{\text{new}}$, appending compact `path:Lstart..Lend` slices (`<= 4` deliveries/session).
- **What stays fixed:** Identical 14-file Node.js ESM workspaces, tools, `maxBuildTurns = 8`, `effort = "low"`, `temperature = 0.2`, `maxTokens = 32768`, and pinned OpenRouter providers (`allow_fallbacks: false`).

## 4. What improvement do you predict? Where could the same intervention cause harm?

- **Prediction:** Direct sibling-cooccurrence slices avoid the broad search churn of prose exhaustiveness warnings and rescue `HY4.1 Flash` cutoffs (`3 -> 0`).
- **Nearby harm / reversal regime:**
  - **Peer-Variant Lexical Salience Boundary (Extending `PR #550`):** Because the ticket and edited enum file visibly display existing peer literal strings (`'standard_tls'`, `'api_key_hmac'`), high-grep builders (`DeepSeek V4.1` `10/10` stock, `Mistral 5 Nano` `8/10` stock) already grep one peer literal to discover all `4` dispatch sites natively—so post-edit exhaustiveness slicing provides zero gain on `DeepSeek`/`Mistral` (`8/10 -> 7/10` noise on `Mistral`), whereas generic prose actively harms `HY4.1 Flash` (`5/10 -> 1/10` vs `7/10` slice).

---

## Mandatory Modulator `src/` Transfer Gates

1. **Exact Modulator Integration Point:** Evaluated for `onToolResult` post-`edit`/`write` in `src/adapters/pi/pi-hooks.mjs:1596–1678` (held/retired per model route below—do **not** enable on `DeepSeek`/`Mistral`, and never ship prose exhaustiveness reminders).
2. **100% Repo-Agnostic Observable Trigger:** Diffs cohesive literal groups (`[...]`/`Set`, `switch` `case`s, object lookup keys, multi-branch `===`) between `prevEditContent` and `nextText` for newly added variant tokens with `>= 2` pre-existing peers.
3. **Multi-File / Multi-Turn Realism:** `10` 14-file Node.js ESM repositories (`4` untouched zero-import sibling dispatch modules per repo) in an `8`-turn build loop.
4. **3-Mutant Grader Audit (`check.mjs`):** `10/10` 14-file reference solutions pass (`100%`), `40/40` multi-file + test-tamper mutants rejected (`0%`), `10/10` Milner slices verified exact (`max 2.60ms`).

---

## Trial Results: `trials/multifile-sumtype-exhaustiveness-slice/`

- **Frozen `planHash`:** `55d868861c14d3023d997d91b5bec7bdb6fcd2137da405b8760b9da5618aecff` (disjoint 2-task scratch calibration completed prior to freezing `plan.json`; prospective spend **`$0.1226`** across `90` episodes).

| Pinned Model (`provider`) | `stock-edit-hook` (`primary[0]`) | `matched-trigger-exhaustiveness-prose` | `milner-sibling-cooccurrence-exhaustiveness-slice` (`primary[1]`) | Missed Dispatch Sites (`stock -> prose -> slice`) | Total USD (`stock -> slice`) | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | `10/10` (`$0.0064`) | `9/10` (`$0.0065`) | **`10/10` (`$0.0068`)** | `0 -> 0 -> 0` | `$0.0064 -> $0.0068` (`-6.3%` ms) | **`hold`** *(10/10 ceiling)* |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | `8/10` (`$0.0090`) | `7/10` (`$0.0089`) | `7/10` (`$0.0092`) | `0 -> 0 -> 0` | `$0.0090 -> $0.0092` | **`retire`** *(`+1/-2`)* |
| `tencent/hy4.1-flash` (`tencent/fp8`) | `5/10` (`$0.0362`, `3C`) | `1/10` (`$0.0150`, `1C`) | **`7/10` (`$0.0247`, `0C`)** | **`15 -> 24 -> 10`** | **`-31.8%` USD, `-26.9%` ms, `+7/-1` vs prose** | **`retire`** *(`2 > maxLosses=1` vs stock)* |
| **Pooled (`30` pairs / arm)** | **`23/30` (`76.7%`, `$0.0516`, `3C`)** | **`17/30` (`56.7%`, `$0.0303`, `1C`)** | **`24/30` (`80.0%`, `$0.0407`, `0C`)** | **`15 -> 24 -> 10`** | **`-21.1%` USD, `3 -> 0` cutoffs** | **`1 hold, 2 retire`** |

### Key Findings

1. **Peer-Literal Lexical Salience Explains High `DeepSeek` (`10/10`) & `Mistral` (`8/10`) Stock Baselines:** Unlike `return null -> throw` (`#610`/`#614`) or `:param` $\leftrightarrow$ `` `${id}` `` HTTP routes (`#643`/`#647`), adding a variant to an existing enum exposes `>= 2` verbatim peer strings in the edited file that `DeepSeek` and `Mistral` spontaneously grep (`0` missed dispatch sites on stock!).
2. **Prose Exhaustiveness Reminders Are Severely Harmful on `HY4.1 Flash` (`5/10 -> 1/10`), While Slicing Eliminates `100%` of Cutoffs (`3 -> 0`) at `-31.8%` Spend (`5/10 -> 7/10`, `+7/-1` vs Prose):** Never ship prose exhaustiveness nudges; if revisiting for `HY4.1 Flash`, gate strictly to `finish`-time `unadapted_peer_dispatch` rather than mid-build `onToolResult`.

## Offline Reproduction & Verification

```bash
node research/interventions/milner-variant-exhaustiveness-guard/check.mjs
node research/interventions/milner-variant-exhaustiveness-guard/analyze.mjs
node research/trials/registry.mjs
```
