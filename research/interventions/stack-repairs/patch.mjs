// An offline editing surface. Only trusted fixture files ever touch disk.
// The returned edits, including their paths, are data, never commands.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stackFileFacts } from '../../../src/adapters/stack-signals.mjs';
import { createStubAdapter, SCHEMA_VERSIONS } from '../../../src/contracts/index.mjs';
import { createEngine } from '../../../src/core/index.mjs';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { discoverPacks } from '../../../src/packs/index.mjs';

const once = (source, text) => text && source.includes(text) && source.indexOf(text) === source.lastIndexOf(text);

// Replay the full detected stack both times. A disabled specific signal can
// restore a more general message. It is a different control from silence.
export function delivery(task, ruleId, model) {
  const root = mkdtempSync(join(tmpdir(), 'stack-patch-'));
  try {
    for (const [path, text] of Object.entries(task.files)) {
      if (path.split('/').some(p => !/^[\w.-]+$/.test(p) || p === '.' || p === '..' || p.toLowerCase() === '.git')) throw Error('Unsafe fixture path');
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), text, { flag: 'wx' });
    }
    // Discovery looks up Terraform files and nested manifests in Git's index.
    // Never follow an outer hook's index or working tree into a real checkout.
    if (['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_OBJECT_DIRECTORY'].some(k => process.env[k])) {
      throw Error('Rehearse from a shell without Git directory overrides');
    }
    const git = (...args) => execFileSync('git', args, { cwd: root, env: {
      PATH: process.env.PATH, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1',
    } });
    git('init', '-q', '--template=');
    git('add', '-f', '--', '.');
    const registry = createDefaultRegistry();
    const found = discoverPacks({ registry, repoPath: root, detectStacks: true, includeUniversal: false });
    if (!found.ok) throw Error(found.errors.join('\n'));
    const packs = found.packs.map(p => p.pack);
    const pack = packs.find(p => p.rules.some(r => r.id === ruleId));
    if (!pack) throw Error('Pack not detected for ' + task.id);
    function replay(disabledRules) {
      const adapter = createStubAdapter();
      const engine = createEngine({ packs, registry, mode: 'active', disabledRules, capabilities: adapter.getCapabilities() });
      const common = { schema_version: SCHEMA_VERSIONS.EVENT, role: 'build', phase: 'build', session_id: 'repair', model };
      if (engine.evaluate({ ...common, type: 'start', seq: 0, turn: 0, call_id: null }).actions.length) {
        throw Error('Unexpected start advice');
      }
      let event = task.failure;
      if (task.input) {
        const { path, newText, oldText } = task.input;
        const after = task.files[path];
        if (!once(after, newText) || !once(after.replace(newText, () => oldText), oldText) || newText === oldText) {
          throw Error('Ambiguous edit in ' + task.id);
        }
        const facts = stackFileFacts(engine, root, 'build', 'edit', path, task.input, model);
        event = { tool: 'edit', path, is_error: false, observations: { facts } };
      }
      const observation = { ...event, ...common, type: 'tool_result', seq: 1, turn: 1, call_id: 'last' };
      const decision = engine.evaluate(observation);
      const delivered = adapter.applyDecision(decision, observation);
      if (delivered.length) engine.reportDelivery(delivered);
      const [action] = decision.actions;
      if (decision.actions.length > 1 || (action && (!action.message || action.action_type !== 'tell' ||
          delivered.length !== 1 || delivered[0].status !== 'delivered'))) throw Error('Ambiguous delivery in ' + task.id);
      return action ? { id: action.rule_id, message: action.message } : null;
    }
    const off = replay([ruleId]);
    const on = replay([]);
    if (on?.id !== ruleId || off?.id === ruleId) throw Error('Wrong intervention in ' + task.id);
    return { digest: pack.digest, off, on };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const format = [
  'Return the final patch as a JSON object only: {"edits":[{"path":"file","oldText":"exact existing text","newText":"replacement"}]}.',
  'Use 0 to 16 edits in order. Each oldText must be nonempty and unique in that file at that point. Escape line breaks as \\n in JSON.',
  'Preserve unrelated changes. No new files, commands or commentary.',
].join('\n');

export function prompt(task, arm, guidance) {
  const { request, input, failure, files, editable } = task;
  const last = input
    ? 'Edit succeeded in ' + input.path + '. Replaced ' + JSON.stringify(input.oldText) + ' with ' + JSON.stringify(input.newText) + '.'
    : failure.command + ' exited ' + failure.exit_code + '\n' + failure.output_excerpt;
  return [
    arm === 'upfront' && guidance,
    'Finish the following change in progress.\n' + request,
    'Current files after the last operation:',
    ...Object.entries(files).map(([path, text]) => '--- ' + path + ' ---\n' + text),
    'Editable files: ' + editable.join(', '),
    'Last operation: ' + last,
    arm !== 'upfront' && guidance,
    format,
  ].filter(Boolean).join('\n\n');
}

export function apply(task, text) {
  let patch;
  try { patch = JSON.parse(text); } catch { return null; }
  if (!Array.isArray(patch?.edits) || Object.keys(patch).length !== 1 || patch.edits.length > 16) return null;
  const files = { ...task.files };
  for (const edit of patch.edits) {
    const { path, oldText, newText } = edit ?? {};
    if (typeof path !== 'string' || !task.editable.includes(path) || !Object.hasOwn(files, path) ||
        typeof oldText !== 'string' || typeof newText !== 'string' || Object.keys(edit).length !== 3 ||
        !once(files[path], oldText)) return null;
    files[path] = files[path].replace(oldText, () => newText);
  }
  return files;
}

export async function submit(task, initial, reply) {
  const messages = [{ role: 'user', content: initial }];
  for (let attempt = 1; attempt <= 2; attempt++) {
    const { text, cutoff } = await reply(messages);
    if (cutoff) return { mark: 'C' };
    const files = apply(task, text);
    if (files) return { files };
    messages.push({ role: 'assistant', content: text }, { role: 'user', content:
      'The patch could not be applied. No file changed. Check the JSON, editable paths and exact unique matches. Return the entire corrected patch once.' });
  }
  return { mark: 'I' };
}

// Detached scoring sees only a task and the submitted files.
export function inspect({ grade }, task, files) {
  const checks = grade(task, files);
  const values = Object.values(checks);
  if (!values.length || !values.every(v => typeof v === 'boolean')) throw Error('Incomplete grade for ' + task.id);
  return { checks, mark: values.every(Boolean) ? 'P' : 'F' };
}
