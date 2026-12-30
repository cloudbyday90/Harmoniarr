/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { access, glob, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { openDatabaseConnectionRelay } from './database-connection-relay.js';
import { createIntegrationTestEnvironment } from './integration/integration-test-environment.js';
import { createOwnedPostgresServer } from './integration/owned-postgres-server.js';
import { createPreparedPostgresTemplate } from './integration/postgres-migration-template.js';
import { runPostgresTestFile } from './integration/postgres-file-process.js';
import { buildSharedTestDatabaseEnvironment } from './integration/shared-test-database.js';

export const defaultDatabaseTestConcurrency = 3;
const countNames = ['tests', 'pass', 'fail', 'cancelled', 'skipped', 'todo'];
const scenarioLimit = 'HARMONIARR_INTEGRATION_SCENARIO_TIMEOUT_MS';
const usage = 'Use --concurrency=<number>, --match=<part of a file name> and --show-failures';

// The databases last only as long as the run, so nothing is lost by not waiting for the disk.
const serverCommand = ['postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off',
  '-c', 'max_connections=300'];

export function parseDatabaseTestArguments(args = []) {
  const options = { concurrency: defaultDatabaseTestConcurrency, match: null, showFailures: false };
  for (const argument of args) {
    if (argument === '--show-failures') { options.showFailures = true; continue; }
    const [, name, value] = /^--(concurrency|match)=(.+)$/u.exec(argument) ?? [];
    if (!name || (name === 'concurrency' && !/^[1-9]\d?$/u.test(value))) throw new Error(usage);
    options[name] = name === 'concurrency' ? Number(value) : value;
  }
  return options;
}

export async function discoverDatabaseTestFiles({ cwd = process.cwd(), match = null } = {}) {
  const files = [];
  for (const folder of ['integration', 'browser']) {
    const found = [];
    for await (const entry of glob(`test/${folder}/**/*.test.js`, { cwd })) found.push(entry.replaceAll('\\', '/'));
    files.push(...found.sort());
  }
  const selected = match === null ? files : files.filter((file) => file.includes(match));
  if (!selected.length) throw new Error(`No test file matches ${match}`);
  return selected;
}

/** The last value wins: a test may print a summary of its own before the real one. */
export function readTestCounts(output) {
  const counts = {};
  for (const [, name, value] of output.matchAll(/^ℹ (tests|pass|fail|cancelled|skipped|todo) (\d+)\r?$/gmu)) counts[name] = Number(value);
  return countNames.every((name) => Number.isSafeInteger(counts[name])) ? counts : null;
}

async function startOwnedSharedDatabase({ env, signal }) {
  const server = await createOwnedPostgresServer({ env, signal,
    containerFactory: (image) => new PostgreSqlContainer(image).withCommand([...serverCommand]) });
  let relay;
  try {
    relay = await openDatabaseConnectionRelay({ host: server.env.PGHOST, port: Number(server.env.PGPORT) });
    const relayed = { ...server.env, PGHOST: relay.host, PGPORT: String(relay.port) };
    const template = await createPreparedPostgresTemplate({ env: relayed, signal });
    return { shared: { server: relayed, template: template.identity }, connections: relay.counts,
      async close() { try { await template.cleanup(); } finally { await relay.close(); await server.close(); } } };
  } catch (error) { await relay?.close(); await server.close().catch(() => {}); throw error; }
}

async function runCapturedFile({ file, cwd, env, signal }) {
  const chunks = [];
  const capture = () => new Writable({ write(chunk, _encoding, done) { chunks.push(chunk); done(); } });
  const { exitCode } = await runPostgresTestFile({ file, cwd, env, signal, stdout: capture(), stderr: capture() });
  return { exitCode, output: Buffer.concat(chunks).toString('utf8') };
}

async function assertBuiltClient(cwd) {
  try { await access(resolve(cwd, 'dist/client/index.html')); }
  catch { throw new Error('The browser tests need a built client. Run npm run build:client first.'); }
}

/** One database server for every file. A second try is reported as unstable and never makes a run clean. */
export async function runDatabaseTests({ concurrency = defaultDatabaseTestConcurrency, match = null, showFailures = false, cwd = process.cwd(),
  env = process.env, signal, outputDir, log = (line) => console.log(line), discoverFiles = discoverDatabaseTestFiles,
  startSharedDatabase = startOwnedSharedDatabase, runFile = runCapturedFile } = {}) {
  signal?.throwIfAborted();
  const files = await discoverFiles({ cwd, match });
  if (files.some((file) => file.startsWith('test/browser/'))) await assertBuiltClient(cwd);
  await mkdir(outputDir, { recursive: true });
  const started = Date.now(); const results = new Map();
  // Several files share one, perhaps busy, machine. The limit is there to stop a test that hangs, not a slow one.
  const environment = { [scenarioLimit]: '180000', ...createIntegrationTestEnvironment(env) };
  const start = () => startSharedDatabase({ env: environment, signal });
  // A busy Docker can drop the first connections. No test has run yet, so another server cannot hide a failure.
  const database = await start().catch((error) => {
    signal?.throwIfAborted();
    log(`The database server could not be prepared (${error?.message ?? error}), so another was started`);
    return start();
  });
  let done = 0; let connections;

  async function runOne(file, { again = false } = {}) {
    const from = Date.now(); let exitCode = null; let output;
    try {
      ({ exitCode, output } = await runFile({ file, cwd, signal,
        env: { ...environment, ...buildSharedTestDatabaseEnvironment(database.shared) } }));
    } catch (error) {
      signal?.throwIfAborted();
      output = `The test file could not be run: ${error?.stack ?? error}\n`;
    }
    await writeFile(join(outputDir, `${file.replace(/^test\//u, '').replaceAll('/', '_')}${again ? '.again' : ''}.log`), output);
    const counts = readTestCounts(output);
    const passed = exitCode === 0 && counts !== null && counts.tests > 0;
    const seconds = Math.round((Date.now() - from) / 1000);
    const detail = counts ? `${counts.pass} of ${counts.tests} passed` : 'no test summary';
    log(again ? `${passed ? 'passed' : 'FAILED'} on its own: ${file} (${detail}, ${seconds} s)`
      : `[${done += 1}/${files.length}] ${passed ? 'passed' : 'FAILED'} ${file} (${detail}, ${seconds} s)`);
    if (showFailures && !passed) log(`Output of ${file}, ${again ? 'second' : 'first'} try:\n${output}`);
    return { passed, counts, seconds };
  }

  try {
    const waiting = [...files];
    // Every running file must have stopped before its server closes.
    const workers = await Promise.allSettled(Array.from({ length: Math.min(concurrency, files.length) }, async () => {
      while (waiting.length) {
        signal?.throwIfAborted();
        const file = waiting.shift();
        results.set(file, { file, first: await runOne(file) });
      }
    }));
    const stopped = workers.find(({ status }) => status === 'rejected');
    if (stopped) throw stopped.reason;
    for (const file of files.filter((name) => !results.get(name).first.passed)) {
      signal?.throwIfAborted();
      results.get(file).again = await runOne(file, { again: true });
    }
    connections = database.connections();
  } finally { await database.close(); }

  const ordered = files.map((file) => results.get(file));
  const final = (result) => result.again ?? result.first;
  const report = {
    files: files.length,
    seconds: Math.round((Date.now() - started) / 1000),
    counts: Object.fromEntries(countNames.map((name) => [name, ordered.reduce((sum, result) => sum + (final(result).counts?.[name] ?? 0), 0)])),
    failed: ordered.filter((result) => !final(result).passed).map(({ file }) => file).sort(),
    unstable: ordered.filter((result) => result.again?.passed).map(({ file }) => file).sort(),
    skipped: ordered.filter((result) => final(result).counts?.skipped).map((result) => ({ file: result.file, skipped: final(result).counts.skipped })),
    slowest: ordered.toSorted((a, b) => b.first.seconds - a.first.seconds).slice(0, 10)
      .map(({ file, first }) => ({ file, seconds: first.seconds })),
    connections,
  };
  report.clean = report.failed.length === 0 && report.unstable.length === 0;
  await writeFile(join(outputDir, 'summary.json'), `${JSON.stringify(report, null, 2)}\n`);
  log(`${report.counts.pass} of ${report.counts.tests} tests passed in ${report.files} files, ${report.seconds} s. Logs: ${outputDir}`);
  if (connections.unanswered || connections.failed) {
    log(`${connections.unanswered} new database connections got no answer within half a second, so another was opened `
      + `(${connections.opened} clients connected, ${connections.failed} could not)`);
  }
  for (const { file, skipped } of report.skipped) log(`Skipped ${skipped} in ${file}`);
  for (const file of report.unstable) log(`Unstable, passed only on a second try: ${file}`);
  for (const file of report.failed) log(`Failed twice: ${file}`);
  return report;
}