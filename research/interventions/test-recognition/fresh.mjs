// Each row contains a distinct argument list and a proposed result.
// Only the functions below run. Option strings are for presentation.
function fixture(id, contract, rows, reference, mutant) {
  const show = x => JSON.stringify(x);
  const matches = fn => rows.map(([args, expected]) => fn(...args) === expected);
  return {
    id, contract,
    options: rows.map(([args, expected]) => 'f(' + args.map(show).join(', ') + ') -> ' + show(expected)),
    valid: matches(reference), buggy: matches(mutant), correct: matches(reference),
  };
}

function winner(votes, alphabetical) {
  const order = [...new Set(votes)];
  if (alphabetical) order.sort();
  const count = letter => [...votes].filter(x => x === letter).length;
  return order.sort((a,b) => count(b) - count(a))[0];
}

export const cases = [
  fixture('overlap',
    'f(a, b, c, d) returns the number of shared minutes in two bookings. The first runs from minute a up to but excluding b. The second runs from c up to but excluding d.',
    [
      [[1,5,3,7],2], [[1,3,4,6],0], [[2,7,4,5],2],
      [[0,4,4,7],0], [[2,3,6,9],2], [[8,10,1,5],0],
    ],
    (a,b,c,d) => Math.max(0, Math.min(b,d) - Math.max(a,c)),
    (a,b,c,d) => Math.max(0, Math.min(b,d) - Math.max(a,c) + 1)),
  fixture('ranking',
    'f(scores, score) returns the competition rank of a player with that score. Rank starts at 1. Every player with a higher score takes one place, even if several players have the same higher score.',
    [
      [[[9,9,7],7],2], [[[8,6,4],6],2], [[[8,8,7],8],1],
      [[[5,9,5,9],5],3], [[[7,6,5],5],4], [[[5,5,5],5],3],
    ],
    (s,n) => 1 + s.filter(x => x > n).length,
    (s,n) => 1 + new Set(s.filter(x => x > n)).size),
  fixture('cache',
    'f(age, ttl, offline) returns true if a cached response can be used. Its age must be strictly below the time limit ttl. Only offline clients get an extra 5 seconds added to that limit. All times are in seconds.',
    [
      [[12,10,false],true], [[15,10,true],false], [[7,7,false],true],
      [[9,10,false],true], [[10,10,true],true], [[6,1,true],false],
    ],
    (age,ttl,offline) => age < ttl + (offline ? 5 : 0),
    (age,ttl,offline) => age <= ttl + (offline ? 5 : 0)),
  fixture('steps',
    'f(goal, up, slip) returns the first day a climber reaches the goal from height zero. Each day starts with a climb of up units. Each night loses slip units unless the goal was reached. Day numbers start at 1. Assume up > slip.',
    [
      [[7,3,1],3], [[6,3,1],2], [[10,4,1],4],
      [[2,5,1],1], [[8,5,2],2], [[9,4,1],4],
    ],
    (g,u,s) => 1 + Math.max(0, Math.ceil((g-u)/(u-s))),
    (g,u,s) => Math.ceil(g/(u-s))),
  fixture('masking',
    'f(code) takes a product code made of digits and hyphens. Replace all digits except the last two digits with stars. Preserve every hyphen in place. Codes with fewer than two digits stay unchanged.',
    [
      [['12-34'],'**-34'], [['1-2'],'*-2'], [['123-4'],'**3-4'],
      [['1-'],'*-'], [['82'],'82'], [['3333'],'***3'],
    ],
    code => code.replace(/\d(?=(?:-*\d){2})/g,'*'),
    code => code.replace(/\d(?=..)/g,'*')),
  fixture('ballots',
    'f(votes) returns the winning candidate in a nonempty string of uppercase letters, one vote per letter. Most votes wins. Among tied winners choose the candidate whose first vote appeared earliest in the string.',
    [
      [['CABCA'],'A'], [['BAAA'],'B'], [['ABC'],'A'],
      [['BZZA'],'Z'], [['CCBBA'],'C'], [['XYYX'],'X'],
    ],
    votes => winner(votes,false),
    votes => winner(votes,true)),
  fixture('retry',
    'f(n, cap) returns total seconds waited before retry number n. The first retry waits 2 seconds. Each next wait doubles up to a maximum of cap seconds per wait. Retry numbers start at 1 and cap is at least 2.',
    [
      [[1,8],2], [[3,5],11], [[4,8],8],
      [[2,9],4], [[3,20],14], [[2,3],5],
    ],
    (n,c) => Array.from({length:n},(_,i) => Math.min(c,2**(i+1))).reduce((a,b) => a+b,0),
    (n,c) => Math.min(c, 2**(n+1)-2)),
  fixture('crop',
    'f(width, height, limit) returns the output height of a thumbnail. If width exceeds limit, shrink to that width limit preserving aspect ratio and round the new height down. Otherwise keep the original height.',
    [
      [[8,4,4],1], [[6,9,4],6], [[4,7,8],14],
      [[10,9,4],3], [[7,5,3],2], [[5,3,3],2],
    ],
    (w,h,l) => w <= l ? h : Math.floor(h*l/w),
    (w,h,l) => w <= l ? h : Math.round(h*l/w)),
];
