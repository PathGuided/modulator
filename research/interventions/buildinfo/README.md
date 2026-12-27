# Can an ordinary incremental check identify stale generated inputs?

[The repository inventory study](https://github.com/PathGuided/modulator/pull/692) missed four compiler failures in hidden, skipped, oversized and unsupported sources. The [Next.js application template](https://github.com/vercel/next.js/blob/cc5ee160b1c22088e4f2092b8277e603854b9e08/packages/create-next-app/templates/app/ts/tsconfig.json) enables incremental checking without emitting JavaScript. It includes generated declarations under a hidden output directory. [Its ignore file](https://github.com/vercel/next.js/blob/cc5ee160b1c22088e4f2092b8277e603854b9e08/packages/create-next-app/templates/app/ts/gitignore) keeps those paths and build records out of Git. This is evidence of an eligible configuration. No incident rate is known.

The [TypeScript incremental compiler](https://www.typescriptlang.org/tsconfig/incremental.html) records a dependency graph for reuse. Apply selective invalidation to pending verification. A prior member with changed metadata might warrant a new check. A list of old dependencies cannot describe every future addition.

## Transfer gate

- In [Pi check observations](../../../src/adapters/pi/observations.mjs), after a verified ordinary project typecheck, read a bounded, local default build record if it exists and has a recognized format. Compare path metadata with a fresh observation on [resumption](../../../src/harness/session.mjs). No change to the command, no extra compiler call in the signal and no saved gate credit. A change requests another typecheck. Compare the current host digest, checking every time, listed files, direct sibling discovery and a combination.
- Observe only the existing project check and the compiler's own output artifact plus standard filesystem metadata. A deployable comparison needs a local fingerprint stored at verification, unavailable retroactively. Treat all manifest data as untrusted. Skip external libraries, reject unsafe local components, prohibit symlink traversal and send no paths, fingerprints or contents to a model. Never treat a match as proof.
- Exercise the two observation points on fresh Git repositories with an API, a client, a consumer and generated types. Run the unmodified project command before the pause. Independently grade after replacements, additions, deletions, metadata touches and benign excluded-output changes. A new route can appear in a previously empty directory, or a harmless cache operation can change a timestamp.
- Require two distinct clean calibration projects, a separate recheck after each transition on both compiler versions, and at least three rejected erroneous decisions before registration. A false alarm on every normal build would defeat the goal. Measure missed failures and excess work separately.

This differs from [the compiler inclusion screen](https://github.com/PathGuided/modulator/pull/673). It asks whether *later* files differ after a pause. The original check runs with ordinary arguments. A file list requested by changing that command is outside the comparison. The treatment collects no source text, uses no TypeScript API, runs no additional compiler and sends no path. Its prior fingerprint must be local and bound to a trusted check. Saved messages alone would not supply it.

In calibration both compiler versions detected one broken replacement and one harmless new cache entry. Stock anticipated one of those two outcomes and the combined signal anticipated both. Four defective decisions failed at least one case. A separate boundary check rejected unsafe and malformed records.

## Findings

**Hold on both compiler versions.** [The plan](trials/default/plan.json) and [results](trials/default/result.json) cover the same 24 transitions on TypeScript 5.9.3 and 7.1.2. Every decision matched across versions. These are two toolchains on one set of examples.

| Recheck signal | Correct on 5.9.3 | Correct on 7.1.2 | Requests per version | Missed failures of 14 | Healthy rechecks of 10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current input digest | 10/24 | 10/24 | 0 | 14 | 0 |
| Always check again | 14/24 | 14/24 | 24 | 0 | 10 |
| Metadata for listed files | 14/24 | 14/24 | 10 | 7 | 3 |
| Names in parent directories | 10/24 | 10/24 | 6 | 11 | 3 |
| Either change | 14/24 | 14/24 | 14 | 5 | 5 |

Both versions produced a usable prior observation in all 22 incremental settings. The two runs without incremental checking had no build record. Neither signal could anticipate the broken one.

- The file signal caught hidden, nested, oversized and declaration replacements. It also requested a rerun after a required import disappeared, since the previous file inventory could no longer be reproduced.
- Looking for direct siblings added two correct requests in known directories. It also flagged a new valid file and an excluded sibling. Refreshing unchanged bytes, changing a value legally and deleting the compiler cache accounted for the other three healthy rechecks.
- The combination missed four failures with a usable record. Three appeared in directories absent from the record. In the fourth, the file existed but the probe's conservative path filter skipped parentheses in a route group. This is a limitation of the prototype. A parsed record does not establish coverage of every member.
- The combined signal gained four decisions over stock, with nine wins and five losses. It gained none over listed metadata. Always checking again matched the score and missed no failures. Extra checks are a meaningful tradeoff only if the operator values fewer requests more than the missed errors. The study measures no savings.

## Limits and replay

[The probe](probe.mjs) uses synthetic checkout data and real Git. Each application changes a tracked client before the initial check. After the compiler passes, the production Pi observer confirms the ordinary `tsc --noEmit` command. The probe then changes only ignored files. Every stock digest stays constant. The independent grader discards build state and repeats the same compiler command. Any healthy outcome counts as an unnecessary request even if a semantic change deserves review. The policies share the two compiler runs for each setting. There were 48 compiler invocations per version in the main screen, no invalid cases or cutoffs, no model turns and $0 spent.

[The metadata comparison](policy.mjs) handles only the two tested formats at the default root path. It reads at most 2 MiB of the local build record and skips nonlocal library names. It limits local paths to 512, parent directories to 64 and directory entries to 4,096. It does not follow links in these stationary fixtures. The test assumes a quiescent workspace and a freshly produced record. A real deployment would also need to establish origin, prevent concurrent path substitution and bind a local observation to the verified revision. Missing prior evidence falls back to stock. Losing a usable record prompts a recheck. No generated source content is read by the signal.

Use Node 24.9 and Git with trusted `tsc` executables. Set `TS_FIVE` and `TS_SEVEN` to the absolute executable paths for TypeScript 5.9.3 and 7.1.2 respectively. Set `TMPDIR` to a disposable scratch directory. From the repository root run the following commands.

```sh
node research/interventions/buildinfo/check.mjs
node research/interventions/buildinfo/analyze.mjs
```
