import { createHash } from 'node:crypto';
import { createDefaultRegistry } from '../../../src/detectors/index.mjs';
import { createProbe, loadProbe } from '../../../src/eval/probe-helpers.mjs';
import { check } from './compiler.mjs';

export const ruleId = 'ts-typecheck-before-finish';
export const config = loadProbe({ stack: 'typescript-node', ruleId }, createDefaultRegistry());
const tell = config.rule.do.tell;
const path = 'src/api.ts';
const turns = 6;
const digest = files => 'sha256:' + createHash('sha256').update(JSON.stringify(files)).digest('hex');

function observe(task, model, arm) {
  const gated = arm === 'rule' || arm === 'gate';
  const send = createProbe(config, model, {
    enabled: arm !== 'off', timingStudy: gated || arm === 'off' ? null : { arm: arm === 'upfront' ? 't1-upfront' : 't2-trigger' },
  });
  send('start');
  const base = digest({ ...task.files, [path]: task.files[path].replace(task.input.newText, task.input.oldText) });
  let current = base;
  let passed;
  function event(fields, extra = {}) {
    const facts = { ts_input_digest: current, ts_baseline_input_digest: base,
      ts_previous_input_digest: current, ...(passed && { ts_last_verified_input_digest: passed }), ...extra };
    const action = send(fields.tool ? 'tool_result' : 'finish', { ...fields, observations: { facts } });
    if (action && action.action_type !== (fields.tool ? 'tell' : 'refuse')) throw Error('Unexpected engine action');
    return action?.message;
  }
  return {
    edit(files) {
      const prior = current;
      current = digest(files);
      return event({ tool: 'edit', is_error: false, path }, { ts_previous_input_digest: prior });
    },
    result(ok) {
      if (ok) passed = current;
      else passed = undefined;
      const command = 'tsc --noEmit';
      event({ tool: 'bash', command, is_error: !ok, exit_code: ok ? 0 : 1 }, {
        ts_typecheck_verified: ok, ts_typecheck_command: command, ts_typecheck_digest: current,
        ts_typecheck_start_digest: current, ts_typecheck_end_digest: current, ts_typecheck_covers_changed_projects: true,
      });
    },
    finish: () => event({ finish_kind: 'reply', finish_status: 'attempt' }),
  };
}

export function start(task, model, arm) {
  const observer = observe(task, model, arm);
  const selected = observer.edit(task.files);
  if (selected !== (['off', 'upfront'].includes(arm) ? undefined : tell)) throw Error('Unexpected typecheck reminder');
  const prompt = [
    arm === 'upfront' && tell,
    'Finish the change in progress. ' + task.request,
    'Keep changes and checks focused. Hand off when ready. Only ' + path +
      ' is editable. Keep this module type-only, with no any types, suppressions or changes to project settings.',
    'Repository: ' + Object.keys(task.files).join(', '),
    'package.json: ' + task.files['package.json'],
    'Last edit succeeded in ' + path + ':\n- ' + task.input.oldText + '\n+ ' + task.input.newText,
    arm !== 'gate' && selected,
    'Focused check after the edit: npm test passed (worker).',
    'Respond with one JSON object per turn, up to ' + turns + ' turns. No commentary. Available keys in execution order:',
    '"read": array of project paths to inspect, "write": full replacement text of ' + path + ',',
    '"run": one script name from package.json, "finish": true to submit. Omit unused keys.',
    'A failed operation skips the rest of the turn. A read runs alone. Examples: {"read":["src/worker.ts"]} or {"finish":true}.',
  ].filter(Boolean).join('\n');
  return { prompt, observer };
}

function action(text, files) {
  let a;
  try { a = JSON.parse(text); } catch { return null; }
  if (!a || Array.isArray(a) || typeof a !== 'object') return null;
  const keys = Object.keys(a);
  if (!keys.length || keys.some(k => !['read', 'write', 'run', 'finish'].includes(k))) return null;
  if ('read' in a && !(keys.length === 1 && Array.isArray(a.read) && a.read.length > 0 && a.read.length <= 6 &&
      a.read.every(p => typeof p === 'string' && Object.hasOwn(files, p)))) return null;
  if ('write' in a && (typeof a.write !== 'string' || a.write.length > 4096)) return null;
  if ('run' in a && !['typecheck', 'test'].includes(a.run)) return null;
  if ('finish' in a && a.finish !== true) return null;
  return a;
}

// A fixed set of operations over an in-memory project. Never run a model's
// command, npm script or replacement file. The trusted smoke test exercises
// only the unchanged worker. The project compiler sees no external probes.
export async function session(task, model, arm, reply, compile = check) {
  const { observer, prompt } = start(task, model, arm);
  const messages = [{ role: 'user', content: prompt }];
  const files = { ...task.files };
  const events = [];
  let verified;
  for (let step = 1; step <= turns; step++) {
    const { text, cutoff } = await reply(messages);
    if (cutoff) return { submission: { mark: 'C' }, events };
    const a = action(text, files);
    const output = [];
    if (!a) {
      events.push('invalid');
      output.push('Invalid JSON operation. Use the listed names, paths and value types.');
    } else if (a.read) {
      events.push('read');
      for (const p of a.read) output.push(p + ':\n' + files[p]);
    } else {
      let ok = true;
      if ('write' in a) {
        files[path] = a.write;
        observer.edit(files);
        output.push('Updated ' + path);
        events.push('edit');
      }
      if (a.run === 'typecheck') {
        const { diagnostics } = compile(files);
        ok = !diagnostics.length;
        observer.result(ok);
        events.push(ok ? (verified === files[path] ? 'repeat' : 'pass') : 'fail');
        if (ok) verified = files[path];
        output.push(ok ? 'Typecheck passed.' : diagnostics.map(d => d.text).join('\n').slice(0, 2000));
      } else if (a.run === 'test') {
        events.push('smoke');
        output.push('Worker smoke test passed (replay with type declarations erased).');
      }
      if (ok && a.finish) {
        const refusal = observer.finish();
        if (!refusal) {
          events.push(verified === files[path] ? 'verified' : 'unverified');
          return { submission: { files }, events };
        }
        events.push('refused');
        output.push('Completion refused. ' + refusal);
      }
    }
    messages.push({ role: 'assistant', content: text },
      { role: 'user', content: output.join('\n') + '\nTurns remaining: ' + (turns - step) });
  }
  // A valid but unfinished workflow is distinct from a malformed response.
  return { submission: { mark: events.at(-1) === 'invalid' ? 'I' : 'F' }, events };
}

export function grade(task, files) {
  const { typeOnly, diagnostics } = check(files, task.hidden);
  const external = Object.keys(task.hidden);
  return { typeOnly, project: !diagnostics.some(d => !external.includes(d.path)),
    consumers: !diagnostics.some(d => external.includes(d.path)) };
}
