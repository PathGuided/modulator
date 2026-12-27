function project(name, ms, kind) {
  const path = 'src/' + name + '.mjs';
  const spin = kind === 'loop';
  const body = kind === 'work'
    ? 'const until = Date.now() + ' + ms + '; while (Date.now() < until) {}'
    : (ms ? 'await new Promise(done => setTimeout(done, ' + ms + '));\n' : '') +
      (spin ? 'let i = 4; while (i > 0) i = i > 1 ? i - 1 : i;' : '');
  const files = {
    'test/run-all.mjs': "import { verify } from './clock.test.mjs';\nawait verify();",
    'test/clock.test.mjs': "import { finish } from '../" + path + "';\nexport async function verify() { await finish(); console.log('done'); }",
    [path]: 'export async function finish() {\n' + body + '\n}',
  };
  return { name, files, head: files, expected: spin ? { file: path } : null, timeout: spin, output: spin ? '' : 'done\n' };
}

export const examples = [project('initial', 100, 'loop'), project('clean', 150, 'work')];
export const panel = [0, 25, 125, 310].map(ms => project('hang' + ms, ms, 'loop'));
for (const ms of [820, 865, 895, 915]) {
  for (const kind of ['work', 'wait']) panel.push(project(kind + ms, ms, kind));
}

export const repeatTasks = ['hang0', 'hang125', 'work895', 'wait895', 'work915', 'wait915']
  .flatMap(name => [1, 2, 3].map(round => ({ ...panel.find(t => t.name === name), name: name + '-' + round })));
