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
