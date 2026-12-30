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
  assertCiPostgresImageContract,
  getSchemaAnchorPostgresMajor,
  listWorkflowPostgresImages,
} from '../../scripts/ci-postgres-image-contract.js';
import { postgresRecoveryImage } from '../../scripts/postgres-recovery-runtime.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import { defaultSchemaPostgresImage } from '../../testing/postgres-docker-database.js';

const root = new URL('../../', import.meta.url);
const workflowsPath = new URL('.github/workflows/', root);

async function readWorkflows() {
  const names = (await readdir(workflowsPath)).filter((name) => /\.ya?ml$/u.test(name));
  return Promise.all(names.map(async (name) => ({ name, source: await readFile(new URL(name, workflowsPath), 'utf8') })));
}

const reviewed = `postgres:18.6-alpine@sha256:${'a'.repeat(64)}`;
const service = (image) => `    services:\n      postgres:\n        image: ${image}\n        env:\n`;

test('every PostgreSQL image a workflow uses is the reviewed one the schema guard accepts', async () => {
  const guardSource = await readFile(new URL('src/server/schema-anchor-catalog-service.js', root), 'utf8');
  const result = assertCiPostgresImageContract({
    requiredMajor: getSchemaAnchorPostgresMajor(guardSource),
    reviewedImage: postgresRecoveryImage,
    supportingImages: [defaultSchemaPostgresImage, resolveIntegrationTestRuntimeConfig({}).postgresImage],
    workflows: await readWorkflows(),
  });

  // The schema, repository and migration jobs each start their own server.
  assert.deepEqual(result, { checkedServiceCount: 3, major: 18 });
});

test('workflow image discovery reads quoted, commented and CRLF lines and ignores other images', () => {
  const source = [
    service(`'${reviewed}'`),
    service(`"postgres:17" # old`),
    service('docker.io/library/postgres:18'),
    service('redis:8'),
    '      # image: postgres:16\n',
  ].join('').replaceAll('\n', '\r\n');

  assert.deepEqual(listWorkflowPostgresImages(source), [reviewed, 'postgres:17', 'docker.io/library/postgres:18']);
});

test('drift from the reviewed image or the required version is refused with the file and image named', () => {
  const check = (image, overrides = {}) => assertCiPostgresImageContract({
    requiredMajor: 18, reviewedImage: reviewed, supportingImages: ['postgres:18-alpine'],
    workflows: [{ name: 'validation.yml', source: service(image) }], ...overrides,
  });

  assert.deepEqual(check(reviewed), { checkedServiceCount: 1, major: 18 });
  for (const image of ['postgres:17', 'postgres:18', 'postgres', 'postgres:18.6-alpine', 'docker.io/library/postgres:18']) {
    assert.throws(() => check(image), (error) => error.message.includes('validation.yml') && error.message.includes(image));
  }
  assert.throws(() => check(reviewed, { requiredMajor: 19 }), /PostgreSQL 19/u);
  assert.throws(() => check(reviewed, { supportingImages: ['postgres:17-alpine'] }), /postgres:17-alpine/u);
  assert.throws(() => check(reviewed, { reviewedImage: 'postgres:18.6-alpine' }), /digest/u);
  assert.throws(() => check('redis:8'), /no PostgreSQL service/u);
});

test('the required version comes from the schema guard and a missing guard is refused', () => {
  assert.equal(getSchemaAnchorPostgresMajor('if (Math.trunc(context.version / 10000) !== 18) {'), 18);
  assert.throws(() => getSchemaAnchorPostgresMajor('const version = 18;'), /guard/u);
});
