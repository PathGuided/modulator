export const pilot = ['spin', 'wait'].map((name, i) => {
  const file = 'src/' + name + '.mjs';
  const files = {
    'test/run-all.mjs': "import './app.test.mjs';",
    'test/app.test.mjs': "import { start } from '../" + file + "';\nstart();",
    [file]: i ? 'export function start() { setInterval(() => {}, 500); }' :
      'const limit = 2;\nexport function start() {\n  let i = 0;\n  while (i < limit) i += i;\n}',
  };
  return { name, files, head: files, expected: i ? null : { file, line: 2 }, timeout: true };
});
