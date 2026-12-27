import { isDeepStrictEqual as same } from 'node:util';

const standard = ['Hallo!', 'Bonjour!', 'Hello!'];
const expected = {
  clean:standard,
  local:['Hallo!', 'Allo!', 'Hello!'],
  remove:standard,
  repair:['Servus!', 'Bonjour!', 'Hello!'],
  dependency:['Hallo.', 'Bonjour!', 'Hello!'],
  mixed:['Servus!', 'Bonjour!', 'Hi!'],
  rename:['Hallo!', 'Bonjour!', 'Salut!'],
  replace:['Hallo!', 'Salut!', 'Hello!'],
  pin:['Hallo!', 'Bonjour!', 'Welcome!'],
  move:['Hallo!', 'Bonjour!', 'Welcome!'],
};

export function grade(task, row) {
  const ids = ['greeting','regional','fallback'];
  const reads = expected[task].map((output,i) => ({
    id:ids[i], output, current:true, exact:true, exposed:false, tags:'',
  }));
  const failed = reads.flatMap(({id, output},i) => output === standard[i] ? [] : [id]);
  return same(reads,row.reads) && same(failed,row.failed) ? 'P' : 'F';
}
