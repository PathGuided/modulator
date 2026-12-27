# Compiler-error cascade collapse

**Hold for all three models.** Neither arm produced a passing repair on the single TypeScript task. The collapsed arm cost about 2.4 times as much as the raw arm.

## Historical trial

Changing `User.username` to `string | undefined` causes six diagnostics across five files in the [fixture](fixture/). The trial compared raw compiler output with a summary intended to direct the model to the shared type. Each model had one attempt per arm.

| Model | Raw | Collapsed |
|---|---|---|
| HY4.1 Flash | 12 errors, symptomatic patch | 10 errors, no symptomatic patch |
| DeepSeek V4.1 | 8 errors, edited only the shared type file | Cut off at 24k tokens |
| Mistral 5 Nano | No files changed | No files changed |

The [observations](trials/cascade-collapse/observations.json) record $0.002255187 for raw and $0.0054814408 for collapsed. Only HY4.1 Flash edited files in both arms. One symptomatic patch in raw and zero in collapsed provide too little evidence to attribute the difference to the transform. The cause of the cutoff is unknown.

The original report describes a clean control and three rejected mutants using `!`, `??` and `any`. The grader and mutations are unavailable for replay. The [retrospective scorecard](trials/cascade-collapse/result.json) preserves the recorded grades. The next study could ask models to identify the faulty file before attempting a repair.

## Offline prototype

The original matcher missed the fixture’s named imports and split `updated.username` from `user.username`. The corrected [transform](transform.mjs) has only been checked offline. The historical trial cannot establish its effect on repairs.

A proposed host integration would pass non-pretty output from a failed TypeScript compile to `collapseCascade({ text }, { rootDir })`, using the compiler working directory as `rootDir`. The prototype reads local source files. Use trusted fixture diagnostics. It considers direct relative imports between files with errors and groups possibly undefined properties when they point to a single matching root. This heuristic does no type checking.

Run the regression test from the repository root.

```sh
node --test research/interventions/cascade-collapse/transform.test.mjs
```

The test uses the six diagnostics from TypeScript 5.9.3 (`tsc --noEmit --pretty false` in `fixture/`). It checks that the transform selects `src/types.ts` and collapses the other five diagnostics.
