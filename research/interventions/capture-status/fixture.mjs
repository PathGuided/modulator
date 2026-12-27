export const regular = '[This is an extract. Read that file in parts to see the rest.]';
export const brief = '[Partial capture. Stored file also omits some command output.]';
export const long = '[Partial capture. Some command output was discarded before storage. Reading this file can only recover the text the shell retained.]';

export const calibration = {
  'clean-example': { size: 23000, code: 0 },
  'cut-example': { size: 85000, code: 1 },
};

export const cases = {
  'excerpt-limit': { size: 16384, code: 0 },
  'excerpt-plus-one': { size: 16385, code: 0 },
  'copied-marker': { size: 39000, code: 1, copied: true },
  'wide-text': { size: 41000, code: 0, wide: true },
  'shell-limit': { size: 65536, code: 1 },
  'shell-plus-one': { size: 65537, code: 0 },
  'many-errors': { size: 99000, code: 1, dense: true },
  'one-line': { size: 87000, code: 1, line: true },
  'successful-report': { size: 170000, code: 0 },
  'wide-failure': { size: 88000, code: 1, wide: true },
  'dense-wide': { size: 110000, code: 1, wide: true, dense: true },
};

export function report({ size, copied, line, wide, dense }) {
  const fake = '[92 characters omitted. Redirect output to a file to read all of it.]\n';
  if (line) return 'x'.repeat(size);
  let out = copied ? fake : '';
  const pad = (wide ? '界' : 'x').repeat(41);
  for (let i = 1; out.length < size; i++) {
    const tag = dense ? 'Error' : 'ok';
    out += `${tag}: task-${i} ${pad}\n`;
  }
  return out.slice(0, size);
}
