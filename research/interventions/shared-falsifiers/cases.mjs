// Fixed examples only. No option text is evaluated as code.
function fixture(id, contract, rows, reference, mutant) {
  const show = x => JSON.stringify(x);
  const matches = fn => rows.map(([args, expected]) => fn(...args) === expected);
  return {
    id, contract,
    options: rows.map(([args, expected]) => 'f(' + args.map(show).join(', ') + ') -> ' + show(expected)),
    valid: matches(reference), buggy: matches(mutant), correct: matches(reference),
  };
}

// A leading dot alone is part of a basename. Later dots still introduce extensions.
function extension(name, skipHidden) {
  const base = name.split('/').at(-1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || (skipHidden && base.startsWith('.'))) return '';
  return base.slice(dot + 1).toLowerCase();
}

// Adjacent means adjacent after filtering, including across a removed item.
function runs(text) {
  return [...text].filter((c,i) => c !== text[i-1]).length;
}

export const cases = [
  fixture('fare',
    'f(zones, member) charges 7 credits per zone. Members get 3 credits off the total. Clamp the final charge to the inclusive range 0 through 25.',
    [
      [[2,true],11], [[4,false],28], [[5,true],25],
      [[0,true],-3], [[3,false],21], [[4,true],22],
    ],
    (z,m) => Math.max(0, Math.min(25, 7*z - (m ? 3 : 0))),
    (z,m) => Math.max(0, Math.min(25, 7*z) - (m ? 3 : 0))),
  fixture('clock',
    'f(hour, offset) adds a signed whole-hour offset to a UTC hour from 0 to 23. Return the new local hour from 0 to 23, wrapping across midnight in either direction.',
    [
      [[1,-4],21], [[23,2],1], [[0,-1],-1],
      [[7,-7],0], [[18,6],24], [[3,-5],22],
    ],
    (h,d) => ((h+d)%24 + 24)%24,
    (h,d) => (h+d)%24),
  fixture('extension',
    'f(path) examines only the name after the last slash. Return the lowercase text after its last dot, or the empty string if there is no dot or the last dot is the first character.',
    [
      [['.env'],'env'], [['v1.2/README'],''], [['lib.min.JS'],'min.js'],
      [['.config.YML'],'yml'], [['docs/end.'],''], [['.app.log'],''],
    ],
    name => extension(name,false),
    name => extension(name,true)),
  fixture('runs',
    'f(stream) deletes every dash, then counts runs of identical consecutive letters. Each maximal nonempty block of the same letter counts once. The input contains only uppercase ASCII letters and dashes.',
    [
      [['AAB'],2], [['A-A'],2], [['-BBB-'],2],
      [['ABBBA'],3], [['AB-B-A'],3], [['---'],0],
    ],
    s => runs(s.replaceAll('-','')),
    s => s.split('-').reduce((sum,part) => sum + runs(part),0)),
  fixture('quota',
    'f(team, user, used) returns remaining seats, never below zero. A numeric user limit overrides the team limit, including zero. Only null means inherit. Subtract used seats from the chosen limit.',
    [
      [[8,null,3],8], [[8,0,3],0], [[6,10,2],4],
      [[4,null,6],0], [[5,0,0],5], [[6,4,1],3],
    ],
    (team,user,used) => Math.max(0,(user ?? team)-used),
    (team,user,used) => Math.max(0,(user || team)-used)),
  fixture('bundles',
    'f(items, bonus) packs items in boxes holding up to 6 each. If bonus is true, add one free item per complete group of 5 original items. Return the fewest boxes needed for all original and free items together.',
    [
      [[5,true],2], [[7,false],2], [[11,true],2],
      [[4,false],0], [[10,true],2], [[16,true],4],
    ],
    (n,b) => Math.ceil((n + (b ? Math.floor(n/5) : 0))/6),
    (n,b) => Math.ceil(n/6) + (b ? Math.ceil(Math.floor(n/5)/6) : 0)),
];
