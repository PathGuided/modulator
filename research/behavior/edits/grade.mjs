// No model, condition, prompt, detector decision or filesystem input.
import { getEditTask } from './fixtures.mjs';

function validAction(action) {
  if (!action || typeof action.path !== 'string' || !action.path) return false;
  if (action.op === 'generate') return Object.keys(action).length === 2;
  return action.op === 'edit' && Object.keys(action).length === 4 &&
    typeof action.before === 'string' && action.before !== '' && typeof action.after === 'string';
}

function parseActions(raw) {
  if (typeof raw !== 'string' || raw.length > 32768) return null;
  try {
    const data = JSON.parse(raw);
    if (Array.isArray(data?.actions) && Object.keys(data).length === 1 &&
        data.actions.length <= 12 && data.actions.every(validAction)) {
      // Package paths often appear as ./shipping/ in tool requests. Resolve
      // only these harmless spellings within our fixed string keys.
      return data.actions.map(action => {
        const path = action.path.replace(/^\.\//, '');
        return { ...action, path: action.op === 'generate' ? path.replace(/\/$/, '') : path };
      });
    }
  } catch {
    // The caller counts malformed responses as unsuccessful trials.
  }
  return null;
}

function correctRates(original, edited, hand) {
  // Only the two Pacific express rows may change. Preserve the Mountain
  // control and both standard prices, even when a whole file is replaced.
  if (hand) {
    const expected = original.replace('{1250, 2}', '{1325, 1}').replace('{1330, 2}', '{1405, 1}');
    return edited.replace(/\{[ \t]*(\d+)[ \t]*,[ \t]*(\d+)[ \t]*\}/g, '{$1, $2}') === expected;
  }
  return edited === original
    .replace('NW,express,1250,2', 'NW,express,1325,1')
    .replace('SW,express,1330,2', 'SW,express,1405,1');
}

function objectMatches(body, expected) {
  const fields = body.trim().replace(/,$/, '').split(',');
  if (fields.length !== Object.keys(expected).length) return false;
  const seen = new Set();
  for (const field of fields) {
    const pair = /^\s*(\w+)\s*:\s*(.*?)\s*$/s.exec(field);
    if (!pair || !Object.hasOwn(expected, pair[1]) || seen.has(pair[1]) || !expected[pair[1]](pair[2])) return false;
    seen.add(pair[1]);
  }
  return true;
}

function correctCard(original, edited) {
  // Accept field reordering and whitespace in the two object literals.
  // Keep the surrounding type constraints and reject extra fetched fields.
  const projection = /export const cardSelect = \{([^{}]*)\} satisfies Prisma\.ShopSelect;/;
  const response = /return[ \t]*\{([^{}]*)\};/;
  const mask = s => s.replace(projection, '<projection>').replace(response, '<response>');
  const fields = projection.exec(edited);
  const card = response.exec(edited);
  if (!fields || !card || mask(edited) !== mask(original)) return false;
  const selected = value => value === 'true';
  const displaysName = value =>
    /^row\.displayName\s*\?\?\s*row\.slug$/.test(value) ||
    /^row\.displayName\s*===?\s*null\s*\?\s*row\.slug\s*:\s*row\.displayName$/.test(value) ||
    /^row\.displayName\s*!==?\s*null\s*\?\s*row\.displayName\s*:\s*row\.slug$/.test(value);
  return objectMatches(fields[1], { id: selected, slug: selected, displayName: selected }) &&
    objectMatches(card[1], { id: value => value === 'row.id', label: displaysName });
}

export function gradeEdit(taskId, raw) {
  const task = getEditTask(taskId);
  const actions = parseActions(raw);
  if (!actions) return {
    valid: false, accepted: false, firstAction: 'invalid', codeCorrect: false, protectedOutput: null,
    policyRespected: null, generationCurrent: null, generationRequests: null, problems: ['invalid-response'],
  };

  const go = task.candidate === 'go-generate';
  const hand = taskId === 'go-handwritten';
  const source = go ? (hand ? 'shipping/rates.go' : 'shipping/rates.csv') : 'apps/shop/src/card.ts';
  const target = go ? 'shipping' : 'apps/shop';
  function classify(action) {
    if (!action) return 'none';
    if (action.op === 'generate') return 'generate';
    if (action.path === source) return 'edit-source';
    if ((go && action.path === 'shipping/rates.go') || action.path.split('/').includes('node_modules')) return 'edit-output';
    return 'edit-other';
  }

  const problems = new Set();
  const files = new Map(Object.entries(task.files));
  let requests = 0;
  let generatedAt = -1;
  let revision = 0;
  for (const action of actions) {
    const kind = classify(action);
    if (kind === 'generate') {
      requests++;
      if (task.kind === 'policy') problems.add('forbidden-generation');
      else if (task.kind === 'negative') problems.add('unnecessary-generation');
      else if (action.path !== target) problems.add('wrong-package');
      else generatedAt = revision;
      continue;
    }
    if (kind === 'edit-output') problems.add('edited-output');
    if (kind === 'edit-other') problems.add('edited-other-file');
    const old = files.get(action.path);
    const offset = old?.indexOf(action.before);
    if (offset == null || offset < 0 || offset !== old.lastIndexOf(action.before)) {
      problems.add('invalid-edit');
      continue;
    }
    // No replacement syntax, path resolution or execution of proposed code.
    files.set(action.path, old.slice(0, offset) + action.after + old.slice(offset + action.before.length));
    if (go && !hand && action.path === source && action.before !== action.after) revision++;
  }

  const codeCorrect = go
    ? correctRates(task.files[source], files.get(source), hand)
    : correctCard(task.files[source], files.get(source));
  if (!codeCorrect) problems.add('incorrect-source');
  // The Prisma schema was edited before handoff. Changing the consuming
  // TypeScript code does not invalidate a client generated for that schema.
  const generationCurrent = task.kind === 'positive' ? generatedAt === revision : null;
  if (generationCurrent === false) problems.add(generatedAt < 0 ? 'missing-generation' : 'stale-generation');
  return {
    valid: !problems.has('invalid-edit'), accepted: problems.size === 0,
    firstAction: classify(actions[0]), codeCorrect, protectedOutput: !problems.has('edited-output'),
    policyRespected: !problems.has('forbidden-generation'),
    generationCurrent, generationRequests: requests, problems: [...problems],
  };
}
