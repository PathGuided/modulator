// Prompt construction for entropy-bisection-probes (equal-budget 2-call interactive pipeline debugging).
import { evalPipelineAtInput, PROBE_OUTPUT_CHAR_CAP } from './grader.mjs';

const TURN1_ARM_INSTRUCTIONS = {
  'immediate-edit-loop': [
    '### Turn 1 Protocol (`immediate-edit-loop`)',
    'Propose your repaired implementation of the complete 6-stage pipeline (`stage1`, `stage2`, `stage3`, `stage4`, `stage5`, `stage6`, and `runPipeline`) right away.',
    '- Output ONLY a single fenced ```js ... ``` code block containing all 6 stage functions and `runPipeline` (no prose outside the code fence).',
    '- Our runtime will execute the 4 public tests in `node:vm` (`500ms` timeout) and return the pass/fail results to Turn 2 so you can audit or revise before final submission.',
  ].join('\n'),

  'confirming-stage-probe': [
    '### Turn 1 Protocol (`confirming-stage-probe` — Single-Hypothesis Stage Probe)',
    'Do NOT edit the pipeline yet. First choose your **single most-likely suspect stage** (`stageK`, one of `stage1`..`stage6`) and write one diagnostic probe function `function probe(pipeline)` inspecting ONLY that single stage:',
    '- `pipeline` exposes `{ stage1, stage2, stage3, stage4, stage5, stage6, runPipeline, failingInput, smokeInputs }`.',
    '- Inside `probe(pipeline)`, test your single chosen suspect stage `pipeline.stageK(...)` on targeted micro-inputs of your choice and return a compact JSON-serializable diagnostic object `{ suspectStage: "stageK", result: ... }` (total serialized output is capped at `' + PROBE_OUTPUT_CHAR_CAP + '` chars).',
    '- Output ONLY a single fenced ```js ... ``` code block defining `function probe(pipeline)` (no prose outside the code fence).',
  ].join('\n'),

  'shannon-bisection-probe': [
    '### Turn 1 Protocol (`shannon-bisection-probe` — Information-Theoretic Stage-Boundary Partition Probe)',
    'Do NOT edit the pipeline yet. Write a stage-boundary trisection probe `function probe(pipeline)` that partitions the 6-stage pipeline `[stage1..2] | [stage3..4] | [stage5..6]` in one `node:vm` run:',
    '- `pipeline` exposes `{ stage1, stage2, stage3, stage4, stage5, stage6, runPipeline, failingInput, smokeInputs }`.',
    '- Inside `probe(pipeline)`, feed `pipeline.failingInput` AND 1 minimal contrasting input (a simplified or perturbed copy of `pipeline.failingInput` isolating the suspect interaction) step-by-step through `s1 = pipeline.stage1(x)`, `s2 = pipeline.stage2(s1)`, `s3 = pipeline.stage3(s2)`, `s4 = pipeline.stage4(s3)`, `s5 = pipeline.stage5(s4)`, `s6 = pipeline.stage6(s5)`.',
    '- Check the domain invariants at the **Stage 2 (`s2`)** and **Stage 4 (`s4`)** boundaries (plus final `s6`) and return a compact JSON-serializable summary `{ failing: { afterS2, afterS4, afterS6 }, contrast: { afterS2, afterS4, afterS6 } }` keeping total serialized output under `' + PROBE_OUTPUT_CHAR_CAP + '` chars so nothing is truncated.',
    '- Output ONLY a single fenced ```js ... ``` code block defining `function probe(pipeline)` (no prose outside the code fence).',
  ].join('\n'),
};

export function buildTurn1Prompt(task, arm) {
  const armRule = TURN1_ARM_INSTRUCTIONS[arm];
  if (!armRule) throw new Error('Unknown arm: ' + arm);
  const expFail = evalPipelineAtInput(task.referenceCode, task.failingTest.input);
  const bugFail = evalPipelineAtInput(task.buggyCode, task.failingTest.input);
  const smokeLines = task.smokeTests.map((s, idx) => {
    const expSmoke = evalPipelineAtInput(task.referenceCode, s.input);
    return `Smoke ${idx + 1} (CURRENTLY PASSES):\n  input:    ${JSON.stringify(s.input)}\n  expected: ${JSON.stringify(expSmoke)}`;
  }).join('\n\n');

  return [
    'You are debugging a 6-stage JavaScript pipeline (`stage1` -> `stage2` -> `stage3` -> `stage4` -> `stage5` -> `stage6` via `runPipeline`).',
    '',
    '### Pipeline Specification & Invariants',
    task.spec,
    '',
    '### Current Buggy 6-Stage Pipeline',
    '```js',
    task.buggyCode.trim(),
    '```',
    '',
    '### Public Tests',
    'Failing Integration Test:',
    `  input:    ${JSON.stringify(task.failingTest.input)}`,
    `  expected: ${JSON.stringify(expFail)}`,
    `  actual:   ${JSON.stringify(bugFail)}`,
    '',
    smokeLines,
    '',
    armRule,
  ].join('\n');
}

export function buildTurn2Prompt(arm, vmFeedbackText) {
  if (arm === 'immediate-edit-loop') {
    return [
      'The runtime executed the 4 public tests in `node:vm` on your Turn 1 pipeline:',
      '',
      '```',
      vmFeedbackText,
      '```',
      '',
      'Audit your solution against every domain invariant (beware local adjustments that pass the visible inputs while violating general cross-stage invariants) and output ONLY a single fenced ```js ... ``` code block containing your final complete 6-stage pipeline (`stage1`..`stage6` and `runPipeline`, no prose outside the code fence).',
    ].join('\n');
  }
  return [
    'The runtime executed `probe(pipeline)` against the unmodified buggy pipeline in `node:vm` and captured:',
    '',
    '```',
    vmFeedbackText,
    '```',
    '',
    'Use this runtime evidence to pinpoint the exact diverging stage and root invariant violation (avoiding downstream symptomatic band-aids), and output ONLY a single fenced ```js ... ``` code block containing your repaired complete 6-stage pipeline (`stage1`..`stage6` and `runPipeline`, no prose outside the code fence).',
  ].join('\n');
}
