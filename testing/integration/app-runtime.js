/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createApp } from '../../src/server/app.js';
import { closePool, getPool } from '../../src/server/database.js';
import { prepareDatabase } from '../../src/server/database-preparation.js';
import { resolveIntegrationTestRuntimeConfig } from './runtime-config.js';
import { createPostgresIntegrationRuntime, withPostgresIntegrationRuntime } from '../postgres-integration-runtime.js';
import { createSessionHttpClient } from '../server/http-session-client.js';
import { withServer } from '../server/http-test-helpers.js';
import { createIntegrationFixturePhaseObserver } from './fixture-phase-observer.js';
import { createIntegrationPoolCheckoutObserver, observeAppSchemaPreparation } from './app-checkout-observer.js';
import { withIntegrationAppWorkerDrain } from './app-worker-lifecycle.js';
import { observePostgresFixtureFailure } from './postgres-failure-evidence.js';
import { buildIntegrationPoolEnvironment } from './pool-policy.js';
import { withAppPoolCheckoutDiagnostics } from './app-pool-checkout.js';
import { createFixtureRuntimeLifetime } from './fixture-runtime-lifetime.js';
import { createScenarioTurns } from './scenario-turns.js';
import { assertFixtureScenarioName, captureFixtureWorkspaceOwner } from './fixture-workspace-owner.js';

const packageJsonPath = resolve(import.meta.dirname, '../../package.json');
const SCENARIO_SHUTDOWN_DRAIN_MS = 150;
// The environment and the app's pool belong to the whole process, whichever runtime a scenario comes from.
const scenarioTurns = createScenarioTurns();
const TEST_VAPID_PUBLIC_KEY = 'BN9CEVhAa-agHfE816dgSQUoOhYCng4hD86REpzvPg3wzlT8fr9LmvK60sb70uhX-vk0UFixyFak3dhk6SPyKRA';
const TEST_VAPID_PRIVATE_KEY = 'tt5cAktvbcZtFB5tTbQr7eOaNWFH_-OvsAWx-yE9E00';

