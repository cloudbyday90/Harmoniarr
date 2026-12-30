/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { discoverDatabaseTestFiles, parseDatabaseTestArguments, readTestCounts,
  runDatabaseTests } from '../../testing/database-test-run.js';
import { readSharedTestDatabase } from '../../testing/integration/shared-test-database.js';

const spec = ({ pass = 1, fail = 0, cancelled = 0, skipped = 0 } = {}) => ['✔ a test', `ℹ tests ${pass + fail + cancelled + skipped}`,
  'ℹ suites 0', `ℹ pass ${pass}`, `ℹ fail ${fail}`, `ℹ cancelled ${cancelled}`, `ℹ skipped ${skipped}`, 'ℹ todo 0', ''].join('\n');
const passed = (counts) => ({ exitCode: 0, output: spec(counts) });
const failed = (counts = { pass: 0, fail: 1 }) => ({ exitCode: 1, output: spec(counts) });

async function fixture(t, results, { connections = { opened: 9, unanswered: 0, failed: 0 }, onFile = () => {}, closeError, ...options } = {}) {
  const outputDir = await mkdtemp(join(tmpdir(), 'harmoniarr-database-run-'));
  t.after(() => rm(outputDir, { recursive: true, force: true }));
  const calls = []; const lines = []; let active = 0; let highest = 0;
  const run = () => runDatabaseTests({ outputDir, env: { PGPASSWORD: 'private', KEEP: 'yes' }, log: (line) => lines.push(line),
    discoverFiles: async () => Object.keys(results),
    startSharedDatabase: async () => ({ close: async () => { calls.push('close'); if (closeError) throw closeError; },
      connections: () => { assert.equal(calls.includes('close'), false); return connections; },
      shared: { server: { PGHOST: 'h', PGPORT: '1', PGUSER: 'u', PGPASSWORD: 'p', PGDATABASE: 'd', PGMAINTENANCE_DB: 'postgres' },
        template: { databaseName: 'source', oid: '7', fingerprint: 'b'.repeat(64) } } }),
    runFile: async ({ file, env }) => {
      calls.push(file); onFile(file); active += 1; highest = Math.max(highest, active);
      assert.equal(env.PGPASSWORD, undefined); assert.equal(env.KEEP, 'yes');
      assert.equal(readSharedTestDatabase(env).template.databaseName, 'source');
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      active -= 1;
      const next = results[file].shift();
      if (next instanceof Error) throw next;
      return next;
    }, ...options });
  return { run, calls, lines, outputDir, highest: () => highest };
}

test('a clean run counts every test and closes its server last', async (t) => {
  const f = await fixture(t, { 'a.test.js': [passed({ pass: 3 })], 'b.test.js': [passed({ pass: 2 })] });
  const report = await f.run();
  assert.equal(report.clean, true);
  assert.deepEqual(report.counts, { tests: 5, pass: 5, fail: 0, cancelled: 0, skipped: 0, todo: 0 });
  assert.equal(f.calls.at(-1), 'close');
  assert.equal(JSON.parse(await readFile(join(f.outputDir, 'summary.json'), 'utf8')).clean, true);
});

test('no more files run together than asked, and a failed file runs again alone', async (t) => {
  const results = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((name) => [`${name}.test.js`, [passed()]]));
  results['b.test.js'] = [failed(), failed()];
  const f = await fixture(t, results, { concurrency: 2 }); const report = await f.run();
  assert.equal(f.highest(), 2);
  assert.deepEqual(f.calls.slice(-2), ['b.test.js', 'close']);
  assert.equal(report.clean, false); assert.deepEqual(report.failed, ['b.test.js']); assert.deepEqual(report.unstable, []);
});

test('a file that only passes on its second try is unstable, never clean, and both logs are kept', async (t) => {
  const f = await fixture(t, { 'folder/a.test.js': [{ exitCode: 1, output: `first try\n${spec({ pass: 0, fail: 1 })}` }, passed()] });
  const report = await f.run();
  assert.equal(report.clean, false); assert.deepEqual(report.failed, []); assert.deepEqual(report.unstable, ['folder/a.test.js']);
  assert.match(await readFile(join(f.outputDir, 'folder_a.test.js.log'), 'utf8'), /first try/u);
  assert.match(await readFile(join(f.outputDir, 'folder_a.test.js.again.log'), 'utf8'), /pass 1/u);
  assert.ok(f.lines.some((line) => /unstable/iu.test(line) && line.includes('folder/a.test.js')));
});

