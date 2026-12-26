function fixture(id, contract, rows, reference, mutant) {
  const show = x => JSON.stringify(x);
  const matches = fn => rows.map(([args, expected]) => fn(...args) === expected);
  return {
    id, contract,
    options: rows.map(([args, expected]) => 'f(' + args.map(show).join(', ') + ') -> ' + show(expected)),
    valid: matches(reference), buggy: matches(mutant), correct: matches(reference),
  };
}

const sessions = (times,gap,split) => times.filter((t,i) => !i || split(t-times[i-1],gap)).length;
const checksum = digits => digits.reduce((n,x,i) => n+x*(i%2 ? 1 : 3),0)%10;
const rain = (bars,wall) => bars.slice(1,-1).reduce((n,h,i) =>
  n+Math.max(0,Math.min(wall(bars.slice(0,i+1).reverse()),wall(bars.slice(i+2)))-h),0);

export const cases = [
  fixture('versions',
    'f(a, b) returns true if version a is strictly newer than b. Each version consists of a major and minor integer separated by a dot. Compare major numbers first, then minor numbers.',
    [
      [['2.10','2.9'],true], [['1.4','1.4'],true], [['3.1','2.8'],true],
      [['4.9','4.12'],true], [['3.1','3.0'],false], [['2.0','1.7'],false],
    ],
    (a,b) => {
      const [x,y] = a.split('.').map(Number), [u,v] = b.split('.').map(Number);
      return x>u || (x===u && y>v);
    },
    (a,b) => a>b),
  fixture('basins',
    'f(bars) gives total water held between unit-width columns after rain. At each interior position, water reaches the lower of the tallest walls anywhere to its left and right. Count only water above the column.',
    [
      [[[3,1,3]],2], [[[4,1,2,4]],1], [[[3,0,0,3]],6],
      [[[1,2,3]],0], [[[4,2,0,1,3]],6], [[[2,1,2]],2],
    ],
    a => rain(a,side => Math.max(...side)), a => rain(a,side => side[0])),
  fixture('tags',
    'f(tags) counts distinct nonempty tag names after trimming surrounding spaces and converting ASCII letters to lowercase. Ignore names that become empty.',
    [
      [[['Red','red','BLUE']],3], [[[' a ','A','a']],1], [[['X','x','Y']],1],
      [[[' ','a','A']],0], [[[' cat','cat','DOG']],3], [[[]],0],
    ],
    a => new Set(a.map(x => x.trim().toLowerCase()).filter(Boolean)).size,
    a => new Set(a.map(x => x.toLowerCase()).filter(Boolean)).size),
  fixture('change',
    'f(amount) returns the fewest coins totaling a nonnegative integer amount. Coins worth 1, 3 and 4 are available in unlimited quantities.',
    [
      [[10],4], [[8],2], [[0],0], [[6],2], [[11],4], [[14],4],
    ],
    n => Math.min(...Array.from({length:Math.floor(n/4)+1},(_,k) =>
      k+Math.floor((n-4*k)/3)+(n-4*k)%3)),
    n => Math.floor(n/4)+Math.floor((n%4)/3)+(n%4)%3),
  fixture('sessions',
    'f(times, gap) counts sessions in a sorted list of event minutes. The first event starts a session. Each later event starts another only if more than gap minutes passed since the previous event.',
    [
      [[[1,5,9],4],3], [[[3,3,4],2],2], [[[0,5,12],4],3],
      [[[],6],1], [[[2,7,13,18],5],2], [[[2,3,9],3],1],
    ],
    (a,g) => sessions(a,g,(d,t) => d>t), (a,g) => sessions(a,g,(d,t) => d>=t)),
  fixture('checksum',
    'f(digits) multiplies each digit by alternating weights 3 and 1, starting with 3 on the rightmost digit and moving left. Return the last decimal digit of the sum.',
    [
      [[[1,2,3]],4], [[[1,2]],7], [[[2,1,4,3]],0],
      [[[5]],0], [[[0,2,6]],0], [[[4,7]],9],
    ],
    a => checksum([...a].reverse()), checksum),
  fixture('train',
    'f(changes) returns the peak passenger count on a train that starts empty. Each signed number is the net passenger change at one stop. Apply the changes in order.',
    [
      [[[6,-2,1]],5], [[[4,5,-3,2]],9], [[[3,2,-1,4]],8],
      [[[7,-6,9]],10], [[[2,1,3]],5], [[[5,-3,6,-2]],8],
    ],
    a => Math.max(0,...a.map((_,i) => a.slice(0,i+1).reduce((n,x) => n+x,0))),
    a => a.reduce((n,x) => n+x,0)),
  fixture('pixels',
    'f(front, back, percent) blends two grayscale values. Give the front pixel percent of the weight and the back pixel the remainder. Round the final value to the nearest integer, with halves rounded up.',
    [
      [[10,20,40],14], [[120,30,50],75], [[90,30,25],75],
      [[15,40,100],15], [[3,8,50],5], [[20,80,10],74],
    ],
    (a,b,p) => Math.round((a*p+b*(100-p))/100),
    (a,b,p) => Math.round((a*(100-p)+b*p)/100)),
  fixture('playlist',
    'f(tracks) returns the next track to play after the given history. Check A, B, C, D in order and play the first track that has been absent for the last two plays. A history may be empty.',
    [
      [['ABC'],'A'], [['AB'],'C'], [['ACD'],'B'],
      [['B'],'C'], [['DA'],'C'], [[''],'D'],
    ],
    s => [...'ABCD'].find(x => !s.slice(-2).includes(x)),
    s => [...'ABCD'].find(x => !s.includes(x))),
  fixture('repairs',
    'f(installed) returns the smallest positive patch number missing from an unordered list of installed patch numbers. Patch numbering starts at 1. Repeated entries are allowed.',
    [
      [[[2,3]],1], [[[1,2,4]],4], [[[1,1,2]],4],
      [[[]],1], [[[3,2,1]],3], [[[1,3,4]],2],
    ],
    a => Array.from({length:a.length+1},(_,i) => i+1).find(x => !a.includes(x)),
    a => a.length+1),
];
