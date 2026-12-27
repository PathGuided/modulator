// Interpret a small literal language over one supplied report. No shell,
// path resolution, pattern compilation or filesystem access.
function words(command) {
  if (typeof command !== 'string' || !/^[\t -~]+$/.test(command)) return null;
  const input = command.trim();
  const word = /(?:'([\w.,:/=+ -]+)'|"([\w.,:/=+ -]+)"|([\w.,:/=+-]+))(?:[ \t]+|$)/y;
  const args = [];
  while (word.lastIndex < input.length) {
    const match = word.exec(input);
    if (!match) return null;
    args.push(match[1] ?? match[2] ?? match[3]);
  }
  return args;
}

function grep(args, lines) {
  const pattern = args.pop();
  if (!pattern || pattern.startsWith('-')) return null;
  let flags = '', before, after;
  while (args.length) {
    const option = args.shift().match(/^-([niF]*)(?:([ABC])(\d*))?$/);
    if (!option || !(option[1] || option[2])) return null;
    flags += option[1];
    if (!option[2]) continue;
    const count = option[3] || args.shift();
    if (!/^[1-9]\d{0,8}$/.test(count)) return null;
    if (option[2] !== 'A') {
      if (before !== undefined) return null;
      before = Number(count);
    }
    if (option[2] !== 'B') {
      if (after !== undefined) return null;
      after = Number(count);
    }
  }
  // Dot is the only regex metacharacter accepted by the tokenizer.
  if (pattern.includes('.') && !flags.includes('F')) return null;
  const fold = s => flags.includes('i') ? s.toLowerCase() : s;
  const needle = fold(pattern);
  const matches = lines.map(line => fold(line).includes(needle));
  let text = '', next = 0;
  for (let i = 0; i < lines.length; i++) {
    if (!matches[i]) continue;
    const start = Math.max(next, i - (before ?? 0));
    if (next && next < start && (before || after)) text += '--\n';
    next = Math.min(lines.length, i + (after ?? 0) + 1);
    for (let j = start; j < next; j++) {
      if (flags.includes('n')) text += (j + 1) + (matches[j] ? ':' : '-');
      text += lines[j] + '\n';
    }
  }
  return { kind: 'grep', text };
}

export function inspect(command, path, text) {
  const args = words(command);
  if (!args || !/^[\w./][\w./-]*$/.test(path) || args.pop() !== path) return null;
  const kind = args.shift();
  if (kind === 'cat' && !args.length) return { kind, text };
  // The harness appends a final exit status without a newline.
  const lines = text.split('\n');
  const terminated = text.endsWith('\n');
  if (terminated) lines.pop();
  function slice(first, last) {
    const selected = lines.slice(first, last);
    if (!selected.length) return '';
    return selected.join('\n') + (terminated || last < lines.length ? '\n' : '');
  }
  if (kind === 'grep') return grep(args, lines);
  if (args.length !== 2 || args[0] !== '-n') return null;
  if (kind === 'sed') {
    const range = args[1].match(/^([1-9]\d{0,8}),([1-9]\d{0,8})p$/);
    if (!range) return null;
    const left = Number(range[1]), right = Number(range[2]);
    if (right < left) return null;
    return { kind, left, right, text: slice(left - 1, right) };
  }
  if (!['head', 'tail'].includes(kind) || !/^[1-9]\d{0,8}$/.test(args[1])) return null;
  const n = Number(args[1]);
  return { kind, text: kind === 'head' ? slice(0, n) : slice(-n, lines.length) };
}