test('a run can print everything a failed or unstable file wrote, where its log files are not kept', async (t) => {
  const results = () => ({ 'a.test.js': [passed()], 'b.test.js': [{ exitCode: 1, output: `why b failed\n${spec({ pass: 0, fail: 1 })}` }, passed()],
    'c.test.js': [failed(), { exitCode: 1, output: `why c failed again\n${spec({ pass: 0, fail: 1 })}` }] });
  const quiet = await fixture(t, results()); await quiet.run();
  assert.doesNotMatch(quiet.lines.join('\n'), /why [bc] failed/u);
  const f = await fixture(t, results(), { showFailures: true }); await f.run();
  const text = f.lines.join('\n');
  assert.match(text, /Output of b\.test\.js, first try:\n[^]*why b failed\n/u); assert.match(text, /Output of c\.test\.js, second try:\n[^]*why c failed again\n/u);
  assert.doesNotMatch(text, /Output of a\.test\.js|Output of b\.test\.js, second try/u);
});

test('the reason for a failure is printed at once, so a run that is cut off later still shows it', async (t) => {
  const why = { exitCode: 1, output: `why a failed\n${spec({ pass: 0, fail: 1 })}` };
  const controller = new AbortController();
  const stopped = await fixture(t, { 'a.test.js': [why], 'b.test.js': [passed()] }, { concurrency: 1, showFailures: true,
    signal: controller.signal, onFile: (file) => { if (file === 'b.test.js') controller.abort(new Error('stopped')); } });
  await assert.rejects(stopped.run(), /stopped/u);
  assert.match(stopped.lines.join('\n'), /Output of a\.test\.js, first try:\nwhy a failed\n/u);

  const unclosed = await fixture(t, { 'a.test.js': [why, passed()] }, { showFailures: true, closeError: new Error('server did not close') });
  await assert.rejects(unclosed.run(), /server did not close/u);
  assert.match(unclosed.lines.join('\n'), /Output of a\.test\.js, first try:\nwhy a failed\n/u);
});

test('a file that ran no tests, or gave no summary, is a failure even when it exits cleanly', async (t) => {
  const f = await fixture(t, { 'none.test.js': [passed({ pass: 0 }), passed({ pass: 0 })],
    'silent.test.js': [{ exitCode: 0, output: '' }, { exitCode: 0, output: '' }], 'crash.test.js': [new Error('no process'), new Error('no process')] });
  assert.deepEqual((await f.run()).failed, ['crash.test.js', 'none.test.js', 'silent.test.js']);
  assert.match(await readFile(join(f.outputDir, 'crash.test.js.log'), 'utf8'), /no process/u);
});

test('connections that got no answer are reported without failing a run that passed', async (t) => {
  const quiet = await fixture(t, { 'a.test.js': [passed()] }); const connections = { opened: 9, unanswered: 2, failed: 1 };
  assert.deepEqual((await quiet.run()).connections, { opened: 9, unanswered: 0, failed: 0 });
  assert.equal(quiet.lines.some((line) => /connections/iu.test(line)), false);
  const f = await fixture(t, { 'a.test.js': [passed()] }, { connections }); const report = await f.run();
  assert.equal(report.clean, true); assert.deepEqual(report.connections, connections);
  assert.ok(f.lines.includes('2 new database connections got no answer within half a second, so another was opened (9 clients connected, 1 could not)'));
});

test('each test gets longer than usual in a shared run, unless the user has set a limit', async (t) => {
  for (const [own, expected] of [[undefined, '180000'], ['60000', '60000']]) {
    let limit; const name = 'HARMONIARR_INTEGRATION_SCENARIO_TIMEOUT_MS';
    const f = await fixture(t, {}, { discoverFiles: async () => ['a.test.js'], env: own ? { [name]: own } : {},
      runFile: async ({ env }) => { limit = env[name]; return passed(); } });
    assert.equal((await f.run()).clean, true); assert.equal(limit, expected);
  }
});

