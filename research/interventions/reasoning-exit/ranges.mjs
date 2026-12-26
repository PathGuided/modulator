import {fixture} from './fixture.mjs';

export const cases = [
  fixture('range-window',
    'f(values, lo, hi) counts entries at least lo and strictly below hi. Count repeated values separately.',
    [
      [[[1,2,3],1,3],3], [[[-1,0,0,3],-1,0],1], [[[5,6,6],5,9],2],
      [[[4,5],2,3],0], [[[2,2,1],2,5],2], [[[-2,0],-2,1],1],
    ],
    (values,lo,hi) => values.filter(x => lo<=x && x<hi).length,
    (values,lo,hi) => values.filter(x => lo<=x && x<=hi).length),
  fixture('range-bin',
    'f(time, origin, width) returns the integer bin containing time. Bin k starts at origin + k times width and ends just before bin k+1 starts. Width is positive and bins before bin zero have negative indices.',
    [
      [[12,5,4],2], [[3,7,2],-2], [[0,1,4],0],
      [[-4,2,4],-2], [[7,7,5],0], [[15,3,4],2],
    ],
    (time,origin,width) => Math.floor((time-origin)/width),
    (time,origin,width) => Math.trunc((time-origin)/width)),
  fixture('range-blocks',
    'f(start, end, size) counts distinct storage blocks touched by byte offsets from start inclusive to end exclusive. Blocks have size bytes and start at multiples of size. An empty range touches no blocks.',
    [
      [[3,7,4],2], [[4,4,5],1], [[2,8,4],3],
      [[6,14,8],1], [[10,20,5],2], [[3,9,4],3],
    ],
    (start,end,size) => start===end ? 0 : Math.ceil(end/size)-Math.floor(start/size),
    (start,end,size) => start===end ? 0 : Math.floor(end/size)-Math.floor(start/size)+1),
];
