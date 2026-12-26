# Can deterministic 1-hop Cone-of-Influence slicing replace full-file context in patch review?

**`Ember 1.1` matched `full-module` at 12/12 correct verdicts while spending 41.4% less per pass, but all four routes stopped short of advancement (`hold` on three routes, `retire` on `HY4.1 Flash`).** Across 144 prospective calls ($0.078011 total), deterministic 1-hop slicing ([`slicer.mjs`](slicer.mjs)) caught all 24 cross-function bugs across the four routes (zero false accepts) and trimmed prompt tokens by 40.1–40.6%. However, `full-module` already scored 47/48 at 354–427 lines, `diff-hunk` scored 11/12 on `Ember 1.1` (leaving `+1` instead of the registered `+2` gap over naive diff truncation), and `HY4.1 Flash` falsely rejected two valid patches under `cone-slice` (12/12 → 10/12). No model profile or runtime behavior changes follow from this trial.

## 1. Observed failure and evidence

Isolated review prompts face a context-granularity dilemma when a patch touches one entry point inside a 350–430 line multi-function module:

- **Passing only the local unified diff (`diff-hunk`, ±5 context lines)** strips untouched callees, shared constants, and shared-state co-mutators 200+ lines away. In [`trials/cone-review/observations.json`](trials/cone-review/observations.json), every model (`4/4`) falsely approved `warehouse-bug` under `diff-hunk` when the hunk omitted the definition of `selectDispatchableSkuLots`. That helper sorts by `receivedAtSec` (FIFO) instead of `expiresAtSec` (FEFO) 248 lines earlier. Compared with the full module, output token counts rose by a factor of **1.94× on `Ember 1.1`**, **3.21× on `DeepSeek V4.1`** (`15,672 → 50,364` output tokens, making `diff-hunk` **81.1% more expensive** in total USD than sending the entire file), and **5.24× on `Mistral 5 Nano`**.
- **Passing the entire module (`full-module`)** includes 12–18 unrelated sibling declarations per file, adding ~40% extra input tokens on every review call.

## 2. Mechanism: formal dependency projection vs. crowding analogy