test('skipped tests are listed by file', async (t) => {
  const f = await fixture(t, { 'a.test.js': [passed({ pass: 1, skipped: 2 })] }); const report = await f.run();
  assert.deepEqual(report.skipped, [{ file: 'a.test.js', skipped: 2 }]);
  assert.ok(f.lines.some((line) => /skipped/iu.test(line) && line.includes('a.test.js')));
});

test('stopping the run starts no further file and still closes the server', async (t) => {
  const controller = new AbortController(); const reason = new Error('stopped');
  const f = await fixture(t, { 'a.test.js': [passed()], 'b.test.js': [passed()] }, { concurrency: 1, signal: controller.signal, onFile: () => controller.abort(reason) });
  await assert.rejects(f.run(), (error) => error === reason);
  assert.deepEqual(f.calls, ['a.test.js', 'close']);
});

test('a server that cannot be prepared is replaced once, visibly, before any test has run', async (t) => {
  const f = await fixture(t, { 'a.test.js': [passed()] }); let starts = 0;
  const lost = (failures, options = {}) => ({ outputDir: f.outputDir, env: {}, discoverFiles: async () => ['a.test.js'], log: (line) => f.lines.push(line),
    runFile: async () => passed(), startSharedDatabase: async () => {
      starts += 1; if (starts <= failures) throw new Error('Connection terminated unexpectedly');
      return { close: async () => {}, connections: () => ({ opened: 1, unanswered: 0, failed: 0 }), shared: { server: { PGHOST: 'h', PGPORT: '1', PGUSER: 'u',
        PGPASSWORD: 'p', PGDATABASE: 'd', PGMAINTENANCE_DB: 'postgres' }, template: { databaseName: 'source', oid: '7', fingerprint: 'b'.repeat(64) } } };
    }, ...options });
  assert.equal((await runDatabaseTests(lost(1))).clean, true); assert.equal(starts, 2);
  assert.equal(f.lines.filter((line) => /server could not be prepared.*Connection terminated unexpectedly.*another/iu.test(line)).length, 1);
  starts = 0; await assert.rejects(runDatabaseTests(lost(9)), /Connection terminated unexpectedly/u); assert.equal(starts, 2);
  const controller = new AbortController(); starts = 0;
  await assert.rejects(runDatabaseTests(lost(9, { signal: controller.signal, startSharedDatabase: async () => { starts += 1; controller.abort(new Error('stopped')); throw new Error('lost'); } })));
  assert.equal(starts, 1);
});

test('arguments choose the files and how many run together', () => {
  assert.deepEqual(parseDatabaseTestArguments([]), { concurrency: 3, match: null, showFailures: false });
  assert.deepEqual(parseDatabaseTestArguments(['--concurrency=5', '--match=wanted', '--show-failures']), { concurrency: 5, match: 'wanted', showFailures: true });
  for (const args of [['--show-failures=no'], ['--concurrency=0'], ['--concurrency=x'], ['--match='], ['--other'], ['wanted']]) {
    assert.throws(() => parseDatabaseTestArguments(args), /Use --concurrency/u);
  }
});

test('counts come from the final summary, not from text a test printed earlier', () => {
  assert.equal(readTestCounts('no summary'), null);
  assert.equal(readTestCounts(`ℹ tests 99\nℹ pass 99\n${spec({ pass: 4 })}`).pass, 4);
});

test('every database and browser test file is found, and a search that finds none is refused', async () => {
  const files = await discoverDatabaseTestFiles();
  assert.ok(files.some((file) => file.startsWith('test/integration/')) && files.some((file) => file.startsWith('test/browser/')));
  assert.deepEqual(files.filter((file) => !/^test\/(integration|browser)\/.+\.test\.js$/u.test(file)), []);
  assert.deepEqual(await discoverDatabaseTestFiles({ match: 'shared-song-requests' }), ['test/integration/shared-song-requests.test.js']);
  await assert.rejects(discoverDatabaseTestFiles({ match: 'no-such-test-file' }), /No test file matches/u);
});