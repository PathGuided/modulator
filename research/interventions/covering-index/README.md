# Can a landmark carry the evidence behind it?

## Transfer gate

In the [Bash choice calibration](https://github.com/PathGuided/modulator/pull/561), every builder requested a range, but none of six suggestions was followed exactly. All six requests on one report missed at least one required line, even though only three led to another pointer. The aggregate does not tell us which ranges the builders requested. The existing [landmark directory](../store-reference-landmark-toc/README.md) helps readers navigate. What if a builder could see both sides of a discrepancy before making that choice?

A [covering index](https://www.sqlite.org/queryplanner.html#covidx) includes data needed to answer a query. Here the hypothesis is that repetitive check output can be recognized by replacing digit sequences with one placeholder and counting equal lines. We can use the space saved by skipping common forms to show evidence farther from the flag. The index analogy does not predict which rows matter.

- In a Bash-only build, use the file-tool availability known in `src/harness/modulator.mjs` and the complete failed capture known in `src/harness/session.mjs`. At `src/transforms/store-and-reference.mjs` supplement a single flagged section in the first stored preview. Do this before any subsequent request, without modifying the stored file, running commands for the builder or changing the check observer. Test only the presentation step here.
- Require the full raw section to agree with the displayed landmark. Keep all stock text. Add up to 1,024 spare UTF-8 bytes of line-numbered tool output with an explicit gaps label. Start at the flag. Include later lines whose digit-normalized form occurs once in the section, in original order. Skip lines that do not fit. Abstain on ambiguous flags or an oversized anchor.
- Compare stock, forward and balanced edge excerpts and literal uniqueness under the same byte ceiling. No selector sees filenames as labels, expected values, arm outcomes or reference changes. Freeze the report, path, failed exit and shipped preview across active arms.
- Predict better coverage when routine checks differ only by number. A unique filename can consume space, a repeated comparison can be important and a resolved incident can precede the real fault. A false impression of completeness, newly exposed private text and added tokens remain risks even if the stock preview stays intact. Require controls for these failure modes before considering a builder trial.

## Exploratory evidence

A post hoc check on the earlier [window fixtures](../shell-report-window/reports.mjs) covered all three required strings on 2/2 calibration reports and 10/12 other reports. A forward excerpt covered 2/2 and 4/12. The selector skipped two ambiguous or oversized cases. Those artificial rows share a template by construction. Exclude all of them from the new comparison.

## [Registered result](trials/contract-reports/result.json)

**Retire the generic filter.** The candidate tied two simple alternatives. The [plan](trials/contract-reports/plan.json) required it to beat each one. A new landmark caption, a replay of a second read and recovery of clipped shell output are all outside this test.

| First pointer | P/F/I/C | Added UTF-8 bytes | Candidate gains / losses against row |
| --- | --- | ---: | ---: |
| Stock | 1/13/0/0 | 0 | 5 / 0 |
| Digit-normalized singleton | 6/8/0/0 | 3,983 | — |
| Forward | 6/8/0/0 | 9,109 | 2 / 2 |
| Alternating edges | 5/9/0/0 | 9,053 | 3 / 2 |
| Middle | 4/10/0/0 | 9,069 | 4 / 2 |
| Literal singleton | 6/8/0/0 | 9,109 | 2 / 2 |

The same 14 generated builds were used in every arm, with eight Git diff reports and six paired comparisons. In each, the [checker](verify.mjs) compares five client snapshots with five service snapshots, 60 routes per pair. It either reports expected and actual JSON lines for each route or invokes Git's unified diff on changed files. All reports fit the shell capture and cross the storage threshold. Each goes through the shipped storage transform with one fixed synthetic path. The [grader](fixtures.mjs) requires complete signed or labeled lines for **every** changed route, including both sides. It sees only the rendered result and the independently generated records.

The candidate gained `dev-js-01` and `dev-js-03` over forward. Routine diff context collapsed to repeated forms. It lost `dev-js-10` and `dev-js-11`. In the first, every expected line had the same shape and only the changed actual type stood out. In the second, replacing digits concealed a real change from 100 to 50. On `dev-js-05`, neighboring changes repeated each other's forms. On `dev-js-04`, distinct alphabetic paths kept the context rows unique. The middle control recovered both. All add-ons abstained on four reports with multiple flags, including a resolved incident. Stock already showed both sides on `dev-js-14`.

Every active arm had the same 1,024-byte ceiling. The candidate left more space unused. As a **post hoc** sensitivity check, giving the edge control only the bytes spent by the candidate on each report covered 2/14. Padding to the same serialized size adds no evidence. Byte savings do not establish token savings. The registered decision stands.

The deterministic study cost $0 and $0 per pass. There were no model turns, provider timings or cutoffs. This is one generated data model, two renderers and a fixed path. It tests visibility before any follow-up. It cannot tell us whether someone would notice the lines, fix the code, avoid an unnecessary read or trust a decoy. No runtime behavior changed.

## Reproduce

Use Node 24 and Git from the repository root.

```sh
node research/interventions/covering-index/check.mjs
node research/interventions/covering-index/analyze.mjs
```

The check verifies clean references, three independently detected mutations, missing and mismatched evidence, the byte ceiling and two disjoint calibration cases. Stock passed one and the candidate passed both. The analyzer reruns these checks, verifies the frozen schedule, regenerates the reports in disposable directories and compares the saved measurements. It makes no provider requests.
