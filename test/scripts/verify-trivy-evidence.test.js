/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { assertTrivyWorkflowContract, verifyTrivyEvidence } from '../../scripts/verify-trivy-evidence.js';

const workflowPath = new URL('../../.github/workflows/security-scanning.yml', import.meta.url);
const sarif = (...ruleIds) => JSON.stringify({
  version: '2.1.0',
  runs: [{
    tool: { driver: { name: 'Trivy' } },
    results: ruleIds.map((ruleId) => ({ ruleId, message: { text: 'Match: synthetic-secret-value' } })),
  }],
});

async function verify(t, { config, secret, configOutcome = 'success', secretOutcome = 'success' }) {
  const directory = await mkdtemp(join(tmpdir(), 'harmoniarr-trivy-evidence-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const paths = Object.fromEntries(['config', 'secret'].map((name) => [name, join(directory, `trivy-${name}.sarif`)]));
  if (config !== undefined) await writeFile(paths.config, config);
  if (secret !== undefined) await writeFile(paths.secret, secret);
  const outputPath = join(directory, 'output');
  const summaryPath = join(directory, 'summary');
  await Promise.all([writeFile(outputPath, ''), writeFile(summaryPath, '')]);
  let error = null;
  let message = '';
  try {
    message = await verifyTrivyEvidence({
      args: [paths.config, paths.secret],
      env: {
        GITHUB_OUTPUT: outputPath,
        GITHUB_STEP_SUMMARY: summaryPath,
        TRIVY_CONFIG_OUTCOME: configOutcome,
        TRIVY_SECRET_OUTCOME: secretOutcome,
      },
    });
  } catch (caught) {
    error = caught;
  }
  const outputs = Object.fromEntries((await readFile(outputPath, 'utf8')).trim().split('\n').map((line) => line.split('=')));
  const summary = await readFile(summaryPath, 'utf8');
  assert.doesNotMatch(`${message}${summary}${error?.message ?? ''}`, /synthetic-secret-value/u, 'Reported text must never carry scanner matches');
  return { error, outputs, summary };
}

test('accepts two clean reports', async (t) => {
  const { error, outputs, summary } = await verify(t, { config: sarif(), secret: sarif() });
  assert.equal(error, null);
  assert.deepEqual(outputs, { 'config-report': 'valid', 'secret-report': 'valid' });
  assert.match(summary, /config: no findings/u);
  assert.match(summary, /secret: no findings/u);
});

test('keeps both reports uploadable when the scans fail on real findings', async (t) => {
  const { error, outputs, summary } = await verify(t, {
    config: sarif('DS-0002', 'DS-0002'), configOutcome: 'failure', secret: sarif('github-pat'), secretOutcome: 'failure',
  });
  assert.equal(error, null);
  assert.deepEqual(outputs, { 'config-report': 'valid', 'secret-report': 'valid' });
  assert.match(summary, /config: 2 findings \(DS-0002 x2\)/u);
  assert.match(summary, /secret: 1 finding \(github-pat x1\)/u);
});

test('a missing report fails without hiding the valid report of the other scan', async (t) => {
  const { error, outputs } = await verify(t, { config: sarif('DS-0002'), configOutcome: 'failure', secretOutcome: 'skipped' });
  assert.match(error?.message ?? '', /secret scan produced no usable report: the report is missing/u);
  assert.deepEqual(outputs, { 'config-report': 'valid', 'secret-report': 'invalid' });
});

for (const [name, report, expected] of [
  ['an empty file', '', /not valid JSON/u],
  ['a truncated file', sarif('DS-0002').slice(0, 40), /not valid JSON/u],
  ['a report without runs', JSON.stringify({ version: '2.1.0', runs: [] }), /not a Trivy SARIF 2\.1\.0 report/u],
  ['a report of another tool', sarif().replace('Trivy', 'Other'), /not a Trivy SARIF 2\.1\.0 report/u],
  ['a report without results', sarif().replace('"results":[]', '"other":[]'), /not a Trivy SARIF 2\.1\.0 report/u],
]) {
  test(`refuses ${name}`, async (t) => {
    const { error, outputs } = await verify(t, { config: report, configOutcome: 'failure', secret: sarif() });
    assert.match(error?.message ?? '', expected);
    assert.deepEqual(outputs, { 'config-report': 'invalid', 'secret-report': 'valid' });
  });
}

test('treats a failed scan with an empty report as a scanner error, so it cannot close existing alerts', async (t) => {
  const { error, outputs } = await verify(t, { config: sarif(), configOutcome: 'failure', secret: sarif() });
  assert.match(error?.message ?? '', /config scan produced no usable report: the scan ended as failure without reporting a finding/u);
  assert.equal(outputs['config-report'], 'invalid');
});

test('fails when findings did not fail their scan', async (t) => {
  const { error, outputs } = await verify(t, { config: sarif(), secret: sarif('github-pat') });
  assert.match(error?.message ?? '', /secret scan reported findings but ended as success/u);
  assert.equal(outputs['secret-report'], 'valid');
});

test('does not repeat an unexpected rule name', async (t) => {
  const { summary } = await verify(t, { config: sarif(), secret: sarif('bad synthetic-secret-value'), secretOutcome: 'failure' });
  assert.match(summary, /secret: 1 finding \(unrecognised rule x1\)/u);
});

test('the workflow runs both scans, uploads only checked reports and hides no failure', async () => {
  const source = (await readFile(workflowPath, 'utf8')).replaceAll('\r\n', '\n');
  assert.equal(assertTrivyWorkflowContract(source), true);
  for (const [from, to] of [
    [`        if: \${{ !cancelled() && steps.checkout.outcome == 'success' }}\n`, ''],
    ["steps.evidence.outputs.config-report == 'valid'", 'always()'],
    ["category: 'trivy-secret'", "category: 'trivy-config'"],
    ["exit-code: '1'", "exit-code: '0'"],
    ["          scanners: 'secret'\n", "          scanners: 'secret'\n        continue-on-error: true\n"],
    ["          scanners: 'secret'\n", "          scanners: 'secret'\n          skip-dirs: 'src'\n"],
    ['          limit-severities-for-sarif: true\n', "          limit-severities-for-sarif: true\n          trivyignores: '.trivyignore'\n"],
    ["          output: 'trivy-secret.sarif'\n", "          output: 'trivy-secret.sarif'\n          skip-setup-trivy: true\n"],
    ['trivy-config.sarif trivy-secret.sarif\n', 'trivy-config.sarif trivy-secret.sarif || true\n'],
  ]) {
    assert.ok(source.includes(from), `Fixture must match the workflow: ${from}`);
    assert.throws(() => assertTrivyWorkflowContract(source.replace(from, to)), /security scanning workflow/u);
  }
});
