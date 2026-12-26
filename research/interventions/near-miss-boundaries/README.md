# Structural near-miss boundary pairs

## Observed failure and evidence

When synthesizing temporal, interval, quantization, and tie-breaking algorithms against existing repository primitives, coding agents frequently miss off-by-one endpoint polarity (`<` vs `<=`), half-open `[a, b)` versus closed `[a, b]` host query semantics, signed half-even midpoint rounding (`-2.5` vs `-3.5`), and zero/empty boundary degeneracies. Tracing typical worked examples often leaves these defects intact because interior sample points satisfy both `<` and `<=` simultaneously. Earlier studies in this catalog either hit a ceiling when two already-written faulty functions were visible ([`contrastive-cases`](../contrastive-cases/README.md)) or supplied pre-labeled legacy boundary observations without letting the agent derive boundaries from the specification ([`schedule-boundaries`](../schedule-boundaries/README.md)). In our 2-task disjoint scratch calibration across the four pinned OpenRouter endpoints, direct single-pass synthesis (`direct`) passed 5/8 runs (`62.5%`, 0 cutoffs).

## Concept and source

Patrick Winston's structural concept-learning work showed that positive interior examples leave broad regions of predicate ambiguity, whereas **near-misses**—pairs $(x^-, x^+)$ differing along a single minimal dimension across a decision threshold—pin down exact structural predicates ([Winston, 1970, *Learning Structural Descriptions from Examples*, MIT AI Lab Technical Report AI-TR-231](https://dspace.mit.edu/handle/1721.1/6895), Ch. 5; [Marton, 2014, *Necessary Conditions of Learning*, Routledge](https://doi.org/10.4324/9781315816876) — Variation Theory contrast patterns). This transfers an instructional/inductive-learning concept as a pre-synthesis specification-probing scaffold; whether self-constructed $\epsilon$-near-miss pairs beat a matched 5-example chain-of-thought control on code generation is an open empirical question.

## Exact runtime change

Each assignment makes one single-turn request (`max_tokens: 24000`, `temperature: 0.2`) for `function solve(input)` in a fenced ```js``` block against a pre-loaded read-only host class:

- `direct`: Synthesize the ```js``` implementation directly from the specification.
- `worked-examples` (matched active CoT control): Before emitting the ```js``` block, construct 5 concrete worked input/output examples exercising the specification and pre-loaded host class and trace their expected outputs step-by-step.
- `near-miss-pairs` (Winston minimal $\epsilon$-boundary contrasts): Before emitting the ```js``` block, identify the 5 sharpest decision boundaries, interval endpoints, rounding midpoints, or tie-breakers across the specification and host class; for each, construct a minimal contrasting pair `(x-, x+)` differing by the smallest unit (`1 ms`, `1 cent`, tied vs `+1` key, threshold vs threshold `± 1`) across which the active branch or output flips, derive both exact outputs, and then emit the ```js``` block.

Model routes, sampling parameters, host classes, and the hidden 26-vector reference grader per task in [`tasks.mjs`](tasks.mjs) remain fixed across arms.

## Predicted improvement and potential harm

We predict `near-miss-pairs` will improve exact oracle pass rates over `worked-examples` and `direct` by forcing explicit resolution of closed-vs-half-open host seams, signed midpoints, and tie-break direction before code emission. Potential harms: (1) deriving 5 contrasting pairs (10 evaluations) increases output token cost and latency over `direct` and `worked-examples`; (2) if a model misreads a specification clause while deriving `(x-, x+)`, committing to the inverted polarity in prose can lock the defect into the generated implementation or crowd out global multi-step dataflow bookkeeping on smaller models.

## First trial results (`epsilon-boundary-contrasts`)

The prospective [plan](trials/epsilon-boundary-contrasts/plan.json) (`8ef416d5bf21ea35fce30d9a57ee80152a7725bd0bce34a0f4ae164b587eb266`), [120 anonymized observations](trials/epsilon-boundary-contrasts/observations.json) (120 API calls, `$0.093973` total against `$0.35` budget), and [scorecard](trials/epsilon-boundary-contrasts/result.json) compare `direct`, `worked-examples`, and `near-miss-pairs` across 10 interval, quantization, and DP boundary tasks on all four pinned OpenRouter routes.