- **[Clarke, Grumberg & Peled (1999), *Model Checking*, Ch. 10 (Cone of Influence Reduction)](https://mitpress.mit.edu/9780262032704/model-checking/)** and **[Weiser (1981), "Program Slicing," *IEEE Trans. Software Engineering*, SE-7(4), 352–357](https://doi.org/10.1109/TSE.1981.234538)**: variables and transitions outside the dependency cone of a target specification cannot affect its truth value. For a 1-hop intra-module cone with shared state, [`check.mjs`](check.mjs) proves behavioral equivalence directly in `node:vm`: executing the extracted `cone-slice` produces the exact same outputs and state mutations as `full-module` across all 12 tasks.
- **[Bouma (1970), "Interaction Effects in Parafoveal Letter Recognition," *Nature*, 226, 177–178](https://doi.org/10.1038/226177a0)** (visual flanker crowding): structurally homologous flankers degrade target discrimination in human vision. That part is an **analogy**, not established LLM evidence here—at 354–427 lines, `full-module` scored 12/12 on three routes and 11/12 on `DeepSeek V4.1`, showing no crowding collapse on files of this size.

## 3. What changes for the agent, and what stays fixed

Before dispatching the single-turn review request, [`slicer.mjs`](slicer.mjs) lexes the post-patch ES module in Node.js (zero extra LLM calls, handling comments, regex literals, and nested `${...}` template expressions), locates top-level declarations overlapping the unified diff, and retains in source order:

1. Changed top-level declaration(s),
2. Direct 1-hop module-level callees, constants, and shared-state bindings referenced by them, and
3. Co-mutators of those primary shared-state bindings anywhere in the module (for example, `sweepExpiredLeases` mutating `leaseRegistry` in `lease-bug`, which automatically exposes its coupled `expiryIndex`), plus constant bindings referenced by included declarations.

Unrelated sibling declarations are replaced by explicit line-range gap comments (`// ... [omitted N unrelated declarations (lines A-B)] ...`), shrinking module lines by **48.0–79.6%** across the 12 tasks. The six-clause specification (`C1`..`C6`), unified diff, JSON output schema `{"verdict":"accept"|"reject","clause":"C1"|..|"C6"|null}`, temperature (`0.2`), `max_tokens` (`24000`), and pinned OpenRouter providers remain identical across arms.

## 4. Predictions, potential harms, and paired results

The [frozen plan](trials/cone-review/plan.json) (`planHash` `d7c7876a473123b0e898183fdde5f452d51c28ba2863baa8e5c3713099a9fd83`) tested 12 tasks across six domains (`billing`, `lease`, `routing`, `authz`, `ratelimit`, `warehouse`), balanced 6 `-bug` and 6 `-ok`, strictly disjoint from calibration tasks. Advancement required `>=9/12` passes, `0` cutoffs, beating `diff-hunk` by `>=2` passes, and beating `full-module` either by `>=2` net gains (`losses <= 1`, non-increasing cost/pass) or by `>=25%` cost-per-pass savings with non-inferior accuracy (`passes >= full-module.passes`, `losses <= 1`).

Where 1-hop slicing can cause harm:
- **False rejections.** Under `cone-slice`, `HY4.1 Flash` rejected `ratelimit-ok` and `warehouse-ok`, and `Mistral 5 Nano` rejected `authz-ok`. All three passed with the full module. The trial varied both the visible code and omission markers, so it cannot isolate the effect of the markers.
- **Structural horizon limits:** 1-hop lexical slicing cannot trace 2+-hop pure helper chains, cross-file imports, dynamic property dispatch, or reflection.

| Model (pinned provider) | `full-module` passes | `diff-hunk` passes | `cone-slice` passes | `cone-slice` false A / false R / wrong C | Input token delta vs `full` | Cost / pass (`full` → `cone`) | Cost/pass saved vs `full` | Verdict |
| --- | :---: | :---: | :---: | :---: | ---: | --- | ---: | :---: |
| Ember 1.1 (`meta`) | 12/12 | 11/12 | **12/12** | 0 / 0 / 0 | −40.5% | $0.000318 → $0.000186 | **+41.4%** | `hold` |
| HY4.1 Flash (`tencent/fp8`) | 12/12 | 10/12 | 10/12 | 0 / 2 / 0 | −40.1% | $0.001056 → $0.001065 | −0.9% | `retire` |
| DeepSeek V4.1 (`pareto-inference/fp8`) | 11/12 | 9/12 | 11/12 | 0 / 1 / 0 | −40.3% | $0.000587 → $0.000593 | −1.0% | `hold` |
| Mistral 5 Nano (`mistral/contributor`) | 12/12 | 11/12 | 11/12 | 0 / 1 / 0 | −40.6% | $0.000225 → $0.000180 | +20.2% | `hold` |

Total charges by arm across all four routes were **$0.025634** (`full-module`), **$0.030999** (`diff-hunk` — highest spend despite smallest prompts due to reasoning output inflation), and **$0.021378** (`cone-slice`, zero cutoffs and zero replies marked invalid across all 144 calls).

### Why each route landed on its verdict

- **`meta/muse-ember-1.1` (`hold`)**: Cleared the 25% cost-savings gate easily (+41.4% savings per pass, 12/12 accuracy, zero regressions), and recovered `warehouse-bug` where `diff-hunk` gave a false approval. Held strictly because `diff-hunk` scored 11/12 (`+1` advantage rather than the pre-registered `+2` gap over `diff-hunk`).
- **`tencent/hy4.1-flash` (`retire`)**: Caught all 6 bugs under `cone-slice`, but regressed by 2 false rejections on valid `-ok` patches (`12/12 → 10/12`), triggering the registered retirement threshold (`cone < full - 1`).
- **`deepseek/deepseek-v4.1-flash-1214` (`hold`)**: Matched `full-module` (`11/12`, failing the same `ratelimit-ok` case) and beat `diff-hunk` by `+2` passes (`11/12` vs `9/12`) while cutting cost per pass by **54.4% relative to `diff-hunk`**, but output tokens rose slightly vs `full-module` (`15,672 → 22,063`), leaving net cost per pass vs `full-module` essentially flat (−1.0%).
- **`mistralai/mistral-5-nano` (`hold`)**: Reduced total USD by 26.9% and cost per pass by 20.2%, but lost 1 pass on `authz-ok` (`12/12 → 11/12`).

## 5. Limitations and offline reproduction

Modules were synthetic single-file ES modules (354–427 lines) with one draw per assignment (`repeats: 1`) and 1-hop intra-file dependencies. Testing on multi-thousand-line modules or multi-hop call graphs is needed to determine whether crowding appears at larger scales and whether 2-hop closure eliminates these false rejections.

The original grader could extract JSON from surrounding text and treated a missing `clause` as `null`. The current grader requires the two requested fields in a standalone JSON object. It accepts C5 or C6 for `ratelimit-bug` because the failed request both deducts tokens and reports the reduced balance. All 12 recorded answers cited C5. The analysis reproduces the original scores from normalized verdicts and clauses. Raw reply formatting cannot be rechecked.

Run these offline checks from the repository root:

```sh
node research/interventions/cone-of-influence/check.mjs
node research/interventions/cone-of-influence/analyze.mjs
node research/trials/registry.mjs
```
