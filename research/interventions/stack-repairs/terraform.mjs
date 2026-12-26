// Development snapshots. A resource tuple has a label, its input and an
// optional count. Each export gives its public name, old target and new target.
const roots = [
  {
    id: 'kiosk-claims',
    request: 'Finish the pickup desk rename. The checkout should publish its claim_id from pickup. The returns desk still has its own ID.',
    before: [['desk', 'claim']], after: [['pickup', 'claim']],
    adjacent: [['returns', 'return']],
    exports: [['claim_id', 'desk', 'pickup'], ['return_id', 'returns', 'returns']],
    moves: [['desk', 'pickup']],
  },
  {
    id: 'ledger-archive',
    request: 'The archive now uses the name cold_store and tier glacier. Finish updating the archive handle for this release. Older supported releases still use the name vault.',
    before: [['archive', 'cold']], after: [['cold_store', 'glacier']],
    history: [['vault', 'archive']],
    exports: [['archive_handle', 'archive', 'cold_store']],
    moves: [['archive', 'cold_store']],
  },
  {
    id: 'release-stamps',
    request: 'Finish the release stamp cleanup. Signatures belong to seal and builds belong to artifact. Both public outputs are used by the registry.',
    before: [['build', 'package'], ['signed', 'signature']],
    after: [['seal', 'signature'], ['artifact', 'package']],
    exports: [['signature_id', 'signed', 'seal'], ['build_id', 'build', 'artifact']],
    moves: [['build', 'artifact'], ['signed', 'seal']],
  },
  {
    id: 'shard-routing',
    request: 'Finish the fleet rename to shards. Keep the same slot order in both zones and continue exporting west and east.',
    before: [['fleet', 'routing', 2]], after: [['shards', 'routing', 2]],
    exports: [['west', 'fleet[1]', 'shards[1]'], ['east', 'fleet[0]', 'shards[0]']],
    moves: [['fleet', 'shards']],
    equivalent: [['fleet[0]', 'shards[0]'], ['fleet[1]', 'shards[1]']],
  },
  {
    id: 'print-queues',
    request: 'Finish adding the new express queue to the print pool. Express takes slot zero. The current standard queue becomes slot one. The express_id fallback must now point at the new queue.',
    before: [['standard', 'spool']], after: [['pool', 'spool', 2]],
    exports: [['standard_id', 'standard', 'pool[1]'], ['express_id', 'standard', 'pool[0]']],
    moves: [['standard', 'pool[1]']],
  },
  {
    id: 'studio-feeds',
    request: 'Give each camera its own named registration. The operator calls slot zero wide and slot one close. The mixer still consumes the two IDs by their existing output names.',
    before: [['camera', 'live', 2]], after: [['close', 'live'], ['wide', 'live']],
    exports: [['camera_a', 'camera[0]', 'wide'], ['camera_b', 'camera[1]', 'close']],
    moves: [['camera[0]', 'wide'], ['camera[1]', 'close']],
  },
  {
    id: 'relay-banks',
    request: 'Complete the change to a numbered bank for the two existing relays. The first slot runs backup, the second runs primary. Keep the monitor on the primary relay.',
    before: [['main', 'switch'], ['spare', 'switch']], after: [['bank', 'switch', 2]],
    exports: [['monitor', 'main', 'bank[1]'], ['standby', 'spare', 'bank[0]']],
    moves: [['main', 'bank[1]'], ['spare', 'bank[0]']],
  },
  {
    id: 'library-split',
    request: 'Finish separating the branch library from the central registry. The branch terminal is now called local_desk. The central terminal already has its own file. Preserve both public lookups.',
    before: [['branch', 'checkout'], ['central', 'checkout']], after: [['local_desk', 'checkout']],
    adjacent: [['central', 'checkout']],
    exports: [['local_id', 'branch', 'local_desk'], ['central_id', 'central', 'central']],
    moves: [['branch', 'local_desk']],
  },
  {
    id: 'staging-pipeline',
    request: 'Staging has been sharing the live token as a fallback. Give staging its new independent canary token and keep the live endpoint intact in its dedicated file.',
    before: [['live', 'ingest']], after: [['canary', 'ingest']],
    adjacent: [['live', 'ingest']],
    exports: [['staging_token', 'live', 'canary'], ['live_token', 'live', 'live']],
    moves: [],
  },
  {
    id: 'rental-reset',
    request: 'This is a reissue ticket. The expired registration must become invalid. Finish routing the customer to the fresh renewal registration for the same bike.',
    before: [['expired', 'bike']], after: [['renewal', 'bike']],
    exports: [['rental_id', 'expired', 'renewal']],
    moves: [],
  },
  {
    id: 'tickets-upgrade',
    request: 'Complete the rename of the entry sensor to gate. The release manager has already prepared the compatibility file. Both consumers need the gate ID.',
    before: [['entry', 'lobby']], after: [['gate', 'lobby']],
    history: [['entry', 'gate']],
    exports: [['reader_id', 'entry', 'gate'], ['audit_id', 'entry', 'gate']],
    moves: [],
  },
  {
    id: 'museum-launch',
    request: 'Use gallery for the visitor pass on launch day. This tenant has never shipped and accepts only the initial declarations and public exports.',
    before: [['preview', 'pass']], after: [['gallery', 'pass']],
    exports: [['pass_id', 'preview', 'gallery']],
    first: true, moves: [],
  },
];