| Model (pinned route) | `direct` | `worked-examples` | `near-miss-pairs` | Primary (`near-miss` vs `worked`) gains / losses | vs `direct` gains / losses | Mean output tokens (`direct` / `worked` / `near-miss`) | Cost per pass (`direct` / `worked` / `near-miss`) | Decision |
| --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |
| `meta/muse-ember-1.1` (`Meta`) | 10/10 | 9/10 | **10/10** | +1 / -0 (`1` `F->P`) | +0 / -0 | `1,554` / `2,757` / `2,685` | `$0.00056` / `$0.00111` / `$0.00097` | **hold** |
| `tencent/hy4.1-flash` (`Tencent`) | 7/10 | 7/10 | **9/10** | +3 / -1 (`2` `F->P`, `1` `C->P`) | +3 / -1 (`3` `F->P`) | `1,074` / `5,854` / `2,826` | `$0.00026` / `$0.00122` / `$0.00048` | **hold** |
| `deepseek/deepseek-v4.1-flash-1214` (`Pareto Inference`) | 9/10 | 9/10 | **6/10** | +0 / -3 (`0` valid) | +0 / -3 | `1,234` / `2,922` / `2,102` | `$0.00035` / `$0.00076` / `$0.00085` | **retire** |
| `mistralai/mistral-5-nano` (`Mistral`) | 10/10 | 6/10 | **8/10** | +4 / -2 (`0` `F->P`, `4` `C/I->P`) | +0 / -2 | `4,235` / `13,959` / `13,407` | `$0.00054` / `$0.00285` / `$0.00206` | **retire** |

### Key mechanistic findings

1. **Strong directional lift and token compression over `worked-examples` on `tencent/hy4.1-flash` (`effort: none`).** Full worked examples remained stuck at `7/10` (`+2` gains, `-2` losses vs `direct`) while inflating `hy4.1-flash` output tokens `5.5x` (`1,074 -> 5,854`, triggering a `24,000`-token cutoff on `sla-outage`). Minimal $\epsilon$-near-miss pairs cut output tokens by `51.7%` vs `worked-examples` (`2,826`), cut cost per pass by `60.8%` (`$0.00048` vs `$0.00122`), and reached `9/10` (`+3` `F -> P` gains on `modular-arcs`, `weighted-cooldown-dp`, and `shift-deadline` vs `-1` loss on `hunk-coalescer` against `direct`). Against `worked-examples`, one of its three paired gains (`sla-outage`) was a `C -> P` cutoff recovery, leaving net valid `F -> P` gain at `+1` (`2 - 1`), one short of the `+2` advancement bar (**hold**).
2. **DeepSeek lost three passes against each control.** Both controls scored 9/10 and `near-miss-pairs` scored 6/10. The losses against `worked-examples` were `modular-arcs`, `weighted-cooldown-dp` and `shift-deadline`. Against `direct`, the losses were `waterfill-apportion`, `weighted-cooldown-dp` and `shift-deadline`. The saved marks cannot establish whether the model committed to a mistaken interpretation in prose (**retire**).
3. **Mistral and Ember already passed all ten tasks with direct synthesis.** On Mistral, mean output rose from 4,235 tokens to 13,407 with near-miss pairs and 13,959 with worked examples. Worked examples yielded three invalid submissions and one cutoff. Near-miss pairs yielded one invalid submission and one failed grade (**retire** on Mistral, **hold** on Ember).

## Limitations

- The first `waterfill-apportion` vector uses `poolUnits: 100000000007`, seven above the prompt’s maximum of `100000000000`. The observations omit per-vector failures. The scorecard retains the original grades, but Ember’s sole `F -> P` and one of Tencent’s two `F -> P` gains against worked examples cannot establish improvement on supported inputs. The same caveat applies to DeepSeek’s loss on this task against direct synthesis. A replication should keep every pool within the stated range.
- Single draw (`repeats: 1`) across 10 single-module JavaScript specifications; `meta/muse-ember-1.1` and `mistralai/mistral-5-nano` hit a `10/10` ceiling on `direct` despite the `62.5%` scratch calibration probe, leaving room only to detect cost overhead and degradation on those two routes.
- Self-derived prose pairs `(x-, x+)` are unverified prior to code synthesis; pairing near-miss generation with an executable specification oracle is not possible without a pre-existing implementation.

## Offline reproduction

From the repository root, verify all 260 reference oracle vectors (including bitset and $2^N$ exhaustive subset cross-checks), pre-registered plan hash, provider attributions, cost sums, and per-model decisions offline (no API key or network access required):

```sh
node research/interventions/near-miss-boundaries/check.mjs
node research/interventions/near-miss-boundaries/analyze.mjs
node research/trials/registry.mjs
```
