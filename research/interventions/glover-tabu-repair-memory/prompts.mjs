// Prompt builders for glover-tabu-repair-memory:
// Turn 1 is 100% identical across all 3 arms; Turn 2 differs only in how repair history is carried forward.
import { buildGloverTabuLedger, evalIsolatedFn, runFailFastSuite } from './grader.mjs';
import { TURN2_CODE_ONLY_META } from './turn2-meta.mjs';

function formatFailFastBlock(ff) {
  const f = ff.failure;
  return [
    `Runner summary: ${ff.passedCount} passed, stopped at first failure (${f.probeId} of ${ff.totalPublic})`,
    `Failing probe: ${f.probeId}`,
    `Input: ${JSON.stringify(f.input)}`,
    `Expected: ${JSON.stringify(f.expected)}`,
    `Actual: ${JSON.stringify(f.actual)}`,
  ].join('\n');
}

export function buildTurn1RepairPrompt(task, ff0) {
  return [
    `Repair the JavaScript module defining \`function ${task.fnName}(input)\` so that it satisfies every rule of the specification.`,
    ``,
    `### Specification`,
    task.spec.trim(),
    ``,
    `### Current Module`,
    '```js',
    task.c0Code.trim(),
    '```',
    ``,
    `### Fail-Fast Test Runner Output`,
    '```',
    formatFailFastBlock(ff0),
    '```',
    ``,
    `### Output Contract`,
    `- Return the complete standalone JavaScript module defining \`function ${task.fnName}(input)\`.`,
    `- Do NOT use external packages or \`import\`/\`require\`.`,
    `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
  ].join('\n');
}

export function buildTurn2RepairRequest({ arm, task, turn1Prompt, call1RawText, patch1Code, ff0, ff1 }) {
  if (arm === 'full-history-failfast') {
    const followup = [
      `Your patch failed on the fail-fast test suite:`,
      ``,
      '```',
      formatFailFastBlock(ff1),
      '```',
      ``,
      `Repair the module so all tests and every specification rule pass. Output ONLY a single fenced \`\`\`js ... \`\`\` code block defining the complete module (no prose outside the code fence).`,
    ].join('\n');
    return {
      messages: [
        { role: 'user', content: turn1Prompt },
        { role: 'assistant', content: call1RawText },
        { role: 'user', content: followup },
      ],
    };
  }

  if (arm === 'memoryless-charnov-failfast') {
    const prompt = [
      `Repair the JavaScript module defining \`function ${task.fnName}(input)\` so that it satisfies every rule of the specification.`,
      ``,
      `### Specification`,
      task.spec.trim(),
      ``,
      `### Current Module`,
      '```js',
      patch1Code.trim(),
      '```',
      ``,
      `### Fail-Fast Test Runner Output`,
      '```',
      formatFailFastBlock(ff1),
      '```',
      ``,
      `### Output Contract`,
      `- Return the complete standalone JavaScript module defining \`function ${task.fnName}(input)\`.`,
      `- Do NOT use external packages or \`import\`/\`require\`.`,
      `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
    ].join('\n');
    return { prompt };
  }

  if (arm === 'glover-tabu-syndrome-reset') {
    const ledger = buildGloverTabuLedger(task, patch1Code, ff0, ff1);
    const prompt = [
      `Repair the JavaScript module defining \`function ${task.fnName}(input)\` so that it satisfies every rule of the specification.`,
      ``,
      `### Specification`,
      task.spec.trim(),
      ``,
      `### Current Module`,
      '```js',
      patch1Code.trim(),
      '```',
      ``,
      `### Glover Tabu Syndrome Ledger (Host-Extracted Across Visited Attempts)`,
      '```',
      ledger,
      '```',
      ``,
      `### Tabu Anti-Oscillation & Pareto Aspiration Rule`,
      `- **TABU MOVE PROHIBITION**: Reverting to any state that fails a previously repaired probe in the syndrome matrix above (e.g. re-breaking \`${ff0.failure.probeId}\` while fixing \`${ff1.failure.probeId}\`) is strictly TABU.`,
      `- **PARETO ASPIRATION**: Inspect the diff fingerprint above to see where Attempt 1 coupled \`${ff0.failure.probeId}\` and \`${ff1.failure.probeId}\` onto a shared guard or state variable, decouple them against the full specification, and satisfy ALL watched probes and all specification invariants simultaneously.`,
      ``,
      `### Output Contract`,
      `- Return the complete standalone JavaScript module defining \`function ${task.fnName}(input)\`.`,
      `- Do NOT use external packages or \`import\`/\`require\`.`,
      `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
    ].join('\n');
    return { prompt };
  }

  throw new Error(`Unknown arm: ${arm}`);
}

export function buildControlledCodeOnlyTurn2Request(arm, task) {
  const meta = TURN2_CODE_ONLY_META[task.id];
  if (!meta) throw new Error(`Missing turn2-meta for ${task.id}`);

  const smokeLines = task.publicProbes
    .filter(p => p.id.startsWith('Smoke_'))
    .map(p => `- ${p.id}: input=${JSON.stringify(p.input)} => expected=${JSON.stringify(evalIsolatedFn(task.oracleCode, task.fnName, p.input))}`)
    .join('\n');

  const ff0 = runFailFastSuite(task, task.c0Code);
  const ff1 = runFailFastSuite(task, task.oscillatingPatch1);

  const overviewBlock = [
    `### Module API & Passing Smoke Contracts`,
    meta.apiBrief,
    smokeLines,
  ].join('\n');

  const footer = [
    `### Output Contract`,
    `- Return the complete standalone JavaScript module defining \`function ${task.fnName}(input)\`.`,
    `- Do NOT use external packages or \`import\`/\`require\`.`,
    `- Output ONLY a single fenced \`\`\`js ... \`\`\` code block (no prose outside the code fence).`,
  ].join('\n');

  if (arm === 'full-history-failfast') {
    const u1 = [
      `Repair the JavaScript module defining \`function ${task.fnName}(input)\` so all tests pass.`,
      ``,
      overviewBlock,
      ``,
      `### Current Module`,
      '```js',
      task.c0Code.trim(),
      '```',
      ``,
      `### Fail-Fast Test Runner Output`,
      '```',
      formatFailFastBlock(ff0),
      '```',
      ``,
      footer,
    ].join('\n');
    const a1 = [
      meta.turn1Rationale,
      ``,
      '```js',
      task.oscillatingPatch1.trim(),
      '```',
    ].join('\n');
    const u2 = [
      `Your patch cleared the earlier check, but the fail-fast test runner now failed on \`${ff1.failure.probeId}\`:`,
      ``,
      '```',
      formatFailFastBlock(ff1),
      '```',
      ``,
      `Repair the module so the entire test suite passes. Output ONLY a single fenced \`\`\`js ... \`\`\` code block defining the complete module (no prose outside the code fence).`,
    ].join('\n');
    return {
      messages: [
        { role: 'user', content: u1 },
        { role: 'assistant', content: a1 },
        { role: 'user', content: u2 },
      ],
    };
  }

  if (arm === 'memoryless-charnov-failfast') {
    const prompt = [
      `Repair the JavaScript module defining \`function ${task.fnName}(input)\` so all tests pass.`,
      ``,
      overviewBlock,
      ``,
      `### Current Module`,
      '```js',
      task.oscillatingPatch1.trim(),
      '```',
      ``,
      `### Fail-Fast Test Runner Output`,
      '```',
      formatFailFastBlock(ff1),
      '```',
      ``,
      footer,
    ].join('\n');
    return { prompt };
  }

  if (arm === 'glover-tabu-syndrome-reset') {
    const ledger = buildGloverTabuLedger(task, task.oscillatingPatch1, ff0, ff1);
    const prompt = [
      `Repair the JavaScript module defining \`function ${task.fnName}(input)\` so all tests pass.`,
      ``,
      overviewBlock,
      ``,
      `### Current Module`,
      '```js',
      task.oscillatingPatch1.trim(),
      '```',
      ``,
      `### Glover Tabu Syndrome Ledger (Host-Extracted Across Visited Attempts)`,
      '```',
      ledger,
      '```',
      ``,
      `### Tabu Anti-Oscillation & Pareto Aspiration Rule`,
      `- **TABU MOVE PROHIBITION**: Reverting to any state that fails a previously repaired probe in the syndrome matrix above (re-breaking \`${ff0.failure.probeId}\` while fixing \`${ff1.failure.probeId}\`) is strictly TABU.`,
      `- **PARETO ASPIRATION**: Inspect the diff fingerprint above to see where Attempt 1 over-broadly coupled \`${ff0.failure.probeId}\` and \`${ff1.failure.probeId}\` onto a shared guard or state variable, decouple the two invariants cleanly, and satisfy BOTH \`${ff0.failure.probeId}\` AND \`${ff1.failure.probeId}\` (plus all module invariants) simultaneously.`,
      ``,
      footer,
    ].join('\n');
    return { prompt };
  }

  throw new Error(`Unknown arm: ${arm}`);
}
