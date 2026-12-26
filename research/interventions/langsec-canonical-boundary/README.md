# LangSec canonical recognizer firewalls against shotgun parsing

When a multi-method stateful service accepts messy real-world inputs—case and whitespace identifier aliases, mixed milliseconds and seconds, `-0` or boolean/empty-string numeric coercions, explicit `0`/`false` overrides versus `undefined` defaults, `"constructor"`/`"toString"` map keys, and overlapping or duplicate items inside batch mutations—models scatter ad-hoc normalization across individual methods. In a 2-task disjoint calibration probe (`artifact-tag-registry` and `split-expense-ledger`) across the four pinned OpenRouter workhorse routes, direct implementation passed 3/8 runs (37.5%). Models normalized identifiers on `put` while leaving `revokeBatch` or `audit` only partially normalized, clobbered explicit `0` with `||`, validated path prefixes (`startsWith('/')`) before replacing `\` with `/`, or leaked `-0` balances.

Language-Theoretic Security attributes cross-method parsing drift to **shotgun parsing**: mixing ad-hoc input recognition and sanitization throughout processing logic ([Momot, Bratus, Hallberg & Patterson, *The Seven Turrets of Babel: A Taxonomy of LangSec Errors and How to Expunge Them*, IEEE SecDev 2016](https://doi.org/10.1109/SecDev.2016.013); [Alexis King, *Parse, don't validate*, 2019](https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/)). Whereas [unit normalization](../unit-normalization/README.md) pre-converts mixed measurement tables on the host before prompting the model, this intervention tests whether instructing the agent itself to structure generated code around a total entry canonicalizer eliminates cross-method inconsistency bugs without an extra verification turn. That structural analogy only helps if single-shot synthesis gets the canonicalizer's internal ordering right without blowing up output length.

In [`trials/shotgun-parsing`](trials/shotgun-parsing/plan.json), every model receives the exact same ten polymorphic-input service specifications ([`services.mjs`](services.mjs)), deterministic `node:vm` oracle grader (using `Object.is` so `-0` never silently matches `+0`, plus prototype-collision and batch-aliasing checks), `maxTokens: 24000`, and fenced JavaScript output contract. Only the architectural guidance appended to the specification changes at generation time:

- `direct`: implement `createService(config)` directly from the specification.
- `defensive-everywhere` (active control): standard defensive-programming guidance instructing the model to validate, sanitize, and normalize inputs carefully inside every method and helper before operating on state.
- `canonical-recognizer-firewall` (primary candidate): enforce a two-layer LangSec boundary—(1) a single pure entry canonicalizer `canonicalizeOp(kind, raw)` that rejects non-finite/boolean/empty-string numeric coercions, trims/folds aliases, normalizes units and `-0` to `+0`, deduplicates/sorts batch entries, and resolves defaults via `=== undefined` into an immutable canonical object before any state read or write; and (2) `null`-prototype or `Map` core state methods that accept only canonicalized objects with zero ad-hoc input parsing inside core logic.

We predicted `canonical-recognizer-firewall` would beat both `defensive-everywhere` (primary comparison, registered rule: net valid gains ≥ 2 across ≥ 2 tasks, losses ≤ 1, cost-per-pass ratio ≤ 1.25) and `direct` by eliminating cross-method normalization drift while avoiding repeated per-method defensive boilerplate. The corresponding risk was that requiring an explicit two-layer `canonicalizeOp(kind, raw)` dispatcher in one turn could add structural overhead that over-rejects valid polymorphic aliases on compact models or triggers reasoning-token cutoffs.

## Results

The 120 paired calls (`4 models × 10 tasks × 3 arms`) cost **$0.192657** against a $0.35 budget ([`observations.json`](trials/shotgun-parsing/observations.json), [`result.json`](trials/shotgun-parsing/result.json)). **Hold on Muse Ember 1.1, DeepSeek V4.1 Flash, and Mistral 5 Nano; retire on HY4.1 Flash.** Pooled single-shot accuracy tied `direct` (`15/40` vs `15/40`, and `14/40` for `defensive-everywhere`). However, the three-arm contrast exposed a sharp structural difference between scattered defensive coding and centralized entry parsing:

| Model (pinned provider) | `direct` | `defensive-everywhere` | `canonical-recognizer-firewall` | Primary Δ (`vs defensive`) | Cutoffs (`dir / def / lang`) | Cost / pass (`def → lang`) | Decision |
| --- | ---: | ---: | ---: | ---: | :---: | ---: | :---: |
| `meta/muse-ember-1.1` (`meta`) | 6/10 ($0.0084) | 5/10 ($0.0093) | **6/10** ($0.0094) | +1 gain, 0 losses | `0 / 0 / 0` | $0.00185 → **$0.00157** (−15.4%) | `hold` |
| `tencent/hy4.1-flash` (`tencent/fp8`) | **2/10** ($0.0023) | **2/10** ($0.0027) | 1/10 ($0.0029) | 0 gains, 1 loss | `0 / 0 / 0` | $0.00135 → $0.00295 (+117.4%) | `retire` |
| `deepseek/deepseek-v4.1-flash-1214` (`pareto-inference/fp8`) | **4/10** ($0.0290) | 2/10 ($0.0477) | 3/10 ($0.0410) | +1 C→P, 0 losses | `2 / 8 / 3` | $0.02387 → **$0.01368** (−42.7%) | `hold` |
| `mistralai/mistral-5-nano` (`mistral/contributor`) | 3/10 ($0.0094) | **5/10** ($0.0170) | **5/10** ($0.0134) | 0 gains, 0 losses (+2 vs `direct`) | `0 / 0 / 0` | $0.00341 → **$0.00268** (−21.3%) | `hold` |
| **Pooled (40/arm)** | **15/40** ($0.0491) | 14/40 ($0.0767) | **15/40** ($0.0668) | +2 raw (+1 valid F→P), 1 loss | `2 / 8 / 3` | — | — |

### Key findings

1. **"Validate everywhere" causes severe CoT/output bloat and DeepSeek cutoff collapse (`2 → 8` cutoffs).** Telling an agent to validate, sanitize, and normalize inputs inside every method (`defensive-everywhere`) multiplied reasoning and output tokens across all four models. On `deepseek/deepseek-v4.1-flash-1214`, output tokens jumped from `130,973` (`direct`, 2 cutoffs, 4/10 passes) to `215,888` (`defensive-everywhere`, **8/10 24,000-token cutoffs**, collapsing passes to 2/10 at 3.29× cost per pass). Centralizing validation into a single `canonicalizeOp` firewall cut DeepSeek's cutoffs by 62.5% (`8 → 3`) and reduced cost per pass by 42.7% versus `defensive-everywhere`, though it still trailed `direct` by one task (`double-entry-journal-poster` finished without cutting off under `canonical-recognizer-firewall` but failed with `canonical-drift`, while `room-booking-rsvp` hit a cutoff).
2. **Centralized parsing matches `defensive-everywhere`'s +2/10 accuracy gain on Mistral 5 Nano at 21.3% lower cost, and avoids `defensive-everywhere`'s regression on Ember.** On `mistralai/mistral-5-nano`, both `defensive-everywhere` and `canonical-recognizer-firewall` rescued `package-channel-registry` and `double-entry-journal-poster` (`3/10 → 5/10` over `direct` with zero losses), but `defensive-everywhere` expanded output tokens by +83.5% (`76,263 → 139,975`), whereas `canonical-recognizer-firewall` used `109,338` output tokens—21.3% cheaper per pass than `defensive-everywhere` and 14.1% cheaper per pass than `direct`. On `meta/muse-ember-1.1`, `defensive-everywhere` actually introduced a cross-method `canonical-drift` regression on `double-entry-journal-poster` (`6/10 → 5/10`) that `canonical-recognizer-firewall` avoided (`6/10`, −15.4% cost per pass vs `defensive-everywhere`).
3. **Why prompt-only LangSec architecture stops short of `advance`: internal recognizer ordering bugs without executable feedback.** Across all 40 `canonical-recognizer-firewall` runs, type-coercion and prototype-collision traps were completely blocked (`coercionOrCollisionLeaks = 0/40`), and `tencent/hy4.1-flash` (`effort: "none"`) recorded `0/30` cutoffs. Yet the 22 non-cutoff failures split evenly between `validInputRejections` (`11`) and `canonicalDrift` (`11`). Even inside a single `canonicalizeOp(kind, raw)` function, single-shot generation frequently mis-ordered sub-steps (such as checking path prefix invariants before replacing `\` with `/` on `route-header-policy`, or rejecting valid polymorphic batch aliases on `job-lease-checkpoint` and `package-channel-registry`). On `tencent/hy4.1-flash`, extra dispatcher scaffolding raised `validInputRejections` from `5` to `7` (`2/10 → 1/10`), warranting `retire`.

## Limitations

- Single-shot evaluation (`repeats: 1` across 10 single-module JavaScript services) isolates architectural prompting from execution feedback; it does not test whether a focused unit or property check on `canonicalizeOp` rescues internal recognizer ordering bugs.
- Every task is a self-contained in-memory module graded in `node:vm`, so findings do not directly measure multi-file HTTP/CLI boundary refactors in existing TypeScript or Python repositories.

## Reproduce offline

Run these commands from the repository root (no API keys or network calls required):

```sh
node research/interventions/langsec-canonical-boundary/check.mjs
node research/interventions/langsec-canonical-boundary/analyze.mjs
node research/trials/registry.mjs
```

`check.mjs` deterministically verifies all 10 reference polymorphic service oracles, strict `-0` vs `+0` `Object.is` comparators, prototype-collision checks, and all 10 shotgun-parsing mutants (confirming each mutant passes basic happy-path calls while failing the polymorphic-consistency battery). `analyze.mjs` verifies pinned route attribution, charges, paired contrasts, and `result.json` reproducibility against `plan.json` (`d8e4c40603e172b6bf47978c365e2e1b5d7cf01772f26a16f253ca4278b32040`).
