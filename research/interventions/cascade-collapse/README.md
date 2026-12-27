# Compiler-Error Cascade Collapse ($0-LLM Host Transform)

**Hold. 0/6 pass rate on multi-file TypeScript fix task.** Behavioral signal: collapsed arm had 0 symptomatic patches vs 1 in raw arm — the transform influences fix approach. But collapsed cost 2.4x more and deepseek cut off.

## Transfer Gate (All 4 Passed)

1. **Integration point**: `src/transforms/cascade-collapse.mjs` — new transform on compiler stdout
2. **Repo-agnostic trigger**: tsc exit code ≠ 0 + `error TS` patterns — works on any TS project
3. **Multi-file realism**: 6 errors across 5 files from 1 root cause (type optionality change in shared module)
4. **Grader mutation audit**: Clean (0 errors) + 3 mutants (`!` assertions, `??` coalescing, `any` type) — all correctly rejected

## Mechanism

$0-LLM deterministic transform that:
1. Parses tsc output into structured errors
2. Builds import graph from source files
3. Identifies root-cause files (type definitions) vs downstream files (importers)
4. Groups errors by root-cause signature (error code + identifier)
5. Surfaces root causes with collapsed downstream summary

## Results

| Model | Raw | Collapsed |
|-------|-----|-----------|
| hy4.1-flash | F (12 errors, symptomatic patch) | F (10 errors, no symptomatic) |
| deepseek | F (8 errors, root cause only) | C (cutoff at 24k tokens) |
| mistral-5-nano | F (0 files modified) | F (0 files modified) |

**Pass rate**: 0/6 both arms. **Cost**: raw $0.0023, collapsed $0.0055 (2.4x).

## Key Observations

1. **Behavioral signal**: Collapsed arm had 0 symptomatic patches vs 1 in raw. The transform may reduce band-aid fixing.
2. **Collapsed cost 2.4x more**: deepseek cut off at 24k tokens on collapsed output — possible over-analysis.
3. **Task too complex**: Multi-file TypeScript fixes in single-shot may exceed model capabilities regardless of output format.
4. **Mistral format issue**: 0 files modified in both arms — output format instructions may need refinement.

## Next Steps

1. Simplify to single-file root-cause identification
2. Use multi-turn agentic setup (model can run tsc iteratively)
3. Investigate why collapsed output caused deepseek cutoff
4. Test on real dev benchmark repos (Go/Python/Rust) instead of synthetic TS fixture

## Offline Validation

```sh
node research/interventions/cascade-collapse/transform.mjs  # Transform unit test
# Grader audit: clean=0, mutant1=1, mutant2=1, mutant3=1 errors
```
