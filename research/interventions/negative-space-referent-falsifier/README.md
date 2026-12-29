# Negative-Space Referent Falsifier

## What failure did you observe, and where is the evidence?

In two-stage validation-and-resolution modules—where an identifier, coordinate, pointer, token, or URI is checked against a syntactic grammar and then resolved against a stateful store or dependency graph—frontier builders like Opus distinguish syntactically malformed identifiers from **syntactically valid identifiers referencing nonexistent, tombstoned, revoked, or dangling entities** (for example, Git well-formed nonexistent OIDs vs malformed OIDs, and Conan consumer references to missing or yanked packages). Workhorse builders often treat negative testing as a single bucket or share the same sub-partition boundary assumptions between implementation and self-authored tests.

We ran three linked prospective 4-arm paired trials (`120` live episodes total) across 10 unrelated 12-file Node.js v24 ESM workspaces on `meta/muse-ember-1.1` and `deepseek/deepseek-flash`:

1. [Trial 1 (`trials/ember-negative-space-referents/`)](trials/ember-negative-space-referents/observations.json): Explicit `userSpec` prompts enumerating all syntax and referent outcomes (`40` episodes on `meta/muse-ember-1.1`). Stock, `$0-LLM` advisory, and `$0-LLM` witness-gate all passed **`10/10`** (`0` false triggers, **`hold`**), whereas **`upfront-negative-space-prose` regressed to `8/10`** (`-2` losses to `unfinished_turn_cap`) while inflating output tokens by **`+23.5%`** (`97,209` $\to$ `120,066`).
2. [Follow-Up Trial 2 (`trials/ember-unprimed-negative-space-referents/`)](trials/ember-unprimed-negative-space-referents/observations.json): Un-primed `userSpec` prompts delegating outcome contracts to `src/diagnostics/summary.mjs` (`40` episodes on `meta/muse-ember-1.1`). Passes were `8/10` on `stock-build-loop`, `8/10` on `upfront-negative-space-prose` (`+14.1%` output tokens), **`10/10`** on `negative-space-twin-advisory` (`primary[1]`, **`+2 / -0`**, **`0.86x` cost/pass**, meeting the formal **`advance`** criterion), and `9/10` on `negative-space-twin-witness-gate`.
3. [Follow-Up Trial 3 (`trials/deepseek-negative-space-verification/`)](trials/deepseek-negative-space-verification/observations.json): Cross-model verification of the exact Trial 2 benchmark on official `deepseek/deepseek-flash` (`40` episodes). Passes fell from **`8/10`** on `stock-build-loop` to **`5/10`** on `upfront-negative-space-prose` (`+35.1%` output tokens), **`6/10`** on `negative-space-twin-advisory` (**`retire`**), and **`6/10`** on `negative-space-twin-witness-gate`.

## Which concept might explain the failure?

In Thomas J. Ostrand & Marc J. Balcer's [The Category-Partition Method for Specifying and Generating Functional Tests](https://doi.org/10.1145/62959.62964) (*Communications of the ACM*, 31(6), 1988) and Glenford J. Myers's *The Art of Software Testing* (1979), input domains factor into orthogonal syntax-validity and environment-referent categories: $(\text{Syntax} \in \{\text{valid}, \text{malformed}\}) \times (\text{Referent} \in \{\text{active}, \text{missing}, \text{inactive/tombstoned}, \text{dangling-2nd-hop}\})$. Collapsing all non-happy inputs into one `[error]` test cell leaves $(\text{Syntax}=\text{valid}, \text{Referent} \neq \text{active})$ unverified.

`negative-space-guard.mjs` looks for an assertion, a syntax error code and at least two semantic error codes across non-baseline tests. Strict mode in Trials 2 and 3 also requires every detected semantic code to appear. This lexical check does not link each code to a particular assertion or input.

## What exactly changes for the agent, at what moment, and what stays fixed?

- **What changes across the four arms**:
  - `stock-build-loop` (`primary[0]`): Standard 12-file ESM build loop (`read_file`, `grep_files`, `edit_file`, `run_shell_test` via `node --test`, `finish`) with no negative-space testing prose or runtime diagnostics.
  - `upfront-negative-space-prose`: Appends a static system-prompt section instructing the builder to test syntactically valid inputs referencing nonexistent, tombstoned, revoked, archived, out-of-scope, or dangling-target entities and verify distinct status/exit classifications.
  - `negative-space-twin-advisory` (`primary[1]` in Trials 2–3) adds a single `[modulator: missing-negative-space-referent-twin]` reminder when passing tests fall short of the lexical check.
  - `negative-space-twin-witness-gate` (`primary[1]` in Trial 1) adds the same reminder and can hold `finish` once if the check still fails.
