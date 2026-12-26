/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createScenarioTurns } from '../../testing/integration/scenario-turns.js';

function fixture(options = {}) {
  const waits = [];
  return { waits, turns: createScenarioTurns({ onWait: (wait) => waits.push(wait), ...options }) };
}

for (const failure of [undefined, new Error('first failed'), null]) {
  test(`a scenario waits until the one before it has ${failure === undefined ? 'finished' : `failed with ${failure}`}`, async () => {
    const { turns, waits } = fixture(); const held = Promise.withResolvers(); const events = [];
    const first = turns.run('first', async () => {
      events.push('first'); await held.promise; events.push('first done');
      if (failure !== undefined) throw failure;
      return 1;
    });
    const second = turns.run('second', async () => { events.push('second'); return 2; });
    const third = turns.run('third', async () => { events.push('third'); return 3; });
    assert.deepEqual(events, ['first']);
    held.resolve();
    if (failure === undefined) assert.equal(await first, 1); else await assert.rejects(first, (error) => error === failure);
    assert.deepEqual(await Promise.all([second, third]), [2, 3]);
    assert.deepEqual(events, ['first', 'first done', 'second', 'third']);
    assert.deepEqual(waits, [{ name: 'second', running: 'first' }, { name: 'third', running: 'first' }]);
  });
}

test('a scenario that waits too long fails naming the one in its way, never runs, and does not block the next', async () => {
  const { turns } = fixture({ waitMs: 20 }); const held = Promise.withResolvers();
  const first = turns.run('slow_scenario', () => held.promise);
  await assert.rejects(turns.run('second', () => assert.fail('must not run')),
    (error) => error.code === 'fixture_scenario_waited' && error.message.includes('slow_scenario') && error.message.includes('second'));
  held.resolve('late'); assert.equal(await first, 'late');
  assert.equal(await turns.run('third', () => 'ran'), 'ran');
});

test('scenarios that follow each other wait for nothing and say nothing', async () => {
  const { turns, waits } = fixture();
  assert.equal(await turns.run('first', () => 1), 1); assert.equal(await turns.run('second', () => 2), 2);
  assert.deepEqual(waits, []);
});
