import { describe, expect, it } from 'vitest';
import { createSerial, NOT_STARTED } from '../../../extension/src/tabs/queue';

/** A promise with its resolve function, to hold an operation open. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('createSerial', () => {
  it('runs the operations one at a time, in the order they were queued', async () => {
    const serial = createSerial();
    const log: string[] = [];
    const first = gate();
    const a = serial(async () => {
      log.push('a start');
      await first.promise;
      log.push('a end');
      return 'a';
    });
    const b = serial(async () => {
      log.push('b');
      return 'b';
    });
    await Promise.resolve();
    expect(log).toEqual(['a start']);
    first.open();
    expect(await Promise.all([a, b])).toEqual(['a', 'b']);
    expect(log).toEqual(['a start', 'a end', 'b']);
  });

  it('runs the next operation after one that failed, and passes each failure to its own caller', async () => {
    const serial = createSerial();
    const failing = serial(async () => {
      throw new Error('boom');
    });
    const syncThrow = serial((): Promise<string> => {
      throw new Error('sync boom');
    });
    const next = serial(async () => 'next');
    await expect(failing).rejects.toThrow('boom');
    await expect(syncThrow).rejects.toThrow('sync boom');
    await expect(next).resolves.toBe('next');
  });

  it('does not start an operation whose caller stopped waiting before its turn', async () => {
    const serial = createSerial();
    const first = gate();
    const a = serial(() => first.promise.then(() => 'a'));
    const controller = new AbortController();
    let started = false;
    const b = serial(async () => {
      started = true;
      return 'b';
    }, controller.signal);
    const c = serial(async () => 'c');
    controller.abort();
    first.open();
    await expect(a).resolves.toBe('a');
    await expect(b).rejects.toThrow(NOT_STARTED);
    expect(started).toBe(false);
    await expect(c).resolves.toBe('c'); // the queue goes on
  });

  it('does not start an operation whose signal was aborted before it was queued', async () => {
    const serial = createSerial();
    let started = false;
    const controller = new AbortController();
    controller.abort();
    await expect(
      serial(async () => {
        started = true;
      }, controller.signal),
    ).rejects.toThrow(NOT_STARTED);
    expect(started).toBe(false);
  });

  it('lets an operation that has started run to its end when its signal fires', async () => {
    const serial = createSerial();
    const controller = new AbortController();
    const inside = gate();
    const release = gate();
    const a = serial(async () => {
      inside.open();
      await release.promise;
      return 'finished';
    }, controller.signal);
    await inside.promise;
    controller.abort();
    release.open();
    await expect(a).resolves.toBe('finished');
  });

  it('keeps separate queues apart', async () => {
    const one = createSerial();
    const two = createSerial();
    const held = gate();
    const blocked = one(() => held.promise.then(() => 'one'));
    await expect(two(async () => 'two')).resolves.toBe('two');
    held.open();
    await expect(blocked).resolves.toBe('one');
  });

  it('says why the operation was not started', () => {
    expect(NOT_STARTED).toBe('not started: the caller stopped waiting');
  });
});
