/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import { resolve } from 'node:path';
import { parseDatabaseTestArguments, runDatabaseTests } from '../testing/database-test-run.js';

const controller = new AbortController();
const stop = () => controller.abort(new Error('The test run was stopped'));
process.once('SIGINT', stop); process.once('SIGTERM', stop);
try {
  const outputDir = resolve('.tmp/database-tests', new Date().toISOString().replaceAll(/[:.]/gu, '-'));
  const report = await runDatabaseTests({ ...parseDatabaseTestArguments(process.argv.slice(2)), outputDir, signal: controller.signal });
  if (!report.clean) process.exitCode = 1;
} catch (error) {
  console.error(error?.message ?? error);
  process.exitCode = 1;
} finally {
  process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
}