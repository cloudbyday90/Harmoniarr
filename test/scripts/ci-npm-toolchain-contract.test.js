/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  assertCiNpmToolchainContract,
  assertInstallScriptPolicy,
  assertNoEmptyNpmCache,
  getPinnedNpmVersion,
} from '../../scripts/ci-npm-toolchain-contract.js';

const packagePath = new URL('../../package.json', import.meta.url);
const toolchainActionPath = new URL('../../.github/actions/setup-project-npm/action.yml', import.meta.url);
const dependencyInstallingWorkflowPaths = [
  '../../.github/workflows/browser-validation.yml',
  '../../.github/workflows/copyright-compliance.yml',
  '../../.github/workflows/security-scanning.yml',
  '../../.github/workflows/supply-chain.yml',
].map((path) => new URL(path, import.meta.url));

test('dependency-installing CI jobs use the pinned npm and deny optional fsevents scripts', async () => {
  const [packageSource, actionSource, ...workflowSources] = await Promise.all([
    readFile(packagePath, 'utf8'),
    readFile(toolchainActionPath, 'utf8'),
    ...dependencyInstallingWorkflowPaths.map((path) => readFile(path, 'utf8')),
  ]);
  const packageManifest = JSON.parse(packageSource);

  assert.equal(assertInstallScriptPolicy(packageManifest), true);
  assert.equal(
    assertCiNpmToolchainContract(actionSource, getPinnedNpmVersion(packageManifest)),
    true,
  );

  for (const workflowSource of workflowSources) {
    assert.match(workflowSource, /uses: \.\/\.github\/actions\/setup-project-npm/);
  }
});

test('only the installing setup saves the shared npm download cache', async () => {
  const directory = new URL('../../.github/workflows/', import.meta.url);
  const names = (await readdir(directory)).filter((name) => /\.ya?ml$/u.test(name));
  let setups = 0;
  for (const name of names) {
    const source = await readFile(new URL(name, directory), 'utf8');
    setups += source.split('uses: actions/setup-node@').length - 1;
    assert.equal(assertNoEmptyNpmCache(name, source), true);
  }
  assert.ok(setups > 0, 'The workflows must contain direct Node setups to check');
});

test('refuses a direct Node setup that would save an empty npm cache', () => {
  const setup = (options) => `      - uses: actions/setup-node@0123 # v6\n        with:\n          node-version-file: '.nvmrc'\n${options}      - run: node a.js\n        env:\n          package-manager-cache: false\n`;
  assert.equal(assertNoEmptyNpmCache('ok.yml', setup('          package-manager-cache: false\n')), true);
  assert.throws(() => assertNoEmptyNpmCache('bad.yml', setup('')), /bad\.yml.*package-manager-cache: false/u);
});
