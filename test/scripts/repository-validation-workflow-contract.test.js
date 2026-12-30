/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const workflowPath = new URL('../../.github/workflows/copyright-compliance.yml', import.meta.url);
const packagePath = new URL('../../package.json', import.meta.url);
const integrationRun = 'run: node scripts/run-database-tests.js --match=test/integration/ --concurrency=1 --show-failures\n';

/** The single commands a package script comes down to, following every script it starts. */
function commandsOf(scripts, name) {
  return scripts[name].split(' && ').flatMap((command) => {
    const started = command === 'npm test' ? 'test' : /^npm run (\S+)$/u.exec(command)?.[1];
    return started ? commandsOf(scripts, started) : [command];
  });
}

test('repository validation has the media tools and the time its complete test run needs', async () => {
  const source = (await readFile(workflowPath, 'utf8')).replaceAll('\r\n', '\n');
  const jobs = Object.fromEntries(source.split('\njobs:\n')[1].split(/^(?= {2}\S)/mu).map((job) => [/^ {2}(\S+):/u.exec(job)[1], job]));
  assert.deepEqual(Object.values(jobs).map((job) => /^ {4}name: (.+)$/mu.exec(job)[1]), [
    'Validate Schema Snapshot', 'Validate Repository', 'Verify PostgreSQL Recovery Continuity', 'Validate Database Migrations',
  ]);

  const { validate } = jobs;
  const install = validate.indexOf('sudo apt-get install --yes --no-install-recommends ffmpeg');
  const run = validate.indexOf(integrationRun);
  assert.ok(install > 0 && run > install, 'The integration tests refuse to run without ffmpeg and ffprobe, which hosted runners do not include');
  assert.match(validate, /^ {10}ffmpeg -version\n {10}ffprobe -version\n/mu, 'A missing tool must fail its own step');
  assert.ok(Number(/^ {4}timeout-minutes: (\d+)$/mu.exec(validate)[1]) >= 45, 'The job once ended at its limit before its tests did');
  assert.doesNotMatch(source, /continue-on-error|--test-skip|--test-name-pattern/u);
});

test('the two validation steps together run everything the complete local gate runs', async () => {
  const source = (await readFile(workflowPath, 'utf8')).replaceAll('\r\n', '\n');
  const { scripts } = JSON.parse(await readFile(packagePath, 'utf8'));
  const integration = commandsOf(scripts, 'test:integration');
  assert.equal(integration.length, 1);
  assert.match(integration[0], / "test\/integration\/\*\*\/\*\.test\.js"$/u);
  assert.deepEqual([...commandsOf(scripts, 'validate:fast'), ...integration].sort(), commandsOf(scripts, 'validate').sort());

  const fast = source.indexOf('run: npm run validate:fast\n');
  assert.ok(fast > 0 && source.indexOf(integrationRun) > fast);
  // The same limit for one scenario as in the local gate; the runner alone would allow twice as long.
  assert.match(source, /--show-failures\n {8}env:\n {10}HARMONIARR_INTEGRATION_SCENARIO_TIMEOUT_MS: 90000\n/u);
});
