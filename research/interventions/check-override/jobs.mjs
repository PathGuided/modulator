const override = ['--noCheck','false'];
const narrow = { files: ['ui/panel.ts'], include: [] };
const imported = 'import { format } from "../core/format";\nexport const sample = format(1);\n';
export const cases = {
  explicit: { args: override },
  nested: { opts: { noCheck: true }, args: override },
  inherits: { inherited: true, args: override },
  skipped: { opts: { noCheck: true } },
  disabled: { args: ['--noCheck'] },
  both: { args: ['--noCheck', 'true', ...override] },
  latest: { args: [...override, '--noCheck'] },
  directive: { prefix: '// @ts-nocheck\n' },
  comment: { prefix: '// Before switching, remove @ts-nocheck from old files.\n' },
  local: { prefix: '// @ts-ignore\nconst legacy: number = "old";\n' },
  offscope: { config: narrow },
  dependency: { config: narrow, consumer: imported },
  ignore: { config: { exclude: ['core'] }, consumer: imported },
  exclude: { config: { exclude: ['core'] } },
  outside: { config: narrow, args: override },
  suppress: { prefix: '// @ts-nocheck\n', args: override },
};
export function job(id) {
  const { opts, args = [], config, prefix = '', inherited, consumer = '' } = cases[id];
  const files = {
    'package.json': '{"private":true}',
    'tsconfig.json': JSON.stringify({
      ...(inherited && { extends: './base.json' }),
      compilerOptions: { target: 'es2022', types: [], lib: ['es5'], skipLibCheck: true, strict: true, ...opts },
      ...config,
    }),
    'core/format.ts': 'export const format = (n: number) => n;\n',
    'ui/panel.ts': 'export const width = 6;\n',
  };
  if (inherited) files['base.json'] = '{"compilerOptions":{"noCheck":true}}';
  const edits = {
    'core/format.ts': prefix + 'export const format = (n: number) => n + Math.round(7);\n',
    'ui/panel.ts': consumer + 'export const width = Math.round(7);\n',
  };
  return { files, edits, args: ['-p','tsconfig.json', ...args] };
}
