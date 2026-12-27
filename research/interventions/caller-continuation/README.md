# Do stale exception warnings change a builder's next edits?

The [active hook](../../../src/adapters/pi/pi-hooks.mjs) can queue an exception warning when a producer changes before its callers in one batch. It can still name those callers after they are repaired. [Ordered edits](https://github.com/PathGuided/modulator/pull/694) reproduce this in the harness with Pi tools. [Parallel edits](https://github.com/PathGuided/modulator/pull/697) showed a risk in retracting those notes. A synchronous catch looks correct after an asynchronous change even though it cannot handle the rejected promise.

Test an intentionally narrow retraction before the next model turn. Require an exact synchronous producer change from returning null to throwing the exported class and a complete caller transformation preserving the old fallback and rethrowing other errors. Use only the initial and final source and the shipped warning. Keep the edit receipts. Omit the note only when all its callers qualify, otherwise keep the unresolved rows. Explicitly reject an async migration, incomplete binding, changed fallback or a rethrow in place of a fallback. Hold the remaining notes constant. Compare the shipped notification with selective retraction. A blanket deletion would remove a real caller in the mixed case.

Run an active headless build with a scripted batch of real native edits. Let each live builder inspect, edit, verify and submit the migration. One service already handles the new error everywhere. Another has a real outstanding caller. Compare repairs, edits to correct handlers, reads and shell requests, turns and dollars per exact passing build. A scoped source convention makes the desired adapter style explicit. The check script reads source as text. No submitted code runs.

The expected benefit is avoiding wasted work and accidental rewrites. A warning about a repaired file might be the only reminder to verify another file. Grade the full tree independently and keep existing tool, reasoning and submission conditions identical. Validate references and reject mutations before registration. These are two controlled ordered batches. They cannot establish incidence on unscripted starts, and savings alone at a ceiling are exploratory.

## Hold for DeepSeek and Mistral

Both stock arms passed both tasks. All four continuations of the partial migration repaired the remaining handler. The only failure came after removing both warning rows in the already complete service. Mistral issued two edits to previously changed files, leaving two files different from the required source. Both smoke checks passed. This is an exactness failure. The measurements cannot identify a behavioral defect or distinguish style from a semantic change.

| Model | Warning | P/F/I/C | Turns | Seeded reads | Seeded edits | Seconds | USD | USD/pass |
|---|---|---|---:|---:|---:|---:|---:|---:|
| DeepSeek | stock | 2/0/0/0 | 7 | 5 | 0 | 16.22 | 0.0003838 | 0.0001919 |
| DeepSeek | selective | 2/0/0/0 | 6 | 0 | 0 | 13.27 | 0.0004710 | 0.0002355 |
| Mistral | stock | 2/0/0/0 | 7 | 5 | 0 | 11.41 | 0.0006027 | 0.0003013 |
| Mistral | selective | 1/1/0/0 | 9 | 5 | 2 | 13.93 | 0.0009079 | 0.0009079 |

These are totals for one run of each of two services per model and arm. Seeded reads and edits count live requests for files already edited in the scripted batch, including the producer. Neither model had a failed tool result. DeepSeek saved five such reads and one turn with the filter but spent 23% more. Total spend was $0.00236532 over 29 completions. One comparison per task cannot separate the warning effect from sampling and cache variation.

The harness ran at 9667793d before #700. Each scripted batch triggered a real two-row note. The selective arm retained only the sync caller on stockroom and removed both rows on parcel. The runner compares first requests after removing that notification and normalizing elapsed time. The warning test is a narrow source pattern for a single exported synchronous lookup, a simple missing-input branch and one typed catch. The runner changes the delivered text in an otherwise unchanged harness. A runtime implementation would need to operate on the detector metadata. This pilot does not justify that change.

## Reproduce

From the repository root with native Pi tools installed, use the policy from [the precursor](https://github.com/PathGuided/modulator/pull/697). Set CALLER_POLICY to its research/interventions/handled-caller/policy.mjs if using another checkout. The loader checks the digest. Use the stated harness revision for the original interaction.

```sh
D=research/interventions/caller-continuation
(cd "$D" && shasum -a 256 -c freeze.sha256)
node "$D/check.mjs"
node "$D/score.mjs"
```

The offline check exercises both projects and arms, six mutations each and an async producer on both sides. A paid replication takes OPENROUTER_API_KEY and a new external log path as the argument to run.mjs. Pass that path to score.mjs to recompute measurements. Keep logs outside Git.
