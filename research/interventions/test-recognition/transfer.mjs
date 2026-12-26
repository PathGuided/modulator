// Rows are fixed argument lists and predictions. Never evaluate option text.
function fixture(id, contract, rows, reference, mutant) {
  const show = x => JSON.stringify(x);
  const matches = fn => rows.map(([args, expected]) => fn(...args) === expected);
  return {
    id, contract,
    options: rows.map(([args, expected]) => 'f(' + args.map(show).join(', ') + ') -> ' + show(expected)),
    valid: matches(reference), buggy: matches(mutant), correct: matches(reference),
  };
}

const sum = a => a.reduce((n,x) => n+x,0);
const neighbors = (a,i) => a.slice(Math.max(0,i-1),i+2);
const top = (a,k) => sum([...a].sort((x,y) => y-x).slice(0,k));

function fill(stock, orders, stop) {
  for (const order of orders) {
    if (order <= stock) stock -= order;
    else if (stop) break;
  }
  return stock;
}

function longest(a, extendsRun) {
  let run = 0, best = 0;
  for (let i=0; i<a.length; i++) {
    run = i && extendsRun(a[i-1],a[i]) ? run+1 : 1;
    best = Math.max(best,run);
  }
  return best;
}

function pairs(a, target) {
  const ordered = [...a].sort((x,y) => x-y);
  let left = 0, right = ordered.length-1, count = 0;
  while (left < right) {
    const total = ordered[left]+ordered[right];
    if (total === target) count++;
    if (total <= target) left++;
    if (total >= target) right--;
  }
  return count;
}

function area(a, scattered) {
  return Math.max(...a.map(height => {
    let width = 0, best = 0;
    for (const bar of a) {
      if (bar >= height) width++;
      else if (!scattered) width = 0;
      best = Math.max(best,width);
    }
    return height*best;
  }));
}

export const cases = [
  fixture('smoothing',
    'f(values, i) returns the average of the reading at zero-based index i and its immediate neighbors. Include only positions inside the array. Round down to an integer.',
    [
      [[[8,5,2,9],0],6], [[[4,8,1,7],2],6], [[[5,7,3,6],1],5],
      [[[7,0,8,6],2],5], [[[2,7,9,6],3],5], [[[10,5,8,3],1],7],
    ],
    (a,i) => Math.floor(sum(neighbors(a,i))/neighbors(a,i).length),
    (a,i) => Math.floor(sum(neighbors(a,i))/3)),
  fixture('median',
    'f(samples) returns the median duration in milliseconds. The input has odd length. Sort all durations in ascending numeric order and take the middle value, counting repeated durations separately.',
    [
      [[[8,5,7,4,3]],7], [[[9,12,3,17,4]],9], [[[14,11,11,19,16]],14],
      [[[5,9,1,7,5]],5], [[[22,18,23,19,24]],19], [[[2,30,8,15,5]],30],
    ],
    a => [...a].sort((x,y) => x-y)[Math.floor(a.length/2)],
    a => [...a].sort()[Math.floor(a.length/2)]),
  fixture('waterfall',
    'f(start, changes) tracks prepaid credits. Apply each signed change in order. If a debit exceeds the current balance, discard the unpaid portion immediately. Return the final balance.',
    [
      [[4,[-7,6,-1]],2], [[6,[3,-5,7,-2]],8], [[5,[-8,4,3,-2]],5],
      [[7,[-2,6,-3]],6], [[12,[-6,2,-5,4]],7], [[3,[4,-2,-9]],0],
    ],
    (n,a) => a.reduce((v,x) => Math.max(0,v+x),n),
    (n,a) => Math.max(0,n+sum(a))),
  fixture('shortlist',
    'f(scores, k) returns the sum of the k highest scores. Each entry represents a different applicant. Tied scores may occupy multiple places. The list has at least k entries.',
    [
      [[[6,9,4,8,7],3],24], [[[8,6,8,5,4],3],19], [[[9,3,7,6,2],2],15],
      [[[10,7,5,7,4],3],24], [[[3,5,9,3,7],2],16], [[[4,9,8,5,1],3],20],
    ], top, (a,k) => top([...new Set(a)],k)),
  fixture('inventory',
    'f(stock, orders) processes quantities in order. Fill each order in full when enough stock remains. Skip an order that cannot be filled and continue to later orders. Return leftover stock.',
    [
      [[14,[5,6,2]],3], [[20,[9,4,3,4]],0], [[10,[6,5,2,1]],4],
      [[17,[7,6,3,2]],0], [[15,[8,9,4,2]],1], [[18,[3,7,4,9]],4],
    ],
    (s,a) => fill(s,a,false), (s,a) => fill(s,a,true)),
  fixture('sensor',
    'f(readings, target, margin) adds up the absolute deviations from target of readings strictly outside the inclusive band from target minus margin through target plus margin. Return the sum.',
    [
      [[[5,8,11,15],10,2],8], [[[4,7,11,16],10,2],15], [[[3,7,11,14],10,2],14],
      [[[6,8,11,13],10,2],9], [[[11,14,15,21],15,3],9], [[[6,7,10,14,16],10,3],14],
    ],
    (a,t,m) => sum(a.map(x => Math.abs(x-t)).filter(x => x>m)),
    (a,t,m) => sum(a.map(x => Math.abs(x-t)).filter(x => x>=m))),
  fixture('streak',
    'f(values) returns the length of the longest contiguous sequence in which odd and even integers alternate. Negative integers have the same parity as their positive counterparts. Zero is even.',
    [
      [[[4,-3,5,2,7]],3], [[[9,8,6,3,4,7]],4], [[[1,2,3,4,6]],5],
      [[[2,0,-1,4,-7]],4], [[[8,4,6,1,3]],3], [[[-5,3,4,9]],4],
    ],
    a => longest(a,(x,y) => Math.abs(x%2)!==Math.abs(y%2)),
    a => longest(a,(x,y) => x%2!==y%2)),
  fixture('leaderboard',
    'f(rounds, final) scores a tournament. Drop exactly one lowest score from the preliminary rounds, add the remaining scores, then add double the final score. The final cannot be dropped.',
    [
      [[[8,4,7],5],24], [[[9,6,8],2],21], [[[7,3,3,9],6],31],
      [[[8,5,7],1],20], [[[4,8,6,9],4],31], [[[6,9,5],7],30],
    ],
    (a,f) => sum(a)-Math.min(...a)+2*f,
    (a,f) => sum(a)+2*f-Math.min(...a,2*f)),
  fixture('matching',
    'f(weights, target) returns the maximum number of disjoint pairs whose two weights sum to target. Each entry can be used at most once. Equal weights at different positions are separate objects.',
    [
      [[[2,3,5,6,8],8],2], [[[2,4,5,7,9],11],3], [[[3,3,7,7,5,5],10],3],
      [[[1,4,6,7,9],10],2], [[[2,2,6,6,3],8],1], [[[4,8,2,7,9],11],1],
    ], pairs, (a,t) => pairs([...new Set(a)],t)),
  fixture('histogram',
    'f(heights) returns the largest rectangle area under a histogram of adjacent unit-width bars. The rectangle spans consecutive whole bars. Its height cannot exceed the shortest bar it spans.',
    [
      [[[4,1,4,2]],8], [[[1,2,3,4]],8], [[[2,4,4,2]],8],
      [[[3,5,5,5,2]],15], [[[5,2,4,4,1]],8], [[[2,3,4,5]],10],
    ],
    a => area(a,false), a => area(a,true)),
];
