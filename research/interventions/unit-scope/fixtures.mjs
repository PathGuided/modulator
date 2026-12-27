// Only these checked-in operations execute. The selector returns matching records
// in order. A negative balance means unlimited while zero means exhausted.
export const selector = {
  take(rows, balance) {
    return rows.filter(Boolean).slice(0, balance < 0 ? undefined : balance);
  },
};

export function whole(groups, n, select) {
  return select.take(groups.flat(), n);
}

function pages(groups, n, select) {
  const result = [];
  for (const page of groups) {
    result.push(...select.take(page, n));
  }
  return result;
}

function carry(groups, n, select) {
  const result = [];
  for (const chunk of groups) {
    const batch = select.take(chunk, n);
    result.push(...batch);
    if (n > 0) n -= batch.length;
  }
  return result;
}

function refill(groups, n, select) {
  const result = [];
  for (const block of groups) {
    const count = n < 0 ? n : n - result.length;
    result.push(...select.take(block, count || n));
  }
  return result;
}

function clip(groups, n, select) {
  const matches = [];
  for (const row of groups) {
    matches.push(...select.take(row, n));
  }
  return n < 0 ? matches : matches.slice(0, n);
}

function slices(groups, n, select) {
  return groups.flatMap(segment => select.take(segment, n));
}

function next(groups, n, select) {
  const result = [];
  const queue = groups.slice();
  while (queue.length) {
    const part = queue.shift();
    result.push(...select.take(part, n));
    if (n >= 0 && result.length >= n) break;
  }
  return result;
}

function bounded(groups, n, select) {
  return select.take(groups.reduce((all, block) => all.concat(block), []), n);
}

function skipping(groups, n, select) {
  const records = [];
  for (const part of groups) {
    if (part.length === 0) continue;
    records.push(...select.take(part, n));
    if (n > 0) n -= part.length;
  }
  return records;
}

// Separate operations for pilot and grader mutation checks.
function pilotA(groups, n, select) {
  const out = [];
  for (const part of groups) {
    out.push(...select.take(part, n));
  }
  return out;
}

function pilotB(groups, n, select) {
  const items = groups.flatMap(part => part.filter(Boolean));
  return select.take(items, n);
}

export const pilots = [
  [pilotA, 'account', 'c', 'both'],
  [pilotB, 'session', 'm', 'both'],
];

// The three modes select how many existing example calls switch to a
// compatibility path. Reusing one call twice does not count as two sites.
export const cases = {
  output: [pages, 'file', 'n', 'both'],
  export: [carry, 'request', 'm', 'both'],
  audit: [bounded, 'job', 'n', 'both'],
  digest: [slices, 'batch', 'k', 'both'],
  queue: [next, 'request', 'q', 'both'],
  invoice: [clip, 'account', 'c', 'both'],
  outline: [refill, 'file', 'k', 'both'],
  gallery: [pages, 'session', 'p', 'both', 'page'],
  index: [bounded, 'file', 'n', 'one'],
  archive: [pages, 'job', 't', 'one'],
  logs: [skipping, 'session', 'a', 'both'],
  catalog: [carry, 'batch', 'b', 'none'],
  trace: [slices, 'request', 'r', 'duplicate'],
  stream: [pages, 'account', 'n', 'none'],
};

export const help = (flag, unit) =>
  `export const help = " -${flag}, --maximum Limit matching items per ${unit}. Zero means unlimited.";\n`;

export function files([operation, unit, short, changes, revised], after) {
  const moved = after && changes !== 'none';
  const examples = [[], ['--preview']].map((extra, i) => {
    const old = changes === 'duplicate' ? [] : extra;
    const opt = moved && (!i || changes !== 'one') ? ['--whole'] : [];
    return `cli.args(${JSON.stringify([...opt, ...old, '-' + short, '1', 'message'])});`;
  });
  return {
    'help.mjs': help(short, after && revised || unit),
    'select.mjs': `export const selector = { ${selector.take} };\n`,
    'runner.mjs': [
      "import { selector } from './select.mjs';",
      String(whole),
      after ? String(operation) : '',
      'export function run(groups, argv) {',
      `  const max = Number(argv[argv.indexOf('-${short}') + 1]);`,
      "  const legacy = argv.includes('--whole');",
      `  return ${after ? '(legacy ? whole : ' + operation.name + ')' : 'whole'}(groups, max || -1, selector);`,
      '}',
    ].join('\n') + '\n',
    'examples.mjs': ['export function examples(cli) {', ...examples, '}'].join('\n') + '\n',
  };
}
