const app = 'checkout/summary.ts', lib = 'pricing/table.ts';
const narrow = { files: [app], include: [] };
const importRate = "import type { Rate } from '../pricing/table';\nexport type Receipt = Rate;\n";
const exported = "export { rate } from '../pricing/table';\n";
const through = "export { rate } from '../api/public';\n";
const override = ['--noCheck', 'false'];
const paused = { noCheck: true };

export const cases = {
  ordinary: {},
  barrel: { narrow, app: through },
  typeOnly: { narrow, app: importRate },
  unreachable: { narrow },
  mapped: { narrow, opts: { paths: { public: ['./api/public'] } }, app: "export { rate } from 'public';\n" },
  inherited: { parent: paused },
  reset: { parent: paused, opts: { noCheck: false }, narrow, app: through },
  restore: { parent: paused, cli: override, narrow, app: importRate },
  disable: { cli: [...override, '--noCheck', 'true'] },
  enable: { opts: paused, cli: ['--noCheck', 'true', ...override] },
  banner: { header: '/* Pricing data */\n/// @ts-nocheck\n' },
  lastCheck: { header: '// @ts-nocheck\n// @ts-check\n' },
  lastNoCheck: { header: '// @ts-check\n// @ts-nocheck\n', narrow, app: through },
  inactive: { before: '// @ts-nocheck\n' },
  local: { before: '// @ts-ignore\n' },
  commentGap: { before: '// @ts-ignore\n// Keep this row aligned.\n\n', cli: override },
  block: { before: '/* @ts-ignore */\n' },
  spent: { header: '// @ts-ignore\n' },
  trailing: { after: '// @ts-ignore\n' },
  trailingInScope: { narrow, app: exported, after: '// @ts-ignore\n' },
};

// Disjoint calibration projects use different directories and a different payload.
export const calibration = [
  { path: 'invoices', prop: 'days', cli: override },
  { path: 'dispatch', prop: 'stops', before: '// @ts-ignore\n', opts: paused },
];

export function project({ path = 'pricing', prop = 'cents', opts, parent, cli = [], app: bridge = '',
  narrow: root, header = '', before = '', after = '' }) {
  const module = path === 'pricing' ? lib : path + '/rules.ts';
  const entry = path === 'pricing' ? app : path + '/screen.ts';
  const files = {
    'package.json': '{"private":true}',
    'tsconfig.json': JSON.stringify({
      ...(parent && { extends: './shared.json' }),
      compilerOptions: { target: 'es2022', strict: true, types: [], lib: ['es5'], skipLibCheck: true, ...opts },
      ...root,
    }),
  };
  if (parent) files['shared.json'] = JSON.stringify({ compilerOptions: parent });
  if (path === 'pricing') files['api/public.ts'] = exported;
  const changes = {};
  for (const [name, prefix, value, suffix] of [
    [module, header + 'export type Rate = { ' + prop + ': number };\n' + before, 'rate', after],
    [entry, bridge + 'type Total = { ' + prop + ': number };\n', 'total', ''],
  ]) {
    const type = value === 'rate' ? 'Rate' : 'Total';
    const initial = prefix + 'export const ' + value + ': ' + type + ' = { ' + prop + ': 10 };\n' + suffix;
    files[name] = initial;
    changes[name] = initial.replace(': 10 }', ': 25 }');
  }
  return { files, changes, cli };
}
