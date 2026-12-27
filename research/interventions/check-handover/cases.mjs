const sibling = 'export const limit: number = 1;\n';
const wrong = 'export const limit: number = "one";\n';
const add = (path, body) => ({ write }) => write(path, body);
const restore = ({ project, write }) => write('src/api.ts', project.files['src/api.ts']);
export const changes = {
  'relay-delay': restore,
  'preview-density': add('README.md', 'Standard preview settings.\n'),
  'queue-envelope': ({ write, reference }) => write('src/client.ts', reference['src/client.ts'] + '// callback\n'),
  'cache-lifetime': ({ raw }) => { delete raw.events; },
  'upload-timing': add('src/generated.ts', wrong),
  'regional-copy': ({ write, reference }) => write('src/worker.ts', reference['src/worker.ts'] + wrong),
  'print-receipt': add('src/totals.ts', sibling),
  'audit-source': ({ write, reference }) => write('smoke.test.mjs', reference['smoke.test.mjs'] + '// runtime coverage\n'),
  'shortcut-policy': ({ write, reference }) => write('package.json', reference['package.json'] + '\n'),
  'shard-range': ({ write, reference }) => {
    const config = JSON.parse(reference['tsconfig.json']);
    config.compilerOptions.strict = 'yes';
    write('tsconfig.json', JSON.stringify(config));
  },
  'cold-storage': ({ write, reference }) => write('src/client.ts', reference['src/client.ts'] + wrong),
  'catalog-tags': add('src/limits.ts', wrong),
  'warehouse-contact': add('src/generated.ts', sibling),
  'billing-result': add('docs.txt', 'Update the billing example.\n'),
};
