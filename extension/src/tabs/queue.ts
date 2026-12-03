/** Why an operation whose caller has gone was not started. */
export const NOT_STARTED = 'not started: the caller stopped waiting';

export type Serial = <T>(fn: () => Promise<T>, signal?: AbortSignal) => Promise<T>;

/**
 * A queue that runs operations one at a time, in the order they were queued; a failure is passed to its own caller
 * and does not stop the queue. An operation whose `signal` has fired by the time its turn comes (its caller stopped
 * waiting, e.g. the bridge timed out) is not started and fails with NOT_STARTED. One that has started runs to its
 * end: stopping a layout change halfway would leave the layout in between.
 */
export function createSerial(): Serial {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
    const run = tail.then(() => (signal?.aborted === true ? Promise.reject(new Error(NOT_STARTED)) : fn()));
    tail = run.catch(() => undefined);
    return run;
  };
}