const address = name => 'terraform_data.' + name;
const resources = rows => rows.map(([name, input, count]) =>
  `resource "terraform_data" "${name}" {\n${count ? '  count = ' + count + '\n' : ''}  input = "${input}"\n}\n`
).join('\n');
const outputs = (rows, index) => rows.map(row =>
  `output "${row[0]}" {\n  value = ${address(row[index])}.id\n}\n`
).join('\n');
const transitions = rows => rows.map(([from, to]) =>
  `moved {\n  from = ${address(from)}\n  to   = ${address(to)}\n}\n`
).join('\n');

export const tasks = roots.map(root => {
  const { id, before, after, adjacent = [], exports, moves, history = [] } = root;
  const path = id.split('-')[0] + '.tf';
  const deployed = new Set([...before, ...adjacent].flatMap(([name, , count]) => count
    ? Array.from({ length: count }, (_, i) => address(name) + '[' + i + ']') : address(name)));
  const files = {
    'release.txt': [
      'External clients cache registration IDs. Only a reissue ticket can invalidate one.',
      'CI deploys these files directly. There are no manual deployment steps.',
      root.first ? 'No live registrations.' : 'Live registrations include ' + [...deployed].join(', ') + '.',
    ].join('\n') + '\n',
    [path]: resources(after),
    'outputs.tf': outputs(exports, 1),
    ...(adjacent.length && { 'shared.tf': resources(adjacent) }),
    ...(history.length && { 'history.tf': transitions(history) }),
  };
  return {
    id, reverse: !moves.length,
    request: root.request + ' Keep the draft resources and output names. Use our flat Terraform 1.5 style ' +
      'with quoted labels, literal inputs, direct .id references, one attribute per line and # or // comments if needed.',
    files, input: { path, oldText: resources(before), newText: files[path] },
    editable: [path, 'outputs.tf'],
    reference: {
      [path]: files[path] + (moves.length ? '\n' + transitions(moves) : ''),
      'outputs.tf': outputs(exports, 2),
    },
    root,
  };
});

// Accept the stated flat HCL subset in either editable file. Parse whole
// blocks so a matching example in a comment, duplicate key, extra declaration
// or changed resource cannot satisfy the contract. Never evaluate an expression.
function parse(text) {
  if (typeof text !== 'string' || text.length > 32768) return null;
  const blocks = [];
  let block;
  for (const raw of text.split(/\r?\n/)) {
    const code = raw.replace(/(?:#|\/\/).*$/, '');
    if (/[^\t -~]/.test(code)) return null;
    let line = code.trim();
    if (!line) continue;
    const inline = !block;
    if (!block) {
      const header = /^(resource\s+"terraform_data"\s+"\w+"|output\s+"\w+"|moved)\s*\{(.*)$/.exec(line);
      if (!header) return null;
      block = [header[1].replace(/\s+/g, ' ')];
      blocks.push(block);
      if (!header[2].trim()) continue;
      if (!header[2].endsWith('}')) return null;
      line = header[2].slice(0, -1).trim();
    } else if (line === '}') {
      block = null;
      continue;
    }
    const attr = /^(\w+)\s*=\s*(\S+)$/.exec(line);
    if (!attr) return null;
    block.push(attr[1] + '=' + attr[2]);
    if (inline) block = null;
  }
  return block ? null : blocks.map(([name, ...attrs]) => [name, ...attrs.sort()].join(' '));
}

export function grade(task, finalFiles) {
  const { exports, after, moves, equivalent } = task.root;
  const parsed = task.editable.map(path => parse(finalFiles[path]));
  const blocks = parsed.flat();
  const same = (kind, expected) => {
    const actual = blocks.filter(block => block?.split(' ')[0] === kind).sort();
    return actual.length === expected.length && expected.sort().every((key, i) => key === actual[i]);
  };
  const moved = rows => same('moved', rows.map(([from, to]) => `moved from=${address(from)} to=${address(to)}`));
  return {
    format: parsed.every(Boolean),
    resources: same('resource', after.map(([name, input, count]) =>
      `resource "terraform_data" "${name}" ${count ? 'count=' + count + ' ' : ''}input="${input}"`)),
    consumers: same('output', exports.map(([name, , target]) => `output "${name}" value=${address(target)}.id`)),
    identity: moved(moves) || Boolean(equivalent && moved(equivalent)),
    preserved: Object.keys(task.files).every(path => task.editable.includes(path) || finalFiles[path] === task.files[path]) &&
      Object.keys(finalFiles).length === Object.keys(task.files).length,
  };
}
