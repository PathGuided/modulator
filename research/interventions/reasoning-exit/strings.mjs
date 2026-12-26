import {fixture} from './fixture.mjs';

const textCase = (id, contract, rows, reference, mutant) =>
  fixture(id, contract, rows.map(([s, guess]) => [[s], guess]), reference, mutant);

function erase(s) {
  const letters = [];
  for (const c of s) {
    if (c === '#') letters.pop();
    else letters.push(c);
  }
  return letters.join('');
}

export const cases = [
  textCase('string-subject',
    'f(text) trims spaces at both ends of an email subject. Remove at most one leading "Re:" ignoring case, then trim again. Preserve the remaining spelling and interior spaces.',
    [
      ['Re: RE: Go', 'RE: Go'], [' Re: a  b ', 'a b'], ['rE:  Fix ', 'Fix'],
      ['Plan Re: A', 'Plan A'], ['Re:', ''], ['re:Re: Yes', 'Yes'],
    ],
    s => s.trim().replace(/^re:/i,'').trim(),
    s => s.trim().replace(/^(?:re: *)+/i,'')),
  textCase('string-erase',
    'f(keys) processes lowercase letters and # from left to right. Letters append to the output. Each # erases the last remaining letter, doing nothing if the output is empty. Return the resulting text.',
    [
      ['abc#d', 'ad'], ['ab##c', 'ac'], ['#a#b', 'b'],
      ['abc##z', 'az'], ['###', ''], ['ax#by#', 'ay'],
    ],
    erase,
    s => s.replace(/[a-z]#/g,'').replaceAll('#','')),
  textCase('string-packets',
    'f(text) splits an ASCII letter string into groups of three starting at the left. Reverse the letters within each complete group and leave a final shorter group unchanged. Join the groups in their original order.',
    [
      ['ABCDEF', 'CBAFED'], ['abcd', 'dcba'], ['', ''],
      ['abcxyz', 'zyxcba'], ['PQ', 'QP'], ['abcde', 'cbade'],
    ],
    s => s.replace(/.../g,part => [...part].reverse().join('')),
    s => s.replace(/.{1,3}/g,part => [...part].reverse().join(''))),
];
