/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { readFile } from 'node:fs/promises';

import { appendGitHubOutputEntries } from './github-actions-output.js';
import { appendGitHubStepSummary } from './github-actions-summary.js';
import { getRequiredPositionalArgument } from './script-arguments.js';
import { runDirectScriptTask } from './script-runtime.js';

const ruleIdPattern = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/u;

const requiredJobFragments = [
  // The scan steps are compared whole, so no input can narrow what they look at.
  `id: config
        uses: aquasecurity/trivy-action@reviewed
        with:
          scan-type: 'config'
          hide-progress: true
          format: 'sarif'
          output: 'trivy-config.sarif'
          exit-code: '1'
          severity: 'HIGH,CRITICAL'
          limit-severities-for-sarif: true
      #`,
  `id: secret
        if: \${{ !cancelled() && steps.checkout.outcome == 'success' }}
        uses: aquasecurity/trivy-action@reviewed
        with:
          scan-type: 'fs'
          scan-ref: '.'
          hide-progress: true
          scanners: 'secret'
          format: 'sarif'
          output: 'trivy-secret.sarif'
          exit-code: '1'
      - `,
  `id: evidence\n        if: \${{ !cancelled() }}`,
  `TRIVY_CONFIG_OUTCOME: \${{ steps.config.outcome }}`,
  `TRIVY_SECRET_OUTCOME: \${{ steps.secret.outcome }}`,
  'run: node scripts/verify-trivy-evidence.js trivy-config.sarif trivy-secret.sarif\n',
  `if: \${{ !cancelled() && steps.evidence.outputs.config-report == 'valid' }}`,
  `if: \${{ !cancelled() && steps.evidence.outputs.secret-report == 'valid' }}`,
  "sarif_file: 'trivy-config.sarif'\n          category: 'trivy-config'",
  "sarif_file: 'trivy-secret.sarif'\n          category: 'trivy-secret'",
];

/** Keep both scans independent and blocking, and upload nothing that was not checked. */
export function assertTrivyWorkflowContract(workflowSource) {
  const job = workflowSource.replaceAll('\r\n', '\n').split(/^ {2}trivy:$/mu)[1]?.split(/^ {2}\S/mu)[0]
    .replaceAll(/@[0-9a-f]{40}$/gmu, '@reviewed');
  if (!job) throw new Error('security scanning workflow has no trivy job');
  for (const fragment of requiredJobFragments) {
    if (!job.includes(fragment)) throw new Error(`security scanning workflow is missing required fragment: ${fragment}`);
  }
  if (job.split("exit-code: '1'").length !== 3) throw new Error('security scanning workflow must fail both scans on findings');
  if (job.includes('continue-on-error')) throw new Error('security scanning workflow must not hide a failed scan');
  return true;
}

/** Returns rule names and counts only. Messages and snippets may describe secrets and are never repeated. */
function readFindings(source) {
  let report;
  try {
    report = JSON.parse(source);
  } catch {
    throw new Error('the report is not valid JSON');
  }
  const runs = report?.runs;
  if (report?.version !== '2.1.0' || !Array.isArray(runs) || runs.length === 0
    || runs.some((run) => run?.tool?.driver?.name !== 'Trivy' || !Array.isArray(run.results))) {
    throw new Error('the report is not a Trivy SARIF 2.1.0 report');
  }

  const counts = new Map();
  for (const { ruleId } of runs.flatMap((run) => run.results)) {
    const rule = ruleIdPattern.test(ruleId) ? ruleId : 'unrecognised rule';
    counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  return counts;
}

async function assessScan({ name, outcome, reportPath }) {
  let counts;
  let reason = null;
  try {
    counts = readFindings(await readFile(reportPath, 'utf8'));
    if (counts.size === 0 && outcome !== 'success') {
      reason = `the scan ended as ${outcome || 'unknown'} without reporting a finding`;
    }
  } catch (error) {
    reason = error.code === 'ENOENT' ? 'the report is missing' : error.message;
  }
  if (reason) {
    return { name, valid: false, line: `${name}: no usable report`, problem: `${name} scan produced no usable report: ${reason}` };
  }

  const total = [...counts.values()].reduce((sum, count) => sum + count, 0);
  const rules = [...counts].map(([rule, count]) => `${rule} x${count}`).join(', ');
  return {
    name,
    valid: true,
    line: `${name}: ${total === 0 ? 'no findings' : `${total} finding${total === 1 ? '' : 's'} (${rules})`}`,
    problem: total > 0 && outcome === 'success' ? `${name} scan reported findings but ended as success` : null,
  };
}

/**
 * Findings already fail their own scan step. This step fails when required evidence is missing,
 * unreadable or contradicts the scan, and says which reports are safe to upload.
 */
export async function verifyTrivyEvidence({ args = process.argv.slice(2), env = process.env } = {}) {
  const scans = await Promise.all([
    { name: 'config', outcome: env.TRIVY_CONFIG_OUTCOME, reportPath: getRequiredPositionalArgument('config report path', { args, index: 0 }) },
    { name: 'secret', outcome: env.TRIVY_SECRET_OUTCOME, reportPath: getRequiredPositionalArgument('secret report path', { args, index: 1 }) },
  ].map(assessScan));

  await appendGitHubOutputEntries(env.GITHUB_OUTPUT, scans.map(({ name, valid }) => ({
    name: `${name}-report`, value: valid ? 'valid' : 'invalid',
  })));
  await appendGitHubStepSummary(env.GITHUB_STEP_SUMMARY, ['## Trivy scans', '', ...scans.map(({ line }) => `- ${line}`), '']);

  const problems = scans.map(({ problem }) => problem).filter(Boolean);
  if (problems.length > 0) throw new Error(problems.join('; '));
  return scans.map(({ line }) => line).join('; ');
}

await runDirectScriptTask(import.meta, {
  prefix: 'harmoniarr-trivy-evidence',
  renderSuccessMessage: (message) => message,
  run: () => verifyTrivyEvidence(),
});
