/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { createLibraryRequestSearchStarter } from '../../src/server/library/library-request-search-starter.js';

function createFixture(results = []) {
  const timers = [];
  const cleared = [];
  let ticks = 0;
  const starter = createLibraryRequestSearchStarter({
    clearTimeoutFn: (timer) => { cleared.push(timer); },
    setTimeoutFn: (run, delayMs) => { const timer = { delayMs, run, unrefCalled: false, unref() { timer.unrefCalled = true; } }; timers.push(timer); return timer; },
  });
  const tick = async () => {
    ticks += 1;
    const taken = starter.takeRequest();
    const next = results.length > 0 ? results.shift() : { skipped: false };
    if (next instanceof Error) { starter.returnRequest(); throw next; }
    const result = typeof next === 'function' ? next(starter) : next;
    if (taken && result.skipped) starter.returnRequest();
    return result;
  };
  const settle = () => new Promise((resolve) => { setImmediate(resolve); });
  function begin() { starter.connect(tick); starter.start(); }
  return { begin, cleared, settle, starter, tick, ticks: () => ticks, timers };
}

test('a new request starts one search straight away', async () => {
  const fixture = createFixture();
  fixture.begin();
  fixture.starter.requestSearch();
  await fixture.settle();
  assert.equal(fixture.ticks(), 1);
  assert.equal(fixture.starter.takeRequest(), false);
  assert.equal(fixture.timers.length, 0);
});

test('requests saved together share a start, and one saved while starting is not lost', async () => {
  const fixture = createFixture([(starter) => { starter.requestSearch(); return { skipped: false }; }]);
  fixture.starter.requestSearch();
  fixture.starter.requestSearch();
  fixture.begin();
  await fixture.settle();
  assert.equal(fixture.ticks(), 2);
  assert.equal(fixture.starter.takeRequest(), false);
});

test('a running search is followed by another attempt after a short wait', async () => {
  for (const reason of ['run_in_progress', 'tick_in_progress']) {
    const fixture = createFixture([{ reason, skipped: true }]);
    fixture.begin();
    fixture.starter.requestSearch();
    await fixture.settle();
    fixture.starter.requestSearch();
    await fixture.settle();
    assert.equal(fixture.ticks(), 1);
    assert.deepEqual(fixture.timers.map(({ delayMs, unrefCalled }) => [delayMs, unrefCalled]), [[30_000, true]]);
    fixture.timers[0].run();
    await fixture.settle();
    assert.equal(fixture.ticks(), 2);
    assert.equal(fixture.starter.takeRequest(), false);
  }
});

test('a pause, missing setup or error waits for the ordinary heartbeat', async () => {
  for (const result of [{ reason: 'paused', skipped: true }, { reason: 'setup_required', skipped: true }, { reason: 'error', skipped: true }, new Error('tick failed')]) {
    const fixture = createFixture([result]);
    fixture.begin();
    fixture.starter.requestSearch();
    await fixture.settle();
    assert.equal(fixture.ticks(), 1);
    assert.equal(fixture.timers.length, 0);
    assert.equal(fixture.starter.takeRequest(), true);
  }
});

test('requests before startup wait, and stopping cancels a planned attempt', async () => {
  const early = createFixture();
  early.starter.connect(early.tick);
  early.starter.requestSearch();
  await early.settle();
  assert.equal(early.ticks(), 0);
  early.starter.start();
  await early.settle();
  assert.equal(early.ticks(), 1);

  const stopped = createFixture([{ reason: 'run_in_progress', skipped: true }]);
  stopped.begin();
  stopped.starter.requestSearch();
  await stopped.settle();
  stopped.starter.stop();
  assert.deepEqual(stopped.cleared, [stopped.timers[0]]);
  stopped.starter.requestSearch();
  await stopped.settle();
  assert.equal(stopped.ticks(), 1);
});
