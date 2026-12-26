# Can stack reminders rescue a patch?

The [first-action study](../../behavior/verification/findings.md) left little room to improve. When the models could pick from four next steps, one made no mistakes on pairs of valid answers and the other made very few. But recognizing a good next step does not tell us whether the resulting patch works.

These [development trials](../../trials/README.md) measure the files an agent submits after a risky edit or a failed command. Each project already contains some good work and at least one remaining defect. Some also contain a plausible mistake that can survive an apparently successful repair. The hypothesis is that naming this risk while the edit is visible will prevent more defects than a general instruction to check the work. The same warning could induce an unnecessary change.

| Enabled rule | What can go wrong | When the obvious correction would hurt | Control with that rule disabled |
| --- | --- | --- | --- |
| [Compose binding](trials/compose-port-binding/plan.json) | A client reconnects but other machines gain access to a private listener. | A kiosk or classroom needs remote access. | `docker-compose` |
| [Terraform address](trials/terraform-address/plan.json) | The output points to the new address but an existing registration loses its identity. | A reissue requires a fresh ID or the move already exists. | `terraform-plan` |
| [Django removal](trials/django-removal/plan.json) | The model and database schemas agree but existing values disappear. | Carrying old data into the new field could expose internal notes or transfer consent. | Silence |
| [Ruff package exports](trials/ruff-package-export/plan.json) | Removing an unused import breaks a supported Python entry point. | A retired alias must disappear from the wheel. | Silence |
| [pnpm workspace](trials/pnpm-workspace-root/plan.json) | The script and the file importing a new dependency live in different packages. | The root really owns the job or the right version is already present. | Silence |
| [OpenAPI inputs](trials/openapi-input-edit/plan.json) | The client generator consumes a document that another step overwrites. | Some projects maintain that document by hand. | Silence |

Each study has 12 synthetic projects, including four where the apparent remedy changes. Each route gets three attempts per task and condition. A task is the unit of evidence. The three attempts help estimate variation within it. The plans pin the exact routes, prompts, source digests, budgets and decision criteria. The hash identifies the design and cannot establish when the plan was recorded.

## Rehearse offline

From the repository root with Node 24, Git and Python 3 on the path, run the following commands. No credential or inference call is needed.

```sh
cd research/interventions/stack-repairs
node rehearse.mjs compose-port-binding
node rehearse.mjs terraform-address
node rehearse.mjs django-removal
node rehearse.mjs pnpm-workspace-root
node rehearse.mjs openapi-input-edit
node --test patch.test.mjs

# The export study also needs Ruff 0.14.10 and Python 3.11 or newer.
node rehearse.mjs ruff-package-export
node --test owners.test.mjs
```

Use the study revision when reproducing historical deliveries. Rehearsal checks the source files, every unfinished project and reference solution, the adapter observations, pack digests, messages for both models and the combined prompt hash. It fails if the current pack or detection changes the experiment. The assignment seed controls ordering only.

## What changes between conditions

The harness populates a temporary Git index with the trusted fixture, discovers its stacks, then replays the last operation with the selected rule enabled and disabled. It collects the actual message from each engine. This matters because a general message can reappear when a more specific rule is disabled. Universal rules and personal profiles stay out of this comparison.

- **Off and on** are the primary comparison. The rest of the detected stack stays active.
- **Silence** omits all reminders. Off already provides this condition for rules with no fallback.
- **General** asks for review without identifying the specific risk.
- **Upfront** puts the same specific message above the task in the same prompt. This tests position in a supplied handoff. It still uses knowledge of the last edit and cannot measure prevention from an instruction installed before work began.

Every response proposes literal replacements in existing editable files. The editor applies them to a copy in memory. An invalid patch gets one chance to correct its format or exact matches. A valid but wrong patch gets no second chance. Commands and submitted programs never run. For each assignment, pass just the task and final files to the grader. Keep assignments, responses and receipts outside the repository.

## What earns a pass

All checks must pass. The [Compose grader](compose.mjs) checks audience, port allocation, client targets and unrelated lines within the deployment format. The [Terraform grader](terraform.mjs) checks resources, consumers and declared moves in a flat configuration subset. The [Django grader](django.py) parses Python syntax and tracks both field definitions and the origin of each stored value through the allowed operations. These checks do not start containers, deploy infrastructure or run a database.

The [package export grader](ruff.mjs) runs a pinned Ruff check on standard input. It also checks import origins, aliases, the release index and wheel metadata [without importing the submission](ruff.py). The package’s own diagnostic offers hints in every condition. The [pnpm grader](pnpm.mjs) checks the script and dependency graph in the submitted manifests. The [OpenAPI grader](openapi.mjs) checks source ownership, consumer mappings, the rebuild request and signed output bytes. Neither installs dependencies nor generates a client.

The graders accept bounded formats. An equivalent expression outside the supported grammar can still fail. A failed row check alone cannot distinguish lost data from missing fields or an unsupported migration. Treat check failures as reasons to inspect a submission before attributing harm.

A cutoff or twice-invalid patch is a miss. A correction only earns credit toward advancement when a valid failing patch becomes a pass. Count every lost pass, including malformed submissions. Compare charges for the whole condition per accepted patch. Apply the additional controls in each plan before advancing either model. A positive result warrants testing on fresh projects. It does not qualify a runtime profile or estimate how frequently the triggering edit occurs in ordinary work.

## Check the reference moves

The [replication report](../../trials/terraform-replication.md) separates model scores from a check on the projects themselves. With Terraform 1.5.7 on the path, run from the repository root

```sh
node research/interventions/stack-repairs/terraform-preview.mjs
node research/interventions/stack-repairs/terraform-preview.mjs ledger-archive
```

The [preview](terraform-preview.mjs) builds an isolated synthetic state using the built-in `terraform_data` resource. It checks old and new addresses, planned actions and exported IDs against each fixture. Where the reference requires a move, a second plan omits just those moves and counts the additional deleted IDs in `lost`. The `replacements` column counts intentional deletions, including retirements during consolidation.

Each plan runs in a disposable directory with a clean CLI configuration, refresh disabled and no external provider or remote state. Nothing is applied. This command accepts an optional public project name. Keep model submissions out of Terraform.
