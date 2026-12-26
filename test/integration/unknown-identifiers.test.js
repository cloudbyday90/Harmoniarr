/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { harmoniarrIdNames } from '../../src/server/request-identifiers.js';
import { serverRouteInventory, toRouteSignature } from '../../src/server/route-inventory.js';
import { withIntegrationApp } from '../../testing/integration/app-runtime.js';
import { bootstrapAdminSession } from '../../testing/integration/auth-helpers.js';

const review = '/api/v1/import-candidates/execution-runs/:runId/items/:importCandidateId';
// These two explain the mistake themselves, and say only "nothing to review" for an unknown ID.
const explainsBadIds = new Set([`GET ${review}/download-adoption-review`, `GET ${review}/download-origin-review`]);
const isOurs = (name) => harmoniarrIdNames.includes(name);
const fill = (path, id) => path.replaceAll(/:(\w+)/gu, (_match, name) => isOurs(name) ? id : 'somebody');

const inAddress = serverRouteInventory.filter(({ path }) => [...path.matchAll(/:(\w+)/gu)].some(([, name]) => isOurs(name)))
  .map((route) => ({ name: toRouteSignature(route), method: route.method, path: (id) => fill(route.path, id) }));
const afterQuestionMark = [
  '/api/v1/acquisition/releases?metadataArtistId=',
  '/api/v1/import-candidates/release-add-diagnostics?wantedReleaseId=',
  '/api/v1/library/album-statuses?releaseGroupIds=',
  '/api/v1/missing-music/decisions?scope=household&requestedForUserId=',
].map((path) => ({ name: `GET ${path}`, method: 'GET', path: (id) => path + id }));

test('an ID that cannot exist is answered like an ID that does not exist', { timeout: 120_000 }, async (t) => {
  const realFetch = globalThis.fetch, askedOutside = new Set();
  // Nothing leaves this computer: the music services answer that they have never heard of any of these.
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { hostname } = new URL(url);
    if (hostname === '127.0.0.1') return realFetch(url, options);
    askedOutside.add(hostname);
    return new Response('{"error":"Not Found"}', { status: 404, headers: { 'content-type': 'application/json' } });
  });

  await withIntegrationApp({ run: async ({ client }) => {
    assert.equal((await bootstrapAdminSession(client)).response.status, 201);
    let caller = 0;
    const ask = async (method, path) => {
      caller += 1; // Each question comes from somebody else, so no limit is reached.
      const { response, payload } = await client.requestJson(path, { method, ...(method === 'GET' ? {} : { json: {} }),
        headers: { 'x-forwarded-for': `10.0.${caller >> 8}.${caller & 255}` } });
      return `${response.status} ${payload.error?.code ?? 'ok'}`;
    };

    const wrong = [];
    for (const { name, method, path } of [...inAddress, ...afterQuestionMark]) {
      const [unknown, bad] = await Promise.all([ask(method, path(randomUUID())), ask(method, path('not-an-id'))]);
      const expected = explainsBadIds.has(name) ? '400 validation_error' : unknown;
      if (bad !== expected || !/^[24]/u.test(unknown) || unknown.startsWith('429')) wrong.push(`${name} bad: ${bad}, unknown: ${unknown}`);
    }
    assert.ok(inAddress.length > 90); assert.deepEqual(wrong, []);
    assert.equal(await ask('GET', '/api/v1/artwork/resolve?owner_type=musicbrainz_artist&owner_id=not-an-id'), '400 validation_error');
    assert.deepEqual([...askedOutside].sort(), ['api.listenbrainz.org', 'musicbrainz.org']);
  } });
});
