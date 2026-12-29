// One speculative job per worker. Finish joins matching work, including during
// debounce. A timeout cancels that job instead of starting another execution.
export function createBackgroundJob(stats) {
  let current = null;

  function cancel() {
    if (!current) return;
    const job = current;
    current = null;
    stats.aborted += 1;
    job.controller.abort();
    job.wake();
  }

  function start(key, delay, compute) {
    if (current?.key === key) return current.promise;
    cancel();
    const controller = new AbortController();
    const job = { key, controller, wake() {} };
    current = job;
    job.promise = (async () => {
      try {
        if (delay > 0) {
          await new Promise(resolve => {
            const timer = setTimeout(resolve, delay);
            job.wake = () => { clearTimeout(timer); resolve(); };
          });
        } else {
          await Promise.resolve();
        }
        if (controller.signal.aborted) return null;
        const result = await compute(controller.signal);
        return controller.signal.aborted ? null : result;
      } catch {
        // Speculative checks must never reject an unobserved tool-result promise.
        if (!controller.signal.aborted) stats.errors += 1;
        return null;
      } finally {
        if (current === job) current = null;
      }
    })();
    return job.promise;
  }

  async function finish(key, waitMs, compute) {
    const pending = start(key, 0, compute);
    const job = current;
    job.wake();
    let timer;
    try {
      return await Promise.race([pending, new Promise(resolve => {
        timer = setTimeout(() => {
          if (current === job) cancel();
          resolve(null);
        }, waitMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  return { start, finish, cancel, matches: key => current?.key === key };
}
