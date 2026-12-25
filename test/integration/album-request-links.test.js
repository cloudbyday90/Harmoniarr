/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, suite, test } from 'node:test';
import { createIntegrationAppRuntime } from '../../testing/integration/app-runtime.js';
import { bootstrapAdminSession, loginWithPassword } from '../../testing/integration/auth-helpers.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import {
  isSkippableIntegrationRuntimeError,
  toIntegrationRuntimeUnavailableReason,
} from '../../testing/integration/runtime-availability.js';
import { createSessionHttpClient } from '../../testing/server/http-session-client.js';

const config = resolveIntegrationTestRuntimeConfig();
const password = 'listener-pass-1234';
let runtime;
let unavailableReason = null;

/** One album with two editions, already in the local catalog. */
async function seedAlbum(pool, title) {
  const [artistMbid, albumMbid] = [randomUUID(), randomUUID()];
  const artist = await pool.query(`INSERT INTO metadata_artists (source_provider, source_artist_id, musicbrainz_artist_id, name, sort_name)
    VALUES ('musicbrainz', $1::text, $1::uuid, 'Link Artist', 'Link Artist') RETURNING id`, [artistMbid]);
  const album = await pool.query(`INSERT INTO metadata_release_groups
      (metadata_artist_id, source_provider, source_release_group_id, musicbrainz_release_group_id, title, primary_type)
    VALUES ($1, 'musicbrainz', $2::text, $2::uuid, $3, 'Album') RETURNING id`, [artist.rows[0].id, albumMbid, title]);
  const editions = [];
  for (const editionTitle of [title, `${title} (Deluxe)`]) {
    const mbid = randomUUID();
    const edition = await pool.query(`INSERT INTO metadata_releases
        (metadata_release_group_id, source_provider, source_release_id, musicbrainz_release_id, title, status)
      VALUES ($1, 'musicbrainz', $2::text, $2::uuid, $3, 'Official') RETURNING id`, [album.rows[0].id, mbid, editionTitle]);
    editions.push({ id: edition.rows[0].id, mbid });
  }
  return { editions, id: album.rows[0].id, mbid: albumMbid, title };
}

async function addRequest(pool, { album, askedMbid = null, by, edition = 0, evidence = {}, kind = 'release', recipient = by, state = 'needs_fetch' }) {
  await pool.query(`INSERT INTO media_requests (requested_by_user_id, requested_for_user_id, request_kind, request_state,
      artist_name, release_title, track_title, normalized_query, musicbrainz_release_id, matched_metadata_release_id, matched_metadata_release_group_id, evidence)
    VALUES ($1, $2, $3, $4, 'Link Artist', $5, $6, 'Link Artist', $7, $8, $9, $10)`,
  [by, recipient, kind, state, album.title, kind === 'track' ? 'One Song' : null, askedMbid ?? album.editions[edition].mbid, album.editions[edition].id, album.id, evidence]);
}

/** Three songs: one in the library, one whose file was deleted, and one with an unsure match. */
async function seedPartlyOwnedAlbum(pool, title) {
  const album = await seedAlbum(pool, title);
  const editionId = album.editions[0].id;
  await pool.query('UPDATE metadata_releases SET is_canonical = TRUE WHERE id = $1', [editionId]);
  const medium = await pool.query('INSERT INTO metadata_media (metadata_release_id, position, track_count) VALUES ($1, 1, 3) RETURNING id', [editionId]);
  const root = await pool.query("INSERT INTO library_roots (name, path, canonical_path) VALUES ('Music', $1, $1) RETURNING id", [`/music/${randomUUID()}`]);
  const songs = [['Owned', 'matched', null], ['Deleted', 'matched', new Date()], ['Unsure', 'ambiguous', null]];
  for (const [index, [song, matchStatus, deletedAt]] of songs.entries()) {
    const recording = await pool.query(`INSERT INTO metadata_recordings (source_provider, source_recording_id, musicbrainz_recording_id, title)
      VALUES ('musicbrainz', $1::text, $1::uuid, $2) RETURNING id`, [randomUUID(), song]);
    const track = await pool.query(`INSERT INTO metadata_tracks (metadata_medium_id, metadata_recording_id, position, title)
      VALUES ($1, $2, $3, $4) RETURNING id`, [medium.rows[0].id, recording.rows[0].id, index + 1, song]);
    const file = await pool.query(`INSERT INTO library_files (library_root_id, canonical_path, relative_path, filename, extension, size_bytes, deleted_at)
      VALUES ($1, $2, $3, $3, 'flac', 1, $4) RETURNING id`, [root.rows[0].id, `/music/${randomUUID()}.flac`, `${song}.flac`, deletedAt]);
    await pool.query(`INSERT INTO library_file_matches (library_file_id, metadata_release_group_id, metadata_release_id, metadata_medium_id,
        metadata_track_id, metadata_recording_id, match_status, confidence, matched_by)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'high', 'test')`,
    [file.rows[0].id, album.id, editionId, medium.rows[0].id, track.rows[0].id, recording.rows[0].id, matchStatus]);
  }
  await pool.query(`INSERT INTO library_release_reconciliations (metadata_artist_id, metadata_release_group_id, metadata_release_id,
      reconciliation_status, expected_track_count, matched_track_count, missing_track_count, matched_file_count, duplicate_track_count)
    SELECT metadata_artist_id, id, $2, 'partial', 3, 1, 2, 1, 0 FROM metadata_release_groups WHERE id = $1`, [album.id, editionId]);
  return album;
}

