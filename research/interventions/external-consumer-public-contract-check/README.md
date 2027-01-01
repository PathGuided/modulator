# Study 32: External-Consumer Public Contract Check (`external-consumer-public-contract-check`)

## Motivation & Source
Post-`012` Experiment 1: when a specification defines sibling public entry points (for example, one entry point returning an envelope object containing a report field while a sibling standalone query entry point returns that report directly at the top level, or public `.d.ts` / JSON wire types alongside runtime exports), builders frequently share an internal wrapper assumption across both entry points and mask the discrepancy in unit tests via normalizing helpers (`r.report ?? r`) or partial field assertions. A single top-level return-shape mismatch halts multiple downstream external-caller checks immediately.

## Mechanism
Combines two lightweight, language-agnostic components (`0` mandatory finish holds):
1. **Pre-implementation external-consumer caller exercise**: Before modifying implementation internals, derive one direct external-caller test strictly from `<spec>` (and public `.d.ts` / wire contracts when present) that imports only the public package entrypoint, performs direct typed assignment, and asserts direct top-level properties on each sibling public entry point without fallback unwrapping helpers (`res.sub ?? res`).
2. **`$0` first-green `external-consumer-contract-audit` (`analyzeExternalConsumerContract`)**: Inspects test files, public entrypoints, and `.d.ts` declarations on the first green test run and delivers at most 1 non-blocking advisory bullet when tests mask sibling entry-point return shapes through fallback unwrapping helpers, omit direct top-level field assertions declared in `.d.ts`, or wrap top-level JSON structs inside an undocumented envelope key.

## Trial Design
- **Trial ID**: `brownfield-sibling-entrypoint-consumer-contract`
- **Models**: `deepseek/deepseek-flash`, `meta/muse-ember-1.1`
- **Repeats**: `2` (`8 tasks x 2 arms x 2 models x 2 repeats = 64 paired episodes`)
- **Metrics**: Full 4-stage external-consumer oracle pass rate (`P`/`F`), mean downstream external checks halted per mismatch (`0..4`), discriminating external-caller test authored rate, control false-prompt rate (`0%` required), turns, and USD spend.

## Interpreting the comparison

On the first four tasks the stock request asks for formatter coverage. The treatment adds explicit public contract work. Both models gained eight passes on those tasks, so the result measures the combined guidance and audit against that narrow request. It does not isolate the audit’s effect.

Both Ember control prompts led with a helper projection warning, one in JavaScript and one in Python. The JavaScript episode also recorded a declaration mismatch. The two prompts exceed the zero-prompt limit, so Ember remains on hold.
