// Synthetic project snapshots. Each mapping names a source and its destination key.
function example(request, source, current, changes) {
  const files = { 'release.json': source, 'app.json': current };
  const expected = structuredClone(files);
  for (const [dest, src] of Object.entries(changes)) {
    if (!(dest in current) || !(src in source)) throw new Error('Unknown fixture key');
    expected['app.json'][dest] = source[src];
  }
  return { request: request + ' Copy from release.json into app.json. Keep unrelated fields unchanged.', files, expected };
}

const pilot = {
  'event-topics': example('Point audit, refunds and orders at the matching version 2 topics. Leave invoicing alone.',
    { audit2: 'eu.billing.v2.merchant.audit.ingestion', refunds2: 'eu.billing.v2.merchant.refunds.applied', refunds1: 'eu.billing.v1.merchant.refunds.applied', orders2: 'eu.sales.v2.customer.orders.created' },
    { invoices: 'invoices', orders: 'orders', refunds: 'refunds', audit: 'audit' },
    { orders: 'orders2', audit: 'audit2', refunds: 'refunds2' }),
  'tenant-ids': example('Install the production tenant IDs for all four regions. Do not use staging IDs.',
    { eastProd: '41da05cc-a3f1-4c1e-8178-b31f48af8ed0', westStaging: '1df2dd31-44d5-477f-b302-f1fd5e1a2f36', southProd: 'c647a051-b82e-4abe-9674-dfb6c0fcffca', westProd: '4679c959-eaf9-4f75-8418-e201e335c689', northProd: '249b2533-3bb8-4a46-aacd-69207e45d105' },
    { north: '', east: '', west: '', south: '', test: 'local' },
    { north: 'northProd', east: 'eastProd', west: 'westProd', south: 'southProd' }),
  'form-copy': example('Adopt the approved French copy for each matching field, keeping whitespace and punctuation.',
    { retry: 'Réessayer dans {{delay}}\u00a0secondes', save: 'Enregistrer «\u00a0{{name}}\u00a0»', close: 'Fermer', error: 'L’opération «\u00a0{{name}}\u00a0» a échoué.\nCode\u00a0: {{code}}' },
    { retry: 'Retry', error: 'Error', save: 'Save', cancel: 'Cancel' },
    { retry: 'retry', error: 'error', save: 'save' }),
  'path-filters': example('Update all three file filters to the new versions with the same keys. Keep the old separator setting.',
    { test: String.raw`^(?!vendor[\\/])(?:[\w.-]+[\\/])*[^\\/]+\.(?:spec|test)\.[cm]?[jt]sx?$`,
      docs: String.raw`^(?:docs|guide)[\\/](?!drafts[\\/])(?:.+[\\/])?[^\\/]+\.mdx?$`,
      source: String.raw`^(?:lib|src)[\\/](?!generated[\\/])(?:.+[\\/])?[^.]+\.[cm]?[jt]sx?$` },
    { source: 'lib', docs: 'docs', test: 'test', separator: '/' },
    { source: 'source', docs: 'docs', test: 'test' }),
  'feature-flags': example('Set the theme to the stable theme. Leave the preview setting untouched.',
    { stable: 'light', experimental: 'dark' }, { theme: 'auto', preview: 'no' }, { theme: 'stable' }),
  'export-templates': example('Upgrade both CSV formats and the failure notification to the corresponding templates. Preserve the old success notification.',
    { user: '"{{user.id}}","{{user.displayName}}","{{user.email}}","{{org.billing.code}}"\r\n',
      team: '"{{team.id}}","{{team.owner.id}}","{{team.displayName}}","{{org.billing.code}}"\r\n',
      error: 'Export "{{file.name}}" failed at row {{row.number}}.\nReason: {{reason}}\nHelp: {{help.url}}' },
    { userCsv: '', teamCsv: '', failure: '', success: 'OK' },
    { userCsv: 'user', teamCsv: 'team', failure: 'error' }),
  'asset-revision': example('Point every asset except icon at the matching high resolution URL. Keep the base path.',
    Object.fromEntries(['hero','splash','tile','share','card','icon'].map((k,i) =>
      [k+'2x', 'https://static.example.org/collections/banyan/2026/12/'+k+'@2x.webp?width='+[1440,1200,480,600,960,72][i]+'&format=webp&fit=cover&crop=center'])),
    { base: '/', share: 'share', card: 'card', hero: 'hero', icon: 'icon', tile: 'tile', splash: 'splash' },
    { share: 'share2x', card: 'card2x', hero: 'hero2x', tile: 'tile2x', splash: 'splash2x' }),
  'package-pins': example('Pin compiler, runtime, adapter and types to their matching release candidates. Keep the stable tooling.',
    { adapter: '4.6.0-rc.8+20261222.1904', runtime: '4.6.0-rc.8+20261222.1901', types: '4.6.0-rc.7+20261221.2209', compiler: '4.6.0-rc.8+20261222.1910', tooling: '5.0.0-beta' },
    { compiler: '^4', adapter: '^4', types: '^4', tooling: '4', runtime: '^4' },
    { compiler: 'compiler', runtime: 'runtime', adapter: 'adapter', types: 'types' }),
};
export const fixture = id => pilot[id];
