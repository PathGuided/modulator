import {fixture} from './fixture.mjs';

function completion(work,index) {
  const queue = work.map((left,i) => ({left,i}));
  for (let tick=1; queue.length; tick++) {
    const job = queue.shift();
    if (--job.left) queue.push(job);
    else if (job.i===index) return tick;
  }
}

export const cases = [
  fixture('queue-expiry',
    'f(windows, t) counts active reservations at time t. Each [start, end] is active from start inclusive to end exclusive. Count overlapping reservations separately.',
    [
      [[[[1,4],[2,6],[4,9]],4],2],
      [[[[0,3],[5,8]],2],2],
      [[[[2,4],[2,7]],2],2],
      [[[[0,5],[3,5]],5],2],
      [[[],3],0],
      [[[[1,6],[2,7],[4,9]],5],1],
    ],
    (windows,t) => windows.filter(([start,end]) => start<=t && t<end).length,
    (windows,t) => windows.filter(([start,end]) => start<=t && t<=end).length),
  fixture('queue-rounds',
    'f(work, index) returns the number of ticks until the job at the given original zero-based index finishes. Each tick serves the front job for one unit, then moves it to the back if unfinished. All job sizes are positive integers.',
    [
      [[[1,2,3],2],5],
      [[[1],0],1],
      [[[3,2,4],1],5],
      [[[1,1,1],0],3],
      [[[1,3,2],1],6],
      [[[2,2,2],1],4],
    ],
    completion,
    (work,index) => work.reduce((ticks,n) => ticks+Math.min(n,work[index]),0)),
  fixture('queue-dispatch',
    'f(jobs) returns the final completion time of one worker available from time zero. Process each [arrival, duration] in list order. Start each job as soon as it has arrived and the previous job has finished.',
    [
      [[[[0,3],[1,2]]],5],
      [[[[0,1],[3,2]]],4],
      [[[[0,3],[7,2]]],5],
      [[[[0,2],[0,4]]],7],
      [[[[0,5],[5,1]]],6],
      [[[[0,2],[4,3],[4,2]]],9],
    ],
    jobs => jobs.reduce((time,[arrival,duration]) => Math.max(time,arrival)+duration,0),
    jobs => jobs.reduce((time,[,duration]) => time+duration,0)),
];