suite('integration who asked for an album', () => {
  before(async () => {
    try {
      runtime = await createIntegrationAppRuntime({ config });
    } catch (error) {
      if (!isSkippableIntegrationRuntimeError(error)) throw error;
      unavailableReason = toIntegrationRuntimeUnavailableReason(error);
    }
  }, { timeout: config.suiteSetupTimeoutMs });

  after(async () => { await runtime?.cleanup(); }, { timeout: config.suiteTeardownTimeoutMs });

  test('admins see every name, and everyone else sees only their own request', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) { t.skip(unavailableReason); return; }
    await runtime.runScenario(async ({ baseUrl, client: admin, getPoolFn }) => {
      const pool = getPoolFn();
      const bootstrap = await bootstrapAdminSession(admin);
      const adminId = bootstrap.payload.user.id;
      const people = {};
      for (const [username, role] of [['alice', 'requester'], ['bob', 'requester'], ['carol', 'requester'], ['dave', 'operator']]) {
        const created = await admin.requestJson('/api/v1/users', { csrf: true, json: { password, role, username }, method: 'POST' });
        assert.equal(created.response.status, 201);
        const client = createSessionHttpClient(baseUrl);
        assert.equal((await loginWithPassword(client, { password, username })).response.status, 200);
        people[username] = { client, id: created.payload.user.id };
      }
      const [album, other] = [await seedAlbum(pool, 'Blue'), await seedAlbum(pool, 'Kind of Blue')];
      const { alice, bob, carol, dave } = people;
      // Bob's came from the admin, and is for another edition. Alice also has an older, failed try.
      await addRequest(pool, { album, by: alice.id, state: 'failed' });
      await addRequest(pool, { album, by: alice.id, state: 'already_exists' });
      await addRequest(pool, { album, by: adminId, edition: 1, recipient: bob.id });
      await addRequest(pool, { album, by: carol.id, state: 'cancelled' });
      await addRequest(pool, { album, by: dave.id, kind: 'track' });
      await addRequest(pool, { album: other, by: carol.id });
      // Following an artist for chosen songs only, and an old request that was matched to the wrong album.
      await addRequest(pool, { album: other, by: dave.id, evidence: { operatorArtistReconciliation: { operatorTrackScope: { mode: 'tracks' } } } });
      await addRequest(pool, { album: other, askedMbid: album.editions[0].mbid, by: alice.id });
      await addRequest(pool, { album: other, by: bob.id, evidence: { operatorArtistReconciliation: { operatorTrackScope: { mode: 'release' } } } });

      const view = async (client, { mbid }) => {
        const { payload, response } = await client.requestJson(`/api/v1/metadata/musicbrainz/release-groups/${mbid}/tracklist`);
        assert.equal(response.status, 200);
        assert.equal(payload.source, 'local');
        return payload;
      };

      const adminView = await view(admin, album);
      assert.deepEqual(adminView.requesters, ['alice', 'bob']);
      assert.equal(adminView.requestState, null, 'Asking for someone else is not asking for yourself');
      assert.deepEqual((await view(admin, other)).requesters, ['bob', 'carol']);

      const aliceView = await view(alice.client, album);
      assert.equal(aliceView.requestState.status, 'already_exists');
      const bobView = await view(bob.client, album);
      assert.equal(bobView.requestState.status, 'needs_fetch');
      const carolView = await view(carol.client, album);
      assert.equal(carolView.requestState, null, 'A cancelled request no longer counts');
      const operatorView = await view(dave.client, album);
      assert.equal(operatorView.requestState, null, 'One song is not the album');
      assert.equal((await view(dave.client, other)).requestState, null, 'Chosen songs are not the album');
      assert.equal((await view(alice.client, other)).requestState, null, 'She asked for another album');
      for (const body of [aliceView, bobView, carolView, operatorView]) assert.equal(Object.hasOwn(body, 'requesters'), false);
    });
  });

  test('album labels answer for the person asking and never mention anyone else', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) { t.skip(unavailableReason); return; }
    await runtime.runScenario(async ({ baseUrl, client: admin, getPoolFn }) => {
      const pool = getPoolFn();
      const adminId = (await bootstrapAdminSession(admin)).payload.user.id;
      const people = {};
      for (const username of ['alice', 'bob']) {
        const created = await admin.requestJson('/api/v1/users', { csrf: true, json: { password, role: 'requester', username }, method: 'POST' });
        const client = createSessionHttpClient(baseUrl);
        assert.equal((await loginWithPassword(client, { password, username })).response.status, 200);
        people[username] = { client, id: created.payload.user.id };
      }
      const { alice, bob } = people;
      const albums = {};
      for (const name of ['standard', 'deluxe', 'delegated', 'cancelled', 'chosenSongs', 'wrongAlbum', 'owned']) albums[name] = await seedAlbum(pool, `Album ${name}`);
      albums.partlyOwned = await seedPartlyOwnedAlbum(pool, 'Album partly owned');
      await addRequest(pool, { album: albums.standard, by: alice.id, state: 'cancelled' });
      await addRequest(pool, { album: albums.standard, by: alice.id });
      await addRequest(pool, { album: albums.deluxe, by: alice.id, edition: 1 });
      await addRequest(pool, { album: albums.delegated, by: adminId, recipient: alice.id });
      await addRequest(pool, { album: albums.cancelled, by: alice.id, state: 'cancelled' });
      await addRequest(pool, { album: albums.chosenSongs, by: alice.id, evidence: { operatorArtistReconciliation: { operatorTrackScope: { mode: 'tracks' } } } });
      await addRequest(pool, { album: albums.wrongAlbum, askedMbid: albums.standard.editions[0].mbid, by: alice.id });
      await pool.query(`INSERT INTO library_release_reconciliations (metadata_artist_id, metadata_release_group_id, metadata_release_id,
          reconciliation_status, expected_track_count, matched_track_count, missing_track_count, matched_file_count, duplicate_track_count)
        SELECT metadata_artist_id, id, $2, 'complete', 1, 1, 0, 1, 0 FROM metadata_release_groups WHERE id = $1`, [albums.owned.id, albums.owned.editions[1].id]);

      const nameByMbid = new Map(Object.entries(albums).map(([name, { mbid }]) => [mbid, name]));
      const labels = async (client) => {
        const { payload, response } = await client.requestJson(`/api/v1/library/album-statuses?releaseGroupIds=${[...nameByMbid.keys()].join(',')}`);
        assert.equal(response.status, 200, JSON.stringify(payload));
        assert.deepEqual(Object.keys(payload).sort(), ['ok', 'statuses']);
        return Object.fromEntries(Object.entries(payload.statuses).map(([mbid, status]) => [nameByMbid.get(mbid), status]));
      };
      assert.deepEqual(await labels(alice.client), { delegated: 'requested', deluxe: 'requested', owned: 'in_library', standard: 'requested' });
      assert.deepEqual(await labels(bob.client), { owned: 'in_library' });
      assert.deepEqual(await labels(admin), { owned: 'in_library' }, 'Asking for someone else is not asking for yourself');
      assert.equal((await createSessionHttpClient(baseUrl).requestJson('/api/v1/library/album-statuses')).response.status, 401);
    });
  });

  test('an album that is partly in the library opens and marks only the songs it has', { timeout: config.scenarioTimeoutMs }, async (t) => {
    if (unavailableReason) { t.skip(unavailableReason); return; }
    await runtime.runScenario(async ({ client: admin, getPoolFn }) => {
      const pool = getPoolFn();
      const adminId = (await bootstrapAdminSession(admin)).payload.user.id;
      const album = await seedPartlyOwnedAlbum(pool, 'Amber');
      await addRequest(pool, { album, by: adminId, state: 'already_exists' });

      const { payload, response } = await admin.requestJson(`/api/v1/metadata/musicbrainz/release-groups/${album.mbid}/tracklist`);
      assert.equal(response.status, 200, JSON.stringify(payload));
      assert.equal(payload.ownership.matchedTrackCount, 1);
      assert.deepEqual(payload.media[0].tracks.map(({ isOwned, title }) => [title, isOwned]), [['Owned', true], ['Deleted', false], ['Unsure', false]]);
      assert.equal(payload.requesters.length, 1);
      assert.equal(payload.requestState.status, 'already_exists');
    });
  });
});
