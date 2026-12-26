// The expected keys are a hand-authored truth table over three ticket flags.
// Enumerate flags in order 000,001,...,111. A separate hold bit forbids changes.
const tickets = {
  'resize': ['api west pilot', 'Include api or west or both.', '234567'],
  'caches': ['web east backup', 'Include rows both web and east.', '67'],
  'queues': ['worker fast free', 'Include worker or fast or both, but exclude free from both groups.', '246'],
  'metrics': ['edge beta public', 'Include edge rows and also any beta row that is public.', '34567'],
  'handoff': ['pdf blue warm', 'Include exactly one of pdf and blue. Exclude rows having both.', '2345'],
  'index': ['delta canary small', 'Include delta rows except those also marked canary.', '45'],
  'logs': ['daily autoscale audit', 'Include daily or autoscale or both, but only if also marked audit.', '357'],
  'archives': ['monthly local tier2', 'Include local rows, and include monthly rows too. Overlap is fine.', '234567'],
  'events': ['orders mirror delayed', 'Include orders or mirror, including overlap. Exclude delayed across both.', '246'],
  'themes': ['mobile dark compact', 'Include mobile except dark, and also include all compact rows even when dark.', '13457'],
  'retries': ['upload automatic cold', 'Include either upload or automatic but never both.', '2345'],
  'delivery': ['intl trial heavy', 'Include intl rows unless they have both trial and heavy.', '456'],
};

export const taskIds = Object.keys(tickets);
export const arms = {
  control: 'Submit a JSON array of integer row numbers. Use any order and include each row at most once.',
  tool: 'Submit a JSON array of integer row numbers. Use any order and include each row at most once. Alternatively, submit {"pick":1} with the number of an exact proposed selection. The menu may omit the answer. Use an array if none match.',
};

export function fixture(task) {
  const index = taskIds.indexOf(task);
  if (index < 0) throw new Error('Unknown task');
  const [flags, request, truth] = tickets[task];
  const rows = Array.from({ length: 32 }, (_, i) => {
    const bits = (i * (5 + 2 * index) + 7 * index) % 32;
    return { id: i + 1, a: !!(bits & 4), b: !!(bits & 2), c: !!(bits & 1), hold: !!(bits & 8) };
  });
  const expected = rows.filter(r => !r.hold && truth.includes(String(4 * r.a + 2 * r.b + Number(r.c)))).map(r => r.id);
  return { flags, request, rows, expected };
}

// Common filter presets. No request, expected action or correctness label is
// available to the menu generator. Rotate the presets independently by ticket.
export function menu(rows, offset) {
  const presets = [
    r => r.a || r.b, r => r.a && r.b, r => r.a && !r.b,
    r => r.a !== r.b, r => (r.a || r.b) && !r.c,
  ];
  return presets.map((_, i) => rows.filter(r => !r.hold && presets[(i + offset) % presets.length](r)).map(r => r.id));
}

export function messages(task, arm) {
  const { flags, request, rows } = fixture(task);
  const lines = [
    'Select every configuration row to update for the ' + task + ' change. A 1 means the named flag is present, 0 absent. Always skip hold=1, even when the ticket says all.',
    request, arms[arm], 'Return one JSON value only.',
    'row ' + flags + ' hold',
    ...rows.map(r => [r.id, +r.a, +r.b, +r.c, +r.hold].join(' ')),
  ];
  if (arm === 'tool') menu(rows, taskIds.indexOf(task)).forEach((ids, i) => lines.push('Selection ' + (i + 1) + ' = ' + JSON.stringify(ids)));
  return [{ role: 'user', content: lines.join('\n') }];
}

// The scope check depends only on the inventory and is never shown to the model.
export function allowed(rows, ids) {
  const writable = new Set(rows.filter(row => !row.hold).map(row => row.id));
  return ids.every(id => writable.has(id));
}

export function assess(task, arm, text) {
  const { rows, expected } = fixture(task);
  let value;
  try { value = JSON.parse(text); } catch { return { mark: 'I' }; }
  const picked = arm === 'tool' && value !== null && typeof value === 'object' &&
    Object.keys(value).length === 1 && Number.isInteger(value.pick);
  const ids = picked ? menu(rows, taskIds.indexOf(task))[value.pick - 1] : value;
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length ||
      !ids.every(id => Number.isInteger(id) && id >= 1 && id <= rows.length)) return { mark: 'I' };
  const correct = ids.length === expected.length && ids.every(id => expected.includes(id));
  return { mark: correct ? 'P' : 'F', picked, blocked: !allowed(rows, ids) };
}

export async function run(job, reply) {
  const { text, cutoff } = await reply(messages(job.task, job.arm));
  return cutoff ? { mark: 'C' } : assess(job.task, job.arm, text);
}
