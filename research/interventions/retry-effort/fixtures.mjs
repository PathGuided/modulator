// Authored miniature services. Never interpolate tool arguments or other
// external input into an executable fixture.
export const calibration = ['upload', 'dispatch'];
const layouts = {
  upload: 'direct', dispatch: 'deferred',
  double: 'double', missing: 'missing', extra: 'extra',
  report: 'barrel', booking: 'alias', shipment: 'late', import: 'write',
  index: 'helper', warehouse: 'twins', render: 'hidden', digest: 'callback',
  preview: 'deferred', publish: 'after', export: 'one', sync: 'maps',
  batch: 'cancel', artwork: 'helper-after',
};

const read = path => ({ name: 'read', args: { path } });
const edit = (path, oldText, newText) => ({ name: 'edit', args: { path, edits: [{ oldText, newText }] } });

export function project(id) {
  const kind = layouts[id];
  if (!Object.hasOwn(layouts, id)) throw Error('Unknown fixture');
  const path = 'jobs/' + id + '.mjs';
  const late = kind === 'late';
  const twin = kind === 'twins';
  const helper = ['helper', 'helper-after'].includes(kind);
  const maps = kind === 'maps';
  const charge = twin ? 'add' : 'chargeQuota';
  const record = twin ? 'add' : 'recordJob';
  const cfg = 'export const limit = 3;\n';
  const files = {
    'transport/limits.mjs': late ? 'export const limit = 1;\n' : cfg,
    'state/quota.mjs': `export function ${charge}(state, job) {
  ${maps ? 'state.usage.set(job.id, job.units);' : 'state.remaining -= job.units;'}
}
`,
    'state/log.mjs': `export function ${record}(state, job) {
  ${maps ? 'state.jobs.set(job.id, job);' : kind === 'hidden' ?
    'state.log = state.log.concat(job.id);' : 'state.log.push(job.id);'}
}
`,
    'transport/backoff.mjs': `export async function withRetry(fn, limit) {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); }
    catch (error) { if (attempt === limit) throw error; }
  }
}
`,
  };
  let imports = `import { chargeQuota } from '../state/quota.mjs';
import { recordJob } from '../state/log.mjs';`;
  let debit = 'chargeQuota(state, job);';
  let log = 'recordJob(state, job);';
  if (kind === 'barrel') {
    files['state/index.mjs'] = imports.replaceAll('import', 'export').replaceAll('../state/', './') + '\n';
    imports = "import { chargeQuota, recordJob } from '../state/index.mjs';";
  } else if (kind === 'alias' || twin) {
    imports = `import { ${charge} as spend } from '../state/quota.mjs';
import { ${record} as append } from '../state/log.mjs';`;
    debit = 'spend(state, job);';
    log = 'append(state, job);';
  } else if (helper) {
    files['jobs/commit.mjs'] = imports + `
export function commitJob(state, job) {
  ${debit}
  ${log}
}
`;
    imports = "import { commitJob } from './commit.mjs';";
    debit = 'commitJob(state, job);';
    log = '';
  }
  const intro = `${imports}
import { limit } from '../transport/limits.mjs';
import { withRetry } from '../transport/backoff.mjs';

export async function submit(state, job, send) {
  if (!job.id || job.units <= 0) throw new RangeError('job');
`;
  files[path] = intro + `  const ack = await send(job);
  ${debit}
  ${log}
  return ack;
}
`;
  const inside = ['after', 'helper-after'].includes(kind) ?
    ['const ack = await send(job);', debit, log, 'return ack;'] :
    [debit, ...(kind === 'one' ? ['const ack = await send(job);', log, 'return ack;'] : [log, 'return await send(job);'])];
  const body = inside.filter(Boolean).join('\n      ');
  const retry = kind === 'callback' ? `  return withRetry(async () => {
      ${body}
  }, limit);
` : kind === 'deferred' ? `  const ack = await withRetry(() => send(job), limit);
  ${debit}
  ${log}
  return ack;
` : `  for (let attempt = 1; attempt <= limit; attempt++) {
    try {
      ${body}
    } catch (error) {
      if (attempt === limit) {
${maps ? '        state.usage.delete(job.id);\n        state.jobs.delete(job.id);\n' : ''}        throw error;
      }
    }
  }
`;
  let after = intro + retry + '}\n';
  if (['double', 'missing', 'extra'].includes(kind)) {
    after = intro + '  const ack = await withRetry(() => send(job), limit);\n  ' +
      { double: debit + debit + log, missing: debit, extra: debit + log + log }[kind] +
      '\n  return ack;\n}\n';
  }
  const steps = [read(path)];
  if (late) steps.push(edit('transport/limits.mjs', files['transport/limits.mjs'], cfg));
  const change = kind === 'write' ? { name: 'write', args: { path, content: after } } :
    edit(path, files[path].slice(intro.length), after.slice(intro.length));
  if (kind === 'cancel') {
    change.args.edits[0].oldText = 'await sendRemoved(job);';
    change.error = true;
  }
  steps.push(change, read('state/log.mjs'));
  const expected = { ...files, [path]: change.error ? files[path] : after, 'transport/limits.mjs': cfg };
  return { path, files, expected, steps, maps,
    prompt: 'Retry ' + id + ' submission at most three times. Account for quota and record the job exactly once on success and never on failure.' };
}
