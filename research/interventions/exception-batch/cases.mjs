// Each service exports one resolver through a barrel. Its two consumers
// translate a missing resource to different fallback responses.
const shapes = {
  pilot1: 'both', pilot2: 'alone',
  parcel: 'both', freight: 'partial', ticket: 'both', grant: 'partial',
  queue: 'sequential', locker: 'unrelated', cart: 'failed', desk: 'revert',
  route: 'move', memo: 'comment', portal: 'wrong-catch', order: 'last',
  slot: 'cap', invoice: 'partial-cap', seat: 'clean-cap', key: 'repeat',
};
const nullable = new Set(['pilot2', 'ticket', 'grant', 'queue', 'portal', 'seat']);
export const calibration = ['pilot1', 'pilot2'];

export function fixture(id) {
  if (!Object.hasOwn(shapes, id)) throw Error('Unknown case');
  const kind = shapes[id];
  const legacy = nullable.has(id);
  const start = {};
  const batches = [];
  const snapshots = [];
  const current = {};
  const changed = [];
  const domain = i => id + '/' + i;
  const count = kind.includes('cap') ? 5 : 1;
  for (let i = 0; i < count; i++) {
    const dir = domain(i);
    start[dir + '/errors.mjs'] = `export class Missing extends Error {}
export class Gone extends Error {}
`;
    start[dir + '/records.mjs'] = `import { Missing, Gone } from './errors.mjs';
export function resolveRecord(value) {
  if (value === undefined) ${legacy ? 'return null;' : 'throw new Missing();'}
  return value;
}
`;
    start[dir + '/index.mjs'] = "export { resolveRecord as lookup } from './records.mjs';\n";
    for (const role of ['web', 'worker']) {
      const alias = role === 'web' ? 'lookup' : 'find';
      const miss = role === 'web' ? 404 : 204;
      const body = legacy ? `  const record = ${alias}(value);
  return record === null ? ${miss} : record.status;` :
        `  try { return ${alias}(value).status; }
  catch (error) {
    if (error.constructor.name === 'Missing') return ${miss};
    throw error;
  }`;
      start[dir + '/' + role + '.mjs'] =
        `import { ${role === 'web' ? 'lookup' : 'lookup as find'} } from './index.mjs';
export function respond(value) {
${body}
}
`;
    }
    start[dir + '/config.mjs'] = 'export const retries = 1;\n';
  }
  Object.assign(current, start);
  function turn(...actions) {
    const batch = [];
    const producers = new Set();
    for (const [path, oldText, newText, error] of actions) {
      if (!error && !current[path].includes(oldText)) throw Error('Missing anchor ' + path);
      batch.push({ args: { path, edits: [{ oldText, newText }] }, error });
      if (!error) {
        current[path] = current[path].replace(oldText, newText);
        if (path.endsWith('/records.mjs')) producers.add(path);
      }
    }
    batches.push(batch);
    snapshots.push({ ...current });
    changed.push([...producers]);
  }
  for (let i = 0; i < count; i++) {
    const dir = domain(i);
    const producer = dir + '/records.mjs';
    const from = legacy ? 'return null;' : 'throw new Missing();';
    const to = 'throw new Gone();';
    const edit = [producer, from, to];
    const undo = [producer, to, from];
    const webPath = dir + '/web.mjs';
    function fix(role, rethrow = false) {
      const file = dir + '/' + role + '.mjs';
      if (!legacy) return [file, "'Missing'", "'Gone'"];
      const alias = role === 'web' ? 'lookup' : 'find';
      const miss = role === 'web' ? 404 : 204;
      return [file, `  const record = ${alias}(value);
  return record === null ? ${miss} : record.status;`, `  try { return ${alias}(value).status; }
  catch (error) {
    ${rethrow ? '' : "if (error.constructor.name === 'Gone') return " + miss + '; '}
    throw error;
  }`];
    }
    const web = fix('web');
    const worker = fix('worker');
    if (i === 4) turn(edit);
    else switch (kind) {
      case 'both': case 'cap': turn(edit, web, worker); break;
      case 'clean-cap': case 'alone': turn(edit); break;
      case 'partial-cap': case 'partial': turn(edit, web); break;
      case 'failed': turn(edit, web, [worker[0], 'not present', worker[2], true]); break;
      case 'unrelated': turn(edit, [dir + '/config.mjs', '1;', '2;']); break;
      case 'sequential': turn(edit); turn(web, worker); break;
      case 'revert': turn(edit, undo); break;
      case 'repeat': turn(edit, undo); turn(edit); break;
      case 'move': turn(edit, [webPath, 'export function', '// public API\nexport function']); break;
      case 'comment': turn(edit, [webPath, 'export function', '/* Gone migration pending */ export function']); break;
      case 'wrong-catch': turn(edit, fix('web', true)); break;
      case 'last': turn(web, worker, edit); break;
    }
  }
  return { start, batches, snapshots, changed, expected: current };
}
