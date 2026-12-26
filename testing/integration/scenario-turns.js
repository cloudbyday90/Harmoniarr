/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
const report = ({ name, running }) => console.warn(`[fixture-turn] ${name} is waiting for ${running}, which is still running`);

/**
 * A test that reaches its time limit fails at once, but its scenario keeps running. The next one waits for it here, so
 * the two never share one environment and database pool. After `waitMs` it fails naming the scenario in its way.
 */
export function createScenarioTurns({ waitMs = 45_000, onWait = report } = {}) {
  let current = null;

  async function waitForTurn(name) {
    onWait({ name, running: current.name });
    const deadline = Promise.withResolvers(); let expired = false;
    const timer = setTimeout(() => { expired = true; deadline.resolve(); }, waitMs);
    try {
      while (current) {
        await Promise.race([current.done, deadline.promise]);
        if (expired && current) {
          throw Object.assign(new Error(`${name} did not start: ${current.name} was still running after ${waitMs} ms`),
            { code: 'fixture_scenario_waited' });
        }
      }
    } finally { clearTimeout(timer); }
  }

  async function run(name, operation) {
    if (current) await waitForTurn(name);
    const turn = Promise.withResolvers(); current = { name, done: turn.promise };
    try { return await operation(); } finally { current = null; turn.resolve(); }
  }
  return Object.freeze({ run });
}
