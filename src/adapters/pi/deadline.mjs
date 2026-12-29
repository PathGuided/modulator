// Node converts larger delays to 1 ms. Recheck the monotonic deadline after
// each interval so a late callback does not extend the remaining budget.
const MAX_DELAY = 2 ** 31 - 1;

export function scheduleDeadline(ms, expire, { unref = false } = {}) {
  const deadline = performance.now() + ms;
  let timer;
  function arm(remaining) {
    timer = setTimeout(() => {
      const left = deadline - performance.now();
      if (left > 0) arm(left);
      else expire();
    }, Math.min(MAX_DELAY, Math.ceil(remaining)));
    if (unref) timer.unref();
  }
  arm(ms);
  return () => clearTimeout(timer);
}

// Keep the parent's cancellation reason separate from expiration of this budget.
export function limitTo(ms, signal) {
  const controller = new AbortController();
  const expire = () => controller.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
  let cancel = () => {};
  if (Number.isFinite(ms)) {
    if (ms <= 0) expire();
    else cancel = scheduleDeadline(ms, expire, { unref: true });
  }
  const limit = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const timedOut = () => controller.signal.aborted && Object.is(limit.reason, controller.signal.reason);
  const why = (expired = 'the time limit was reached') => timedOut() ? expired : 'it was cancelled';
  return { limit, cancel, timedOut, why };
}
