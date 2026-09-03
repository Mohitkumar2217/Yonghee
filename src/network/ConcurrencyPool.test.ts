import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ConcurrencyPool } from './ConcurrencyPool.js';

/** Lets the microtask queue (and any already-scheduled Promise continuations) fully drain. */
function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

test('constructor rejects a non-positive or non-integer maxConcurrent', () => {
  assert.throws(() => new ConcurrencyPool(0));
  assert.throws(() => new ConcurrencyPool(-1));
  assert.throws(() => new ConcurrencyPool(2.5));
});

test('a single task runs and resolves normally', async () => {
  const pool = new ConcurrencyPool(3);
  const result = await pool.run(() => Promise.resolve(42));
  assert.equal(result, 42);
  assert.equal(pool.activeCount, 0);
});

test('never exceeds maxConcurrent active tasks, verified with 30 tasks and a pool size of 5', async () => {
  const pool = new ConcurrencyPool(5);
  let peakActive = 0;
  const releasers: Array<() => void> = [];

  const results = Array.from({ length: 30 }, (_, i) =>
    pool.run(
      () =>
        new Promise<number>((resolve) => {
          peakActive = Math.max(peakActive, pool.activeCount);
          releasers.push(() => resolve(i));
        }),
    ),
  );

  await flushMicrotasks();

  // Exactly 5 should have started (the pool's capacity); the other 25 are queued.
  assert.equal(pool.activeCount, 5);
  assert.equal(pool.queuedCount, 25);
  assert.equal(peakActive, 5);
  assert.equal(releasers.length, 5);

  // Release all 30 in batches, verifying active count never exceeds 5 at any point.
  while (releasers.length > 0) {
    const batch = releasers.splice(0, releasers.length);
    for (const release of batch) release();
    await flushMicrotasks();
    assert.ok(pool.activeCount <= 5, `active count ${pool.activeCount} exceeded pool size 5`);
  }

  const values = await Promise.all(results);
  assert.deepEqual(
    [...values].sort((a, b) => a - b),
    Array.from({ length: 30 }, (_, i) => i),
  );
  assert.equal(pool.activeCount, 0);
  assert.equal(pool.queuedCount, 0);
});

test('a rejected task releases its slot for the next queued task (failure does not leak capacity)', async () => {
  const pool = new ConcurrencyPool(1);

  const firstFailure = pool.run(() => Promise.reject(new Error('boom')));
  await assert.rejects(() => firstFailure);

  // If the failed task's slot wasn't released, this would hang forever.
  const second = await pool.run(() => Promise.resolve('ran after failure'));
  assert.equal(second, 'ran after failure');
});

test('queued tasks start in FIFO order as slots free up', async () => {
  const pool = new ConcurrencyPool(1);
  const startOrder: number[] = [];
  const releasers: Array<() => void> = [];

  const tasks = [0, 1, 2].map((i) =>
    pool.run(
      () =>
        new Promise<void>((resolve) => {
          startOrder.push(i);
          releasers.push(resolve);
        }),
    ),
  );

  await flushMicrotasks();
  assert.deepEqual(startOrder, [0]); // only the first has started, pool size is 1

  releasers[0]?.();
  await flushMicrotasks();
  assert.deepEqual(startOrder, [0, 1]);

  releasers[1]?.();
  await flushMicrotasks();
  assert.deepEqual(startOrder, [0, 1, 2]);

  releasers[2]?.();
  await Promise.all(tasks);
});

test('activeCount and queuedCount accurately reflect pool state throughout', async () => {
  const pool = new ConcurrencyPool(2);
  const releasers: Array<() => void> = [];

  const tasks = [0, 1, 2, 3].map(() =>
    pool.run(() => new Promise<void>((resolve) => releasers.push(resolve))),
  );

  await flushMicrotasks();
  assert.equal(pool.activeCount, 2);
  assert.equal(pool.queuedCount, 2);

  releasers[0]?.();
  await flushMicrotasks();
  assert.equal(pool.activeCount, 2);
  assert.equal(pool.queuedCount, 1);

  releasers[1]?.();
  await flushMicrotasks();
  assert.equal(pool.activeCount, 2);
  assert.equal(pool.queuedCount, 0);

  releasers[2]?.();
  releasers[3]?.();
  await Promise.all(tasks);
  assert.equal(pool.activeCount, 0);
  assert.equal(pool.queuedCount, 0);
});
