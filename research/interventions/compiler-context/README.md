# Can the compiler tell whether an edited value has a type constraint?

## Transfer gate

**Observed failure.** The [one-pass coverage screen](https://github.com/PathGuided/modulator/pull/673) made two false approvals outside its scored cases. Multiline comments hid a file directive and an ignored line. In the [disposable challenge](https://github.com/PathGuided/modulator/pull/671) a new error at end of file can be visible even when the edit is suppressed. A third failure needs no suppression. A changed value in an `any` slot can accept unrelated types without a diagnostic.

**Mechanism.** Test sensitivity at the changed expression using the trusted compiler's contextual type. Ask whether two specified sentinel values are assignable there, without changing the project. Combine the answer with program membership, effective check settings and the compiler parser's directive metadata. Compare ordinary Pi coverage, syntax alone, type information alone and simpler type filters.

**Host.** A host that already controls a trusted no-emit compiler program could attach the result as separate evidence at [Pi's TypeScript observation](../../../src/adapters/pi/observations.mjs). A successful command alone supplies no contextual type. Require a stable project and known changed expression locations. Do not load a repository-selected compiler, execute application code, alter a shell command or change runtime policy.

**Harm and test.** In fresh multi-file projects, compare predicted sensitivity with real compiler diagnostics on independent disposable copies. Include JavaScript with and without checking, permissive types, line and file suppression, and cross-file contracts. A checker may infer a different target after changing an argument or report an error away from the value. Refusing evidence on a good check also costs time. Even two detected corruptions cannot prove that a validly typed value is correct.

## What the experiment measures

**Advance only to broader offline tests on both compilers.** A failure in a separate wrapped initializer rules out runtime credit from this prototype. The [registered experiment](trials/slots/plan.json) asks a narrow question. Would the compiler reject both the string `"offline"` and the boolean `false` at both edited numeric values? One edit changes a retry window, the other a transport setting. A correct negative means at least one replacement compiled. This can reflect an intentionally permissive API.

The [probe](probe.mjs) ran plain `tsc --noEmit` after two edits in each Git workspace. It then observed Pi's coverage result and queried the matching compiler API without changing the checkout. An independent CLI check made four disposable copies per case, changing one expression to one replacement in each. A detected error required a failed command and a matching assignment, argument or overload diagnostic on that line. One prediction covers all four attempts. The 24 variants share a project family. We did not count copies or compiler versions as independent projects.

The [predictor](context.mjs) asks the checker for each literal's contextual type and tests assignability of those two replacement types. It also reads the program's effective settings. Both versions use the **5.9.3 parser** for private directive data (`checkJsDirective` and `commentDirectives`). A small line walk applies those parsed directives to the supplied edit location. The final guard withholds credit from overloaded or generic calls because changing an argument can change the selected signature. The guard deliberately sacrifices some sensitivity.

## Results

The [scorecard](trials/slots/result.json) is identical across versions. Pi reports check coverage. Using that signal as a predictor here measures the gap between coverage and sensitivity. A false approval in this table does not imply a broken Pi coverage contract.

| Evidence | 5.9.3 correct / 24 | 7.1.2 correct / 24 | False approvals per compiler |
| --- | ---: | ---: | ---: |
| Pi coverage as a proxy | 10 | 10 | 14 |
| Membership, settings and parsed directives | 16 | 16 | 8 |
| Contextual assignability alone | 16 | 16 | 8 |
| Syntax checks and target other than any or unknown | 19 | 19 | 5 |
| Syntax checks and target rendered as number | 21 | 21 | 1 |
| Syntax checks and contextual assignability | 22 | 22 | 2 |
| Also decline unstable signatures | 23 | 23 | 0 |

On each compiler the guarded method gained 14 classifications and lost one against the proxy. Several distinctions matter.

- In an `any` or `unknown` slot the checked file permits both replacements. An untyped JS initializer also accepts both. With a JSDoc `number` annotation, the checker reports a numeric target even when JS checking is disabled. Both replacements then compile. Both are rejected when `checkJs` or an active `@ts-check` enables checking.
- The parser identified both the file pragma after a multiline license and the wrapped suppression. Even the case called `unrelated` suppressed its error. Its last comment line begins with `* @ts-ignore` before the explanatory prose.
- A string overload and a generic constraint both allow a different call after substituting `"offline"`. Withholding credit avoided both false approvals but lost the disjoint overload accepting only numbers and dates. The `number` shortcut also missed unions accepting `true` or `"automatic"`. Neither union accepts the two tested replacements.

### A diagnostic can land above the edit

In the [separate stress check](adverse.mjs) the literal moved to the line below the declaration. Both compilers reported TS2322 **on the declaration**, one line above the changed value. With `// @ts-ignore` above that declaration both invalid replacements compiled, while the guarded predictor still expected both errors. The stress check records this failure outside the registered scores. A numeric `-10` also passed with and without suppression. The two chosen probes cannot establish a nonnegative duration, arbitrary type safety or correct behavior.

## Cost and reproduction

| Compiler | Plain CLI ms | Separate API ms | Four validation copies ms |
| --- | ---: | ---: | ---: |
| 5.9.3 | 4,639 | 705 | 17,655 |
| 7.1.2 | 2,026 | 2,085 | 8,720 |

Totals cover 24 cases per version. API time is extra work after the plain command. It excludes module import and includes program creation, diagnostics and queries. The 7.1.2 API starts a native process per project. Validation time includes copying files. These serial timings do not estimate savings in ordinary builds. All 168 classifications per compiler were valid without cutoffs. There were zero model turns, $0 spent and $0 per correct prediction. No provider latency applies.

Use Node 24 and Git. Set `TS_FIVE` and `TS_SEVEN` to the absolute `bin/tsc` paths in trusted local TypeScript packages 5.9.3 and 7.1.2. Their API modules must be present alongside the binaries. Set `TMPDIR` for disposable checkouts. No package installation is part of the study.

```sh
cd research/interventions/compiler-context
node check.mjs              # two disjoint calibrations and diagnostic mutations
node analyze.mjs            # reproduce marks from saved observations
node analyze.mjs --replay   # repeat compiler and API measurements
node adverse.mjs            # demonstrate the misplaced diagnostic
```