- **At what moment**: Post-passing-test `tool_result` boundary (`evaluateNegativeSpaceTestRun`) and first `finish` call (`evaluateNegativeSpaceFinishGate`).
- **What stays fixed**: Identical 10 disjoint 12-file Node.js v24 ESM tasks per design (`60/60` negative-space mutants pass `verifyHappyAndMalformedProbe` yet fail `verifyNegativeSpaceReferentOracle` in `check.mjs`, `3` silent reversal controls), pinned OpenRouter `meta` route for `meta/muse-ember-1.1` (`strict: false`, `allow_fallbacks: false`) and official `https://api.deepseek.com` route (`deepseek/official`, `strict: true`, `thinking: enabled`, `reasoning_effort: "high"`) for `deepseek/deepseek-flash`, `<= 14` turns, and identical two-stage grading (`evaluator.mjs`).

## What improvement do you predict? Where could the same intervention cause harm?

- **Prediction**: Pre-registered across `plan.json` in all three trials (`minNetGains: 2`, `minImprovedTasks: 2`, `maxLosses: 1`): targeted `$0-LLM` negative-space twin reminders eliminate referent-conflation escapes without the output-token overhead of upfront prose.
- **Where it could cause harm**:
  1. Static upfront negative-space prose inflates reasoning and test-writing verbosity on every turn, pushing multi-file builds past the turn ceiling (`unfinished_turn_cap`), especially on sequential `marathoner` builders (`deepseek/deepseek-flash`).
  2. Lexical code-name coverage (`assertedSemanticCodes`) stays silent whenever a builder already writes one test per declared error code—even if the builder's test misses an intra-code boundary case (such as RFC-6901 `"/items/-"` or `"/items/01"`).

---

## Trial Results

### Summary Across All 3 Linked Trials (`120` Live Episodes)

| Trial & Model (Pinned Route) | `stock-build-loop` (`primary[0]`) | `upfront-negative-space-prose` | `negative-space-twin-advisory` | `negative-space-twin-witness-gate` | Output Tokens (`stock` $\to$ `prose` $\to$ `advisory`) | Guard Triggers (`advisory` / `gate`) | Primary Decision |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Trial 1** (`ember-negative-space-referents`, Primed) — `meta/muse-ember-1.1` | **`10/10`** (`$0.0410`) | `8/10` (`$0.0511`) | **`10/10`** (`$0.0464`) | **`10/10`** (`$0.0475`, `primary[1]`) | `97,209` $\to$ `120,066` (**`+23.5%`**) $\to$ `109,747` | `0` / `0` | **`hold`** (`+0 / -0`) |
| **Trial 2** (`ember-unprimed-negative-space-referents`, Un-Primed) — `meta/muse-ember-1.1` | `8/10` (`$0.0532`) | `8/10` (`$0.0624`) | **`10/10`** (`$0.0570`, `primary[1]`) | `9/10` (`$0.0531`) | `132,134` $\to$ `150,785` (**`+14.1%`**) $\to$ `141,983` | `0` / `0` | **`advance`** (`+2 / -0`, `0.86x` `$/pass`) |
| **Trial 3** (`deepseek-negative-space-verification`, Un-Primed) — `deepseek/deepseek-flash` | **`8/10`** (`$0.1286`) | `5/10` (`$0.1763`) | `6/10` (`$0.1411`, `primary[1]`) | `6/10` (`$0.1341`) | `94,275` $\to$ `127,380` (**`+35.1%`**) $\to$ `102,602` | `1` / `0` | **`retire`** (`+0 / -2`) |

### Trigger counts and findings

1. **Prose used more output tokens in all three trials.** Relative to stock, passes fell from ten to eight in Trial 1, stayed at eight in Trial 2 and fell from eight to five in Trial 3. Across the trials, one stock episode and seven prose episodes hit the turn cap.
2. **The advisory never fired in Trial 2.** The arm met the formal `advance` criterion with two gains and no losses. Neither gain can be credited to a reminder. The only advisory reminder across all three trials occurred on `unprimed-uri-route-param-dispatcher` in Trial 3. No finish holds fired. These results do not support runtime promotion.
3. **The detector missed a JSON Pointer boundary error.** On `unprimed-json-pointer-patch-navigator`, stock Ember and all four DeepSeek arms returned `TARGET_NOT_FOUND` where the oracle expected `INVALID_ARRAY_INDEX`, despite `wroteNegativeSpaceTwinTest` being true. The oracle checks `/items/01` and `/items/-`. The observations do not show which inputs the builders tested. A future check could exercise those cases directly.

## Limitations

- Each task ran once per arm under a 14-turn cap. The study cannot estimate run-to-run variability.
- `src/diagnostics/summary.mjs` explicitly documented the repository's error codes; legacy repositories without centralized error-code contracts may trigger missing-code diagnostics at higher rates.

## Offline Reproduction & Verification

```bash
node research/interventions/negative-space-referent-falsifier/check.mjs
node research/interventions/negative-space-referent-falsifier/analyze.mjs
node research/trials/registry.mjs
```
