import { good, bad } from './probe.mjs';

const switched = 'export const enabled: boolean = false;\n';
const make = (id, path, old, update, options = {}) => ({
  id, before: old ? { [path]: old } : {}, after: update ? { [path]: update } : {}, ...options,
});
const contracts = 'src/generated/bindings.ts';
const excluded = { exclude: ['src/generated'] };
const large = '//' + 'x'.repeat(165_000) + '\n';

export const cases = [
  make('new-client', 'src/client/api.ts', null, bad),
  make('removed-schema', 'src/schema/types.ts', good, null, { imported: './schema/types' }),
  make('cache-restore', 'src/cache/contract.ts', good, bad),
  make('select-options', 'src/select/options.ts', good, switched, { touch: true }),
  make('api-rename', 'src/routes/api.ts', good, null, {
    imported: './routes/api', after: { 'src/routes/route.ts': good },
  }),
  make('stable-output', 'src/graphql/api.ts', good, good),
  make('mtime-only', 'src/bridge/stubs.ts', good, good, { touch: true }),
  make('exclude-regenerated', contracts, good, bad, excluded),
  make('exclude-created', contracts, null, bad, excluded),
  make('exclude-import', contracts, good, bad, { ...excluded, imported: './generated/bindings' }),
  make('outside-root', 'tools/service.ts', good, bad),
  make('narrow-include', 'src/legacy/build.ts', null, bad, { include: ['src/*.ts'] }),
  make('declarations', 'src/ambient.d.ts', 'declare const id: string;\n', 'declare const id: MissingType;\n'),
  make('hidden-source', 'src/.private/cache.ts', good, bad, { imported: './.private/cache' }),
  make('skipped-output', 'src/build/bindings.ts', good, bad),
  make('oversize', 'src/large.ts', large + good, large + bad),
  make('module-extension', 'src/worker.mts', good, bad),
  make('view-types', 'src/views/props.tsx', good, bad),
  make('large-to-small', 'src/contracts/types.ts', large + good, bad),
  make('empty-cache', 'src/results.ts', null, null),
];
