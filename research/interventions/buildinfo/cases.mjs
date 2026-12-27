import { good, bad } from './probe.mjs';

const legal = 'export const enabled: boolean = false;\n';
const route = '.next/types/routes.ts';
const page = '.next/dev/types/page.ts';
const large = '//' + 'x'.repeat(165_000) + '\n';
const repeated = (id, path, old, body, options) => ({ id,
  original: { [path]: old }, change: { [path]: body }, ...options });
const added = (id, path, value, original = { [route]: good }) => ({
  id, original, change: { [path]: value },
});

export const cases = [
  repeated('hidden-route', route, good, bad),
  repeated('dev-page', page, good, bad),
  repeated('large-generated', '.next/types/contracts.ts', large + good, large + bad),
  repeated('env-declaration', 'next-env.d.ts', 'declare const env: string;\n', 'declare const env: MissingEnv;\n'),
  repeated('nested-build', '.next/types/build/index.ts', good, bad),
  repeated('ambient-module', '.next/types/service.d.ts', 'declare const id: number;\n', 'declare const id: MissingID;\n'),
  repeated('route-group', '.next/types/(admin)/view.ts', good, bad),
  repeated('remove-import', '.next/types/view.ts', good, null, {
    original: { [route]: 'export * from "./view";\n', '.next/types/view.ts': good },
  }),
  added('sibling', '.next/types/validators.ts', bad),
  added('dev-sibling', '.next/dev/types/navigation.ts', bad, { [page]: good }),
  added('new-directory', '.next/types/account/validator.ts', bad),
  added('new-dev-output', page, bad),
  added('first-generated', route, bad, {}),
  repeated('stable-file', route, good, good, { change: {} }),
  repeated('restored-cache', page, good, good),
  repeated('healthy-replacement', route, good, legal),
  repeated('exclude-helper', '.next/types/private/helper.ts', good, bad, { exclude: ['.next/types/private'] }),
  added('outside-types', '.next/cache/index.ts', bad),
  added('temporary-text', '.next/types/paths.txt', bad),
  added('healthy-sibling', '.next/types/render.ts', legal),
  { ...added('ignored-sibling', '.next/types/draft.ts', bad), exclude: ['.next/types/draft.ts'] },
  repeated('cache-removed', page, good, good, { change: {}, dropInfo: true }),
  repeated('disabled', route, good, bad, { incremental: false }),
  repeated('disabled-clean', route, good, good, { incremental: false, change: {} }),
];
