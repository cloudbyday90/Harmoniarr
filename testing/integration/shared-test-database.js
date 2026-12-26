/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
/** Set by the full test run, for its own child processes only. A file run by itself starts its own server. */
export const sharedTestDatabaseKey = 'HARMONIARR_INTEGRATION_SHARED_DATABASE';

const serverKeys = ['PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE', 'PGMAINTENANCE_DB'];
const invalid = () => new TypeError('The shared test database setting is invalid');
const isText = (value) => typeof value === 'string' && value.length > 0 && !value.includes('\0');

function capture(value) {
  const { server, template } = value ?? {};
  if (!server || !serverKeys.every((key) => isText(server[key])) || !template
    || !/^[a-z][a-z0-9_]{0,62}$/u.test(template.databaseName) || !/^[1-9]\d{0,9}$/u.test(template.oid)
    || !/^[a-f0-9]{64}$/u.test(template.fingerprint)) throw invalid();
  return Object.freeze({
    server: Object.freeze(Object.fromEntries(serverKeys.map((key) => [key, server[key]]))),
    template: Object.freeze({ databaseName: template.databaseName, oid: template.oid, fingerprint: template.fingerprint }),
  });
}

export function buildSharedTestDatabaseEnvironment(shared) {
  return { [sharedTestDatabaseKey]: JSON.stringify(capture(shared)) };
}

export function readSharedTestDatabase(env = process.env) {
  const setting = env[sharedTestDatabaseKey];
  if (setting === undefined || setting === '') return null;
  let value;
  try { value = JSON.parse(setting); }
  catch { throw invalid(); }
  return capture(value);
}

/** Tests of a server itself, or of credentials the caller chose, keep their own. */
export function selectSharedTestDatabase({ sharedDatabase, server = 'shared', ownsServer = false } = {}) {
  if (!['shared', 'own'].includes(server)) throw new TypeError('Invalid PostgreSQL fixture server choice');
  return server === 'own' || ownsServer ? null : sharedDatabase;
}