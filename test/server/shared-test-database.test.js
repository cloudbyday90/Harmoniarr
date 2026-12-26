/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { createPostgresIntegrationRuntime, withPostgresIntegrationRuntime } from '../../testing/postgres-integration-runtime.js';
import { withDockerizedPostgresDatabase } from '../../testing/postgres-docker-database.js';
import { buildSharedTestDatabaseEnvironment, readSharedTestDatabase, selectSharedTestDatabase,
  sharedTestDatabaseKey } from '../../testing/integration/shared-test-database.js';

const shared = {
  server: { PGHOST: 'shared-host', PGPORT: '5555', PGUSER: 'shared-user', PGPASSWORD: 'shared-password',
    PGDATABASE: 'shared-default', PGMAINTENANCE_DB: 'postgres' },
  template: { databaseName: 'shared_template', oid: '41', fingerprint: 'a'.repeat(64) },
};

function preparedTemplate(calls) {
  return async ({ env, sharedTemplate }) => {
    calls.push({ kind: 'template', host: env.PGHOST, sharedTemplate });
    return { cleanup: async () => { calls.push({ kind: 'cleanup' }); },
      runIsolatedDatabase: async (run) => run({ databaseName: 'copy', getPoolFn: () => 'copy-pool' }) };
  };
}

test('the shared setting survives its environment round trip and refuses a damaged one', () => {
  assert.equal(readSharedTestDatabase({}), null);
  assert.deepEqual(readSharedTestDatabase(buildSharedTestDatabaseEnvironment(shared)), shared);
  assert.throws(() => readSharedTestDatabase({ [sharedTestDatabaseKey]: '{' }), TypeError);
  for (const template of [undefined, { ...shared.template, oid: '0' }, { ...shared.template, databaseName: 'x"; DROP' },
    { ...shared.template, fingerprint: 'short' }]) {
    assert.throws(() => buildSharedTestDatabaseEnvironment({ ...shared, template }), TypeError);
  }
  assert.throws(() => buildSharedTestDatabaseEnvironment({ ...shared, server: { ...shared.server, PGPASSWORD: '' } }), TypeError);
});

test('a full run copies its ready-made database on the shared server and starts no server', async () => {
  const calls = [];
  const runtime = await createPostgresIntegrationRuntime({ env: {}, sharedDatabase: shared,
    createPreparedPostgresTemplateFn: preparedTemplate(calls) });
  assert.equal(runtime.schemaMode, 'migration_template');
  assert.equal(runtime.source, 'external_postgres');
  assert.equal(await runtime.runIsolatedDatabase(async ({ databaseName }) => databaseName), 'copy');
  await runtime.cleanup();
  assert.deepEqual(calls, [{ kind: 'template', host: 'shared-host', sharedTemplate: shared.template }, { kind: 'cleanup' }]);
  assert.equal(await withPostgresIntegrationRuntime({ env: {}, sharedDatabase: shared,
    createPreparedPostgresTemplateFn: preparedTemplate([]), run: async ({ databaseName }) => databaseName }), 'copy');
});

test('an upgrade test keeps an empty database on the shared server', async () => {
  let host;
  const runtime = await createPostgresIntegrationRuntime({ env: {}, sharedDatabase: shared, schemaMode: 'empty',
    createPreparedPostgresTemplateFn: () => assert.fail('An empty database must not be copied'),
    withTemporaryPostgresDatabaseFn: async ({ env, run }) => { host = env.PGHOST; return run({ getPoolFn: () => null }); } });
  await runtime.runIsolatedDatabase(async () => {});
  await runtime.cleanup();
  assert.equal(runtime.schemaMode, 'empty');
  assert.equal(host, 'shared-host');
});

test('a server test, an injected server and explicit credentials never use the shared server', async () => {
  const container = { start: async () => container, stop: async () => {}, getDatabase: () => 'own', getHost: () => 'own-host',
    getPassword: () => 'own', getPort: () => 1, getUsername: () => 'own' };
  const hosts = [];
  const withTemporaryPostgresDatabaseFn = async ({ env, run }) => { hosts.push(env.PGHOST); return run({ getPoolFn: () => null }); };
  for (const options of [{ env: {}, createPostgresContainer: () => container },
    { env: { PGHOST: 'explicit-host', PGPASSWORD: 'explicit' } }]) {
    const runtime = await createPostgresIntegrationRuntime({ ...options, sharedDatabase: shared, withTemporaryPostgresDatabaseFn });
    await runtime.runIsolatedDatabase(async () => {});
    await runtime.cleanup();
    assert.equal(runtime.schemaMode, 'empty');
  }
  assert.deepEqual(hosts, ['own-host', 'explicit-host']);
  assert.equal(selectSharedTestDatabase({ sharedDatabase: shared, server: 'own' }), null);
  assert.equal(selectSharedTestDatabase({ sharedDatabase: shared }), shared);
  await assert.rejects(createPostgresIntegrationRuntime({ env: {}, server: 'borrowed' }), TypeError);
});

test('the simple database helper copies the ready-made database in a full run', async () => {
  let used;
  const result = await withDockerizedPostgresDatabase({ sharedDatabase: shared,
    withPostgresIntegrationRuntimeFn: async ({ run, sharedDatabase, config }) => {
      used = { sharedDatabase, max: config.poolMax };
      return run({ databaseConfig: { database: 'copy', host: 'shared-host', password: 'p', port: 5555, user: 'u' },
        databaseName: 'copy', getPoolFn: () => 'copy-pool' });
    },
    run: async ({ databaseName, env, getPoolFn }) => ({ databaseName, pool: getPoolFn(), database: env.PGDATABASE }) });
  assert.deepEqual(result, { databaseName: 'copy', pool: 'copy-pool', database: 'copy' });
  assert.deepEqual(used, { sharedDatabase: shared, max: 10 });
});