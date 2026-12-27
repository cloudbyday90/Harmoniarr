/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import pg from 'pg';
import { buildPostgresAdminConnectionConfig } from '../../testing/postgres-temporary-database.js';
import { createOwnedPostgresServer } from '../../testing/integration/owned-postgres-server.js';
import { createPostgresTemplateStore } from '../../testing/integration/postgres-template-store.js';
import { isSkippableIntegrationRuntimeError, toIntegrationRuntimeUnavailableReason } from '../../testing/integration/runtime-availability.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';

const config = resolveIntegrationTestRuntimeConfig();
const templateName = 'harmoniarr_cleaned_template';

async function waitForAutovacuum(admin) {
  for (let look = 0; look < 300; look += 1) {
    const { rowCount } = await admin.query(`SELECT 1 FROM pg_stat_activity
      WHERE datname = $1 AND backend_type = 'autovacuum worker'`, [templateName]);
    if (rowCount > 0) return;
    await pause(100);
  }
  assert.fail('PostgreSQL never started its automatic cleanup');
}

test('a template can be copied while PostgreSQL cleans it up on its own', {
  timeout: config.suiteSetupTimeoutMs + config.scenarioTimeoutMs,
}, async (t) => {
  let server;
  try { server = await createOwnedPostgresServer({ config }); }
  catch (error) {
    if (!isSkippableIntegrationRuntimeError(error)) throw error;
    t.skip(toIntegrationRuntimeUnavailableReason(error));
    return;
  }
  const connection = buildPostgresAdminConnectionConfig(server.env);
  const admin = new pg.Client(connection);
  t.after(async () => {
    try { await admin.end(); } finally { await server.close(); }
  });
  await admin.connect();

  const store = createPostgresTemplateStore({ adminClient: admin });
  await store.create(templateName);
  const { oid } = await store.inspect(templateName);
  const template = new pg.Client({ ...connection, database: templateName });
  await template.connect();
  // The cleanup of this table takes much longer than the test.
  await template.query(`CREATE TABLE cleaned (id integer) WITH (autovacuum_vacuum_cost_delay = 100, autovacuum_vacuum_cost_limit = 1)`);
  await template.query('INSERT INTO cleaned SELECT generate_series(1, 200000)');
  await template.query('DELETE FROM cleaned WHERE id % 2 = 0');
  await template.end();
  await store.seal(templateName, oid);

  await admin.query("ALTER SYSTEM SET autovacuum_naptime = '1s'");
  await admin.query('SELECT pg_reload_conf()');
  await waitForAutovacuum(admin);

  await store.assertSealed(templateName, oid);
  await store.createClone('harmoniarr_cleaned_copy', templateName);
  assert.equal((await store.inspect('harmoniarr_cleaned_copy')).connections_allowed, true);
});
