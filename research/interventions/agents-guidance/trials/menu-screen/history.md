# Guidance changed few decisions across 86 stack rules

Retrospective decision study · [Findings](../../../../behavior/verification/findings.md#all-stack-rules-on-both-routes) · [Schedule](../../../../behavior/verification/schedule.tsv) · [Screen design](../../../../../docs/coverage-screen.md)

The screen paired a reminder with silence on 149 eligible decisions across 86 rules. With repeats, Ember went from 519 to 518 of 523, with one gain and two losses. Flash went from 519 to 520 of 523, with four gains and three losses. The additional input was 23,421 tokens on Ember and 23,926 on Flash. The reported extra cost was $0.00412 and $0.00102 respectively.

Every changed Flash pair contained a cutoff. Ember lost one Jetpack Compose state choice and one authorized Ruff repair while gaining a Tailwind choice. The three shared Ember misses concerned two Rails tasks. Both models passed all 15 silent control pairs both ways. Task counts vary by rule. Judge the next experiment on completed work and keep each rule’s outcome separate.
