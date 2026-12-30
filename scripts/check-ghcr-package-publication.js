/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { appendGitHubOutputEntries } from './github-actions-output.js';
import { appendGitHubStepSummary } from './github-actions-summary.js';
import { runDirectScriptTask } from './script-runtime.js';

const apiBaseUrl = 'https://api.github.com';
const requestTimeoutMs = 30_000;

function getRequiredEnv(env, name) {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

/** Read at most one entry. Only the status is reported, so provider text and credentials stay out of the log. */
async function readFirstEntry({ fetchImpl, label, missingAllowed = false, path, token }) {
  const response = await fetchImpl(`${apiBaseUrl}${path}?per_page=1`, {
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'x-github-api-version': '2022-11-28',
    },
    method: 'GET',
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  if (missingAllowed && response.status === 404) return null;
  if (!response.ok) throw new Error(`Reading ${label} failed (HTTP ${response.status})`);
  const entries = await response.json();
  if (!Array.isArray(entries)) throw new Error(`Reading ${label} returned an unexpected answer`);
  return entries;
}

/**
 * GitHub answers 404 both for a package that was never published and for one this workflow cannot see.
 * Only a repository without any release or tag may treat it as not published yet. Read-only.
 */
export async function checkGhcrPackagePublication({ env = process.env, fetchImpl = fetch } = {}) {
  const token = getRequiredEnv(env, 'GITHUB_TOKEN');
  const repository = getRequiredEnv(env, 'GITHUB_REPOSITORY');
  const owner = getRequiredEnv(env, 'HARMONIARR_GHCR_PACKAGE_OWNER');
  const packageName = getRequiredEnv(env, 'HARMONIARR_GHCR_PACKAGE_NAME');
  const read = (options) => readFirstEntry({ fetchImpl, token, ...options });

  // The cleanup action lists the versions through this same endpoint.
  const versions = await read({
    label: 'the GHCR package versions',
    missingAllowed: true,
    path: `/users/${encodeURIComponent(owner)}/packages/container/${encodeURIComponent(packageName)}/versions`,
  });
  const published = versions !== null;

  if (!published) {
    const [releases, tags] = await Promise.all(['releases', 'tags'].map((kind) => read({
      label: `the repository ${kind}`,
      path: `/repos/${repository}/${kind}`,
    })));
    if (releases.length > 0 || tags.length > 0) {
      throw new Error(`GHCR package ${packageName} of ${owner} was not found, but this repository has a release or tag. `
        + 'Check the package name, its link to this repository and its Actions access.');
    }
    await appendGitHubStepSummary(env.GITHUB_STEP_SUMMARY, [
      '## GHCR Maintenance',
      '',
      `- Package: ${packageName}`,
      '- The package has not been published yet: it was not found and the repository has no release or tag.',
      '- Nothing to clean up.',
      '',
    ]);
  }

  await appendGitHubOutputEntries(env.GITHUB_OUTPUT, [{ name: 'published', value: published }]);
  return { packageName, published };
}

await runDirectScriptTask(import.meta, {
  prefix: 'harmoniarr-ghcr-publication',
  renderSuccessMessage: ({ packageName, published }) => (
    published ? `${packageName} is published` : `${packageName} has not been published yet; nothing to clean up`
  ),
  run: () => checkGhcrPackagePublication(),
});