async function withEnvironmentVariables(overrides, run) {
  const previous = new Map();

  for (const [key, value] of Object.entries(overrides)) {
    previous.set(key, Object.hasOwn(process.env, key) ? process.env[key] : undefined);
    if (value === null || value === undefined) {
      delete process.env[key];
      continue;
    }

    process.env[key] = String(value);
  }

  try {
    return await run();
  } finally {
    for (const [key, value] of previous.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

/**
 * Keeps every test-created backup under the same temporary workspace that
 * already owns the scenario database and browser artifacts.
 *
 * @param {string} workspaceDir
 * @returns {{ HARMONIARR_BACKUPS: string }}
 */
export function buildIntegrationBackupEnvironment(workspaceDir) {
  return {
    HARMONIARR_BACKUPS: join(workspaceDir, 'backups'),
  };
}

async function createRuntimeWorkspace() {
  const workspaceDir = await mkdtemp(join(tmpdir(), 'harmoniarr-integration-'));
  const clientDistDir = join(workspaceDir, 'client');

  await mkdir(clientDistDir, { recursive: true });
  await writeFile(
    join(clientDistDir, 'index.html'),
    '<!doctype html><html><body>Harmoniarr Integration Test Shell</body></html>',
    'utf8',
  );

  return {
    clientDistDir,
    workspaceDir,
  };
}

async function waitForScenarioShutdownDrain() {
  await new Promise((complete) => {
    const timer = setTimeout(complete, SCENARIO_SHUTDOWN_DRAIN_MS);
    timer.unref?.();
  });
}

export async function createIntegrationAppRuntime({
  clientDistDir = null,
  config = resolveIntegrationTestRuntimeConfig(),
  createAppFn = createApp,
  prepareDatabaseFn = prepareDatabase,
  postgresRuntimeFactory = createPostgresIntegrationRuntime,
  schemaMode,
  phaseObserver = createIntegrationFixturePhaseObserver(),
  checkoutObserver = createIntegrationPoolCheckoutObserver(),
  checkoutRecord = null,
  workspaceCleanupGuard = () => true,
} = {}) {
  if (typeof workspaceCleanupGuard !== 'function') throw new TypeError('Invalid workspace cleanup guard');
  const runtimeWorkspace = await phaseObserver.measure('workspace_create', async () => clientDistDir
    ? {
        clientDistDir,
        workspaceDir: await mkdtemp(join(tmpdir(), 'harmoniarr-integration-')),
      }
    : await createRuntimeWorkspace());
  const workspaces = await captureFixtureWorkspaceOwner(runtimeWorkspace.workspaceDir);
  const lifetime = createFixtureRuntimeLifetime(); let postgresRuntime;

  try {
    postgresRuntime = await postgresRuntimeFactory({ config, phaseObserver, schemaMode });
  } catch (error) {
    try { await workspaces.finish({ release: async () => {}, guard: workspaceCleanupGuard, observer: phaseObserver }); }
    catch { /* Preserve the original startup failure and retain uncertain workspaces. */ }
    throw error;
  }

  return {
    config,
    cleanup() {
      return lifetime.close(() => workspaces.finish({ guard: workspaceCleanupGuard, observer: phaseObserver, release: async () => {
        await phaseObserver.measure('pool_close', () => closePool()).catch(() => {});
        await postgresRuntime.cleanup();
      } }));
    },
    runScenario(run, {
      scenarioName = 'integration_scenario',
      phaseObserver: scenarioObserver = phaseObserver.child(),
      workspaceCleanupGuard: scenarioCleanupGuard = () => true,
    } = {}) {
      if (typeof run !== 'function') {
        return Promise.reject(new Error('run is required'));
      }
      try {
        assertFixtureScenarioName(scenarioName);
        if (typeof scenarioCleanupGuard !== 'function') throw new TypeError('Invalid workspace cleanup guard');
      } catch (error) { return Promise.reject(error); }

      return lifetime.run(() => scenarioTurns.run(scenarioName, () => postgresRuntime.runIsolatedDatabase(async ({
        databaseConfig,
        databaseName,
        source,
        captureServerFailure,
        captureCheckoutFailure,
          startupLogging,
      }) => {
        return workspaces.withScenario({ name: scenarioName,
          guard: async () => await workspaceCleanupGuard() === true && await scenarioCleanupGuard() === true,
          keepArtifactsOnFailure: config.keepArtifactsOnFailure, observer: scenarioObserver }, async scenarioWorkspaceDir => {
          await scenarioObserver.measure('pool_close', () => closePool()).catch(() => {});

          return withEnvironmentVariables({
            HARMONIARR_CONTACT_EMAIL: 'integration-tests@example.invalid',
            ...buildIntegrationBackupEnvironment(scenarioWorkspaceDir),
            ...buildIntegrationPoolEnvironment(config),
            PGDATABASE: databaseConfig.database,
            PGHOST: databaseConfig.host,
            PGPASSWORD: databaseConfig.password ?? null,
            PGPORT: String(databaseConfig.port),
            PGUSER: databaseConfig.user,
            VAPID_CONTACT: 'mailto:integration-tests@example.invalid',
            VAPID_PRIVATE_KEY: TEST_VAPID_PRIVATE_KEY,
            VAPID_PUBLIC_KEY: TEST_VAPID_PUBLIC_KEY,
          }, async () => {
            await scenarioObserver.measure('pool_close', () => closePool()).catch(() => {});
            try { return await withAppPoolCheckoutDiagnostics({ getPoolFn: getPool,
                phaseObserver: scenarioObserver, source, expectedConfig: databaseConfig, startupLogging,
              captureFailure: captureCheckoutFailure, onRecord: checkoutRecord }, async observedGetPool => {
              await observePostgresFixtureFailure(captureServerFailure, 'schema_prepare', () => scenarioObserver.measure('schema_prepare', () => observeAppSchemaPreparation({
                prepareDatabaseFn, getPoolFn: observedGetPool, observer: checkoutObserver, source, phaseObserver: scenarioObserver,
              })));
              observedGetPool();
              const application = await scenarioObserver.measure('application_create', () => createAppFn({
                clientDistDir: runtimeWorkspace.clientDistDir,
                packageJsonPath,
              }));
              const result = await withIntegrationAppWorkerDrain({ application, phaseObserver: scenarioObserver },
                () => scenarioObserver.measure('http_scenario', () => withServer(
                application.app,
                async (baseUrl) => scenarioObserver.measure('scenario_work', () => observePostgresFixtureFailure(captureServerFailure, 'database_scenario', () => run({
                  baseUrl,
                  client: createSessionHttpClient(baseUrl, {
                    requestTimeoutMs: config.httpRequestTimeoutMs,
                  }),
                  config,
                  databaseConfig,
                  databaseName,
                  getPoolFn: observedGetPool,
                  postgresSource: source,
                  backupsDir: join(scenarioWorkspaceDir, 'backups'),
                  workspaceDir: scenarioWorkspaceDir,
                  phaseObserver: scenarioObserver,
                }))),
                {
                  closeTimeoutMs: config.suiteTeardownTimeoutMs,
                  listenTimeoutMs: config.poolConnectionTimeoutMs,
                  phaseObserver: scenarioObserver,
                },
              )));
              return result;
            });
            } finally {
              await scenarioObserver.measure('shutdown_drain', () => waitForScenarioShutdownDrain());
              await scenarioObserver.measure('pool_close', () => closePool()).catch(() => {});
            }
          });
        });
      }, { phaseObserver: scenarioObserver })));
    },
  };
}

export async function withIntegrationApp(options = {}) {
  if (typeof options.run !== 'function') {
    throw new Error('run is required');
  }
  return scenarioTurns.run('integration_app', () => runIntegrationApp(options));
}

async function runIntegrationApp({
  config = resolveIntegrationTestRuntimeConfig(),
  createAppFn = createApp,
  prepareDatabaseFn = prepareDatabase,
  run,
  withPostgresIntegrationRuntimeFn = withPostgresIntegrationRuntime,
  phaseObserver = createIntegrationFixturePhaseObserver(),
  checkoutObserver = createIntegrationPoolCheckoutObserver(),
  checkoutRecord = null,
  workspaceCleanupGuard = () => true,
}) {
  if (typeof workspaceCleanupGuard !== 'function') throw new TypeError('Invalid workspace cleanup guard');

  const runtimeWorkspace = await phaseObserver.measure('workspace_create', () => createRuntimeWorkspace());
  let failed = false; let failure; let result;
  try {
    result = await withPostgresIntegrationRuntimeFn({
      config,
      phaseObserver,
      run: async ({ databaseConfig, databaseName, source, captureServerFailure, captureCheckoutFailure, startupLogging }) => {
        await closePool().catch(() => {});

        return withEnvironmentVariables({
          HARMONIARR_CONTACT_EMAIL: 'integration-tests@example.invalid',
          ...buildIntegrationBackupEnvironment(runtimeWorkspace.workspaceDir),
          ...buildIntegrationPoolEnvironment(config),
          PGDATABASE: databaseConfig.database,
          PGHOST: databaseConfig.host,
          PGPASSWORD: databaseConfig.password ?? null,
          PGPORT: String(databaseConfig.port),
          PGUSER: databaseConfig.user,
          VAPID_CONTACT: 'mailto:integration-tests@example.invalid',
          VAPID_PRIVATE_KEY: TEST_VAPID_PRIVATE_KEY,
          VAPID_PUBLIC_KEY: TEST_VAPID_PUBLIC_KEY,
        }, async () => {
          await closePool().catch(() => {});
          try { return await withAppPoolCheckoutDiagnostics({ getPoolFn: getPool,
              phaseObserver, source, expectedConfig: databaseConfig, startupLogging,
            captureFailure: captureCheckoutFailure, onRecord: checkoutRecord }, async observedGetPool => {
            await observePostgresFixtureFailure(captureServerFailure, 'schema_prepare', () => phaseObserver.measure('schema_prepare', () => observeAppSchemaPreparation({
              prepareDatabaseFn, getPoolFn: observedGetPool, observer: checkoutObserver, source, phaseObserver,
            })));
            observedGetPool();
            const application = await phaseObserver.measure('application_create', () => createAppFn({
              clientDistDir: runtimeWorkspace.clientDistDir,
              packageJsonPath,
            }));
            return await withIntegrationAppWorkerDrain({ application, phaseObserver },
              () => phaseObserver.measure('http_scenario', () => withServer(
              application.app,
              async (baseUrl) => phaseObserver.measure('scenario_work', () => observePostgresFixtureFailure(captureServerFailure, 'database_scenario', () => run({
                baseUrl,
                client: createSessionHttpClient(baseUrl, {
                  requestTimeoutMs: config.httpRequestTimeoutMs,
                }),
                databaseConfig,
                databaseName,
                getPoolFn: observedGetPool,
                postgresSource: source,
                backupsDir: join(runtimeWorkspace.workspaceDir, 'backups'),
                workspaceDir: runtimeWorkspace.workspaceDir,
                phaseObserver,
              }))),
              {
                closeTimeoutMs: config.suiteTeardownTimeoutMs,
                listenTimeoutMs: config.poolConnectionTimeoutMs,
                phaseObserver,
              },
            )));
          });
          } finally {
            await phaseObserver.measure('shutdown_drain', () => waitForScenarioShutdownDrain());
            await phaseObserver.measure('pool_close', () => closePool()).catch(() => {});
          }
        });
      },
    });
  } catch (error) { failed = true; failure = error; }
  finally {
    await phaseObserver.measure('pool_close', () => closePool()).catch(() => {});
    let safe = false;
    try { safe = await workspaceCleanupGuard() === true; } catch { /* Retain the original body failure and uncertain workspace. */ }
    if (safe) await phaseObserver.measure('workspace_remove', () => rm(runtimeWorkspace.workspaceDir, { force: true, recursive: true })).catch(() => {});
    else if (!failed) { failed = true; failure = Object.assign(new Error('Fixture workspace cleanup requires verified quiescence'), { code: 'fixture_workspace_not_quiescent' }); }
  }
  if (failed) throw failure;
  return result;
}
