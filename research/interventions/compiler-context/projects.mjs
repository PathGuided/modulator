const permit = 'number | "offline"';
const label = 'number | "automatic"';
const js = { js: true, prefix: '/** @type {number} */\n' };
const overload = second => [
  'declare function delay(ms: number): number;',
  'declare function delay(ms: ' + second + '): number;',
].join('\n') + '\n';

export const cases = {
  imported: {},
  top: { type: 'any' },
  opaque: { type: 'unknown' },
  broad: { type: 'number | string' },
  automation: { type: label },
  offline: { type: permit },
  disabled: { type: 'number | false' },
  toggle: { type: 'number | true' },
  inferred: { untyped: true },
  license: { header: '/* Copyright\n * Logistics\n */\n// @ts-nocheck\n' },
  wrapped: { prefix: '/* Import migration\n @ts-ignore */\n' },
  unrelated: { prefix: '/* Documentation mentions\n * @ts-ignore but does not activate it */\n' },
  spent: { header: '// @ts-ignore\n' },
  optOut: { header: '// @ts-check\n// @ts-nocheck\n' },
  plainJs: { js: true },
  documentedJs: js,
  checkedJs: { ...js, checkJs: true },
  optIn: { ...js, header: '// @ts-check\n' },
  missing: { exclude: true },
  unchecked: { skip: true },
  direct: { call: 'declare function delay(ms: number): number;\n' },
  overloaded: { call: overload('string') },
  disjoint: { call: overload('Date') },
  conditional: { call: 'declare function delay<T extends number | string>(ms: T): T;\n' },
};

export const calibration = [
  { dir: 'outbound', field: 'settle' },
  { dir: 'inbound', field: 'interval', type: 'any' },
];

// The control edit is always in a separate typed component. Each change is one
// decimal token in ASCII source, so the old/new diff interval is unambiguous.
export function project({ dir = 'transport', field = 'wait', type = 'number', js, untyped, header = '',
  prefix = '', call, exclude, checkJs = false, skip = false }) {
  const control = 'service/' + field + '.ts';
  const edited = dir + '/options.' + (js ? 'js' : 'ts');
  const api = 'types/' + field + '.ts';
  const contract = 'import type { Duration } from "../types/' + field + '";\n';
  const declare = call ?? (js || untyped ? '' : contract);
  const annotation = call || js || untyped ? '' : ': Duration';
  const files = {
    'package.json': '{"private":true}',
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        strict: true, types: [], lib: ['es5'], target: 'es2022', skipLibCheck: true,
        noEmit: true, allowJs: true, checkJs, noCheck: skip,
      },
      files: exclude ? [control, api] : [control, api, edited], include: [],
    }),
    [api]: 'export type Duration = ' + type + ';\n',
    [control]: 'export const retryWindow: number = 40;\n',
    [edited]: header + declare + prefix + 'export const ' + field + annotation + ' = ' + (call ? 'delay(40)' : '40') + ';\n',
  };
  const edits = [control, edited].map(file => {
    const text = files[file].replace('40', '75');
    const pos = text.indexOf('75');
    return { file, text, pos, line: text.slice(0, pos).split('\n').length };
  });
  return { files, edits };
}
