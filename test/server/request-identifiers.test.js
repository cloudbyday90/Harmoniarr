/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import express from 'express';
import { serverRouteInventory } from '../../src/server/route-inventory.js';
import { harmoniarrIdNames, lookupId, replaceImpossibleIds } from '../../src/server/request-identifiers.js';
import { withServer } from '../../testing/server/http-test-helpers.js';

const real = '0f4a5b6c-7d8e-4f90-a1b2-c3d4e5f60718';
const nobody = '00000000-0000-0000-0000-000000000000';

test('an ID that cannot exist is looked up as the ID nothing has', () => {
  for (const id of [real, real.toUpperCase(), nobody, '01890a5d-ac96-774b-bcce-b302099a8057']) assert.equal(lookupId(id), id);
  for (const bad of ['not-an-id', '7', '\0', `${real} `, `${real}\n`, `{${real}}`, real.replaceAll('-', ''), real.replace('0', 'g'), [real], { id: real }, 7]) assert.equal(lookupId(bad), nobody);
  for (const absent of [undefined, null, '', '  ']) assert.equal(lookupId(absent), null);
});

test('every ID in an address is replaced before the route sees it, and anything else is left alone', async () => {
  const app = express();
  replaceImpossibleIds(app);
  app.get('/artists/:artistId/transfers/:username/:id', (request, response) => response.json(request.params));
  await withServer(app, async baseUrl => {
    const ask = async path => (await fetch(baseUrl + path)).json();
    assert.deepEqual(await ask('/artists/abc/transfers/somebody/t1'), { artistId: nobody, username: 'somebody', id: 't1' });
    assert.deepEqual(await ask('/artists/%00/transfers/%C3%A9/9'), { artistId: nobody, username: '\u00e9', id: '9' });
    assert.deepEqual(await ask(`/artists/${real}/transfers/somebody/t1`), { artistId: real, username: 'somebody', id: 't1' });
  });
});

test('every name used in an address is one of our IDs, checked by its own route, or known to belong to slskd', () => {
  const others = ['matchId', 'id', 'searchId', 'username'];
  const used = new Set(serverRouteInventory.flatMap(({ path }) => [...path.matchAll(/:(\w+)/gu)].map(([, name]) => name)));
  assert.deepEqual([...used].filter(name => !others.includes(name)).sort(), [...harmoniarrIdNames].sort());
});
