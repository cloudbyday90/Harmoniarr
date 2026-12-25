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
import { createApp } from '../../src/server/app.js';
import { createApiError } from '../../src/server/auth.js';
import { DEFAULT_AUTO_SELECTION_REASON } from '../../src/server/import-candidates/import-candidate-auto-selection-service.js';
import { findWaitingAutomaticDownload, initializeImportExecutionRunItems } from '../../src/server/import-candidates/import-candidate-execution-repository.js';
import { createImportCandidateExecutionRunStore } from '../../src/server/import-candidates/import-candidate-execution-run-store.js';
import { createImportCandidateService } from '../../src/server/import-candidates/import-candidate-service.js';
import { createLibraryDiscoveryRequestService } from '../../src/server/library/library-discovery-request-service.js';
import { createLibraryDiscoveryRequestStore } from '../../src/server/library/library-discovery-request-store.js';
import { createLibraryModule } from '../../src/server/library/library-module.js';
import { createIntegrationAppRuntime } from '../../testing/integration/app-runtime.js';
import { bootstrapAdminSession, loginWithPassword } from '../../testing/integration/auth-helpers.js';
import { seedImportCandidateFixture } from '../../testing/integration/import-candidate-fixtures.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import {
  isSkippableIntegrationRuntimeError,
  toIntegrationRuntimeUnavailableReason,
} from '../../testing/integration/runtime-availability.js';
import { createSessionHttpClient } from '../../testing/server/http-session-client.js';

const config = resolveIntegrationTestRuntimeConfig();
const password = 'OverlapRequestPass123!';
const path = '/api/v1/library/media-requests';
let runtime;
let unavailableReason = null;
let musicBrainz;

/** One artist, one album ("Blue") with two editions, plus "Kind of Blue". Nothing is in the local catalog. */
function createMusicBrainzFixture() {
  const artistId = randomUUID();
  const album = { groupId: randomUUID(), title: 'Blue', standard: randomUUID(), deluxe: randomUUID() };
  const other = { groupId: randomUUID(), title: 'Kind of Blue', standard: randomUUID() };
  const editions = new Map([
    [album.standard, { album, title: 'Blue', status: 'Official', date: '1971-06-22' }],
    [album.deluxe, { album, title: 'Blue (Deluxe)', status: 'Official', date: '2021-06-22' }],
    [other.standard, { album: other, title: 'Kind of Blue', status: 'Official', date: '1959-08-17' }],
  ]);
  return { artistId, album, other, editions, imports: 0, down: false };
}

async function importRelease(pool, releaseId) {
  const edition = musicBrainz.editions.get(releaseId);
  const artist = await pool.query(`INSERT INTO metadata_artists (source_provider, source_artist_id, musicbrainz_artist_id, name, sort_name)
    VALUES ('musicbrainz', $1::text, $1::uuid, 'Overlap Artist', 'Overlap Artist')
    ON CONFLICT (musicbrainz_artist_id) WHERE musicbrainz_artist_id IS NOT NULL DO UPDATE SET updated_at = NOW() RETURNING id`, [musicBrainz.artistId]);
  const group = await pool.query(`INSERT INTO metadata_release_groups
      (metadata_artist_id, source_provider, source_release_group_id, musicbrainz_release_group_id, title, primary_type)
    VALUES ($1, 'musicbrainz', $2::text, $2::uuid, $3, 'Album')
    ON CONFLICT (musicbrainz_release_group_id) WHERE musicbrainz_release_group_id IS NOT NULL DO UPDATE SET updated_at = NOW() RETURNING id`,
  [artist.rows[0].id, edition.album.groupId, edition.album.title]);
  const release = await pool.query(`INSERT INTO metadata_releases
      (metadata_release_group_id, source_provider, source_release_id, musicbrainz_release_id, title, status, release_date)
    VALUES ($1, 'musicbrainz', $2::text, $2::uuid, $3, $4, $5)
    ON CONFLICT (musicbrainz_release_id) WHERE musicbrainz_release_id IS NOT NULL DO UPDATE SET updated_at = NOW() RETURNING *`,
  [group.rows[0].id, releaseId, edition.title, edition.status, edition.date]);
  return { artist: artist.rows[0], releaseGroup: group.rows[0], release: release.rows[0] };
}

function draft(overrides = {}) {
  return { requestKind: 'release', artistName: 'Overlap Artist', releaseTitle: 'Blue', ...overrides };
}

async function submit(client, payload) {
  return client.requestJson(path, { csrf: true, json: payload, method: 'POST' });
}

/** A request saved before albums were matched by ID. */
async function insertOldRequest(pool, person, { mbid = null, matched = null }) {
  const result = await pool.query(`INSERT INTO media_requests (requested_by_user_id, requested_for_user_id, request_kind, request_state,
      artist_name, release_title, normalized_query, musicbrainz_release_id, matched_metadata_release_id, matched_metadata_release_group_id)
    VALUES ($1, $1, 'release', 'needs_fetch', 'Overlap Artist', 'Blue', 'Overlap Artist Blue', $2, $3, $4) RETURNING id`,
  [person.id, mbid, matched?.release.id ?? null, matched?.releaseGroup.id ?? null]);
  return result.rows[0].id;
}

async function requestRows(pool) {
  const result = await pool.query(`SELECT media_requests.*, metadata_releases.musicbrainz_release_id::text AS edition
    FROM media_requests LEFT JOIN metadata_releases ON metadata_releases.id = matched_metadata_release_id
    ORDER BY media_requests.created_at, media_requests.id`);
  return result.rows;
}

async function setLibraryStatus(pool, releaseId, status) {
  await pool.query(`INSERT INTO library_release_reconciliations (metadata_artist_id, metadata_release_group_id, metadata_release_id,
      reconciliation_status, expected_track_count, matched_track_count, missing_track_count, matched_file_count, duplicate_track_count)
    SELECT metadata_release_groups.metadata_artist_id, metadata_release_groups.id, metadata_releases.id, $2, 1, 1, 0, 1, 0
    FROM metadata_releases JOIN metadata_release_groups ON metadata_release_groups.id = metadata_releases.metadata_release_group_id
    WHERE metadata_releases.musicbrainz_release_id = $1`, [releaseId, status]);
}

async function runScenario(t, run) {
  if (unavailableReason) { t.skip(unavailableReason); return; }
  await runtime.runScenario(async (context) => {
    musicBrainz = createMusicBrainzFixture();
    musicBrainz.pool = context.getPoolFn();
    const bootstrap = await bootstrapAdminSession(context.client);
    assert.equal(bootstrap.response.status, 201);
    async function createPerson(username) {
      const created = await context.client.requestJson('/api/v1/users', { csrf: true, json: { password, role: 'requester', username }, method: 'POST' });
      assert.equal(created.response.status, 201);
      const client = createSessionHttpClient(context.baseUrl);
      const login = await loginWithPassword(client, { password, username });
      assert.equal(login.response.status, 200);
      return { client, id: created.payload.user.id, username };
    }
    await run({ admin: context.client, adminId: bootstrap.payload.user.id, createPerson, pool: context.getPoolFn() });
  });
}

suite('integration one download per requested album', () => {
  before(async () => {
    try {
      runtime = await createIntegrationAppRuntime({ config, createAppFn: (options) => createApp({
        ...options,
        createLibraryModule: (dependencies) => createLibraryModule({
          ...dependencies,
          async importMusicBrainzRelease({ releaseId }) {
            if (musicBrainz.down) throw createApiError(503, 'musicbrainz_unavailable', 'down');
            if (!musicBrainz.editions.has(releaseId)) throw createApiError(404, 'musicbrainz_not_found', 'missing');
            musicBrainz.imports += 1;
            return importRelease(musicBrainz.pool, releaseId);
          },
          async listMusicBrainzReleaseGroupReleases({ releaseGroupId }) {
            if (musicBrainz.down) throw createApiError(503, 'musicbrainz_unavailable', 'down');
            return { results: [...musicBrainz.editions].filter(([, edition]) => edition.album.groupId === releaseGroupId)
              .map(([musicbrainzReleaseId, edition]) => ({ musicbrainzReleaseId, releaseDate: edition.date, status: edition.status, title: edition.title })) };
          },
        }),
      }) });
    } catch (error) {
      if (!isSkippableIntegrationRuntimeError(error)) throw error;
      unavailableReason = toIntegrationRuntimeUnavailableReason(error);
    }
  }, { timeout: config.suiteSetupTimeoutMs });

  after(async () => { await runtime?.cleanup(); }, { timeout: config.suiteTeardownTimeoutMs });

  const scenario = (name, run) => test(name, { timeout: config.scenarioTimeoutMs }, (t) => runScenario(t, run));

  scenario('an unknown album is imported by its ID, and an album page request picks the earliest official edition', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    const response = await submit(ana.client, draft({ releaseGroupId: musicBrainz.album.groupId }));
    assert.equal(response.response.status, 201, response.payload.error?.message);
    const [row] = await requestRows(pool);
    assert.equal(row.request_state, 'needs_fetch');
    assert.equal(row.edition, musicBrainz.album.standard);
    assert.equal(row.musicbrainz_release_id, musicBrainz.album.standard);
    assert.equal(row.evidence.requestedReleaseGroupId, musicBrainz.album.groupId);
  });

  scenario('nothing is saved while MusicBrainz is down or does not have the album', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    const missing = await submit(ana.client, draft({ musicbrainzReleaseId: randomUUID() }));
    assert.equal(missing.response.status, 404);
    assert.equal(missing.payload.error.code, 'media_request_release_not_found');
    musicBrainz.down = true;
    const outage = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(outage.response.status, 503);
    assert.equal(outage.payload.error.code, 'media_request_metadata_unavailable');
    assert.deepEqual(await requestRows(pool), []);
  });

  scenario('a second person asking for another edition joins the first edition, and the first can cancel', async ({ createPerson, pool }) => {
    const [ana, ben] = [await createPerson('ana'), await createPerson('ben')];
    const first = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    const second = await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.deluxe }));
    assert.equal(second.payload.mediaRequest.linked, true);
    assert.equal(second.payload.mediaRequest.linkedMessage, undefined);
    const mine = await ben.client.requestJson(path);
    assert.equal(mine.payload.mediaRequests.length, 1);
    assert.doesNotMatch(JSON.stringify(mine.payload.mediaRequests), /"ana"/u);
    let rows = await requestRows(pool);
    assert.deepEqual(rows.map((row) => row.edition), [musicBrainz.album.standard, musicBrainz.album.standard]);
    assert.equal(rows[1].linked_request_id, rows[0].id);
    assert.equal(rows[1].evidence.requestedMusicbrainzReleaseId, musicBrainz.album.deluxe);

    const cancelled = await ana.client.requestJson(`${path}/${first.payload.mediaRequest.id}/cancel`, { csrf: true, json: {}, method: 'POST' });
    assert.equal(cancelled.response.status, 200, cancelled.payload.error?.message);
    rows = await requestRows(pool);
    assert.deepEqual(rows.map((row) => row.request_state), ['cancelled', 'needs_fetch']);
  });

  scenario('progress is shared, including after the first person cancels, and old finished downloads are ignored', async ({ createPerson, pool }) => {
    const [ana, ben] = [await createPerson('ana'), await createPerson('ben')];
    const first = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.deluxe }));
    const [row] = await requestRows(pool);
    const statusFor = async (person) => {
      const listing = await person.client.requestJson(path);
      assert.equal(listing.response.status, 200);
      return listing.payload.mediaRequests[0].fulfillmentStatus.code;
    };
    const old = await seedImportCandidateFixture({ queryable: pool, candidateOverrides: { status: 'applied',
      normalizedPayload: { discoveryScope: { metadataReleaseId: row.matched_metadata_release_id } } } });
    await pool.query("UPDATE import_candidates SET updated_at = NOW() - INTERVAL '1 day' WHERE id = $1", [old.id]);
    assert.equal(await statusFor(ben), 'queued');
    await seedImportCandidateFixture({ queryable: pool, candidateOverrides: { status: 'downloading', sourceResponseKey: 'shared-download',
      normalizedPayload: { discoveryScope: { metadataReleaseId: row.matched_metadata_release_id },
        requestOwnership: { metadataReleaseId: row.matched_metadata_release_id, sourceMediaRequestId: first.payload.mediaRequest.id } } } });
    assert.equal(await statusFor(ana), 'downloading');
    assert.equal(await statusFor(ben), 'downloading');
    await ana.client.requestJson(`${path}/${first.payload.mediaRequest.id}/cancel`, { csrf: true, json: {}, method: 'POST' });
    assert.equal(await statusFor(ana), 'cancelled');
    assert.equal(await statusFor(ben), 'downloading');
  });

  scenario('people asking at the same moment for different editions share one', async ({ createPerson, pool }) => {
    const people = [];
    for (const name of ['ana', 'ben', 'cat', 'dee']) people.push(await createPerson(name));
    const responses = await Promise.all(people.map((person, index) => submit(person.client,
      draft({ musicbrainzReleaseId: index % 2 ? musicBrainz.album.deluxe : musicBrainz.album.standard }))));
    assert.deepEqual(responses.map(({ response }) => response.status), [201, 201, 201, 201]);
    const rows = await requestRows(pool);
    assert.equal(rows.length, 4);
    assert.equal(new Set(rows.map((row) => row.matched_metadata_release_id)).size, 1);
    assert.equal(rows.filter((row) => row.linked_request_id === null).length, 1);
  });

  scenario('one person asking twice, even at once or for another edition, keeps one request', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    const both = await Promise.all([submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard })),
      submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }))]);
    assert.deepEqual(both.map(({ response }) => response.status).sort(), [200, 201]);
    const again = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.deluxe }));
    assert.equal(again.response.status, 200);
    assert.equal(again.payload.mediaRequest.alreadyRequested, true);
    assert.equal(again.payload.mediaRequest.linkedMessage, undefined);
    const rows = await requestRows(pool);
    assert.equal(rows.length, 1);
    assert.equal(again.payload.mediaRequest.id, rows[0].id);
    const audits = await pool.query("SELECT 1 FROM audit_events WHERE event_type = 'media_request_created'");
    assert.equal(audits.rows.length, 1);
  });

  scenario('a person who cancelled can ask again and rejoin the shared download', async ({ createPerson, pool }) => {
    const [ana, ben] = [await createPerson('ana'), await createPerson('ben')];
    await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    const joined = await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    await ben.client.requestJson(`${path}/${joined.payload.mediaRequest.id}/cancel`, { csrf: true, json: {}, method: 'POST' });
    const again = await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(again.response.status, 201, again.payload.error?.message);
    assert.equal(again.payload.mediaRequest.linked, true);
    const rows = await requestRows(pool);
    assert.deepEqual(rows.map((row) => row.request_state), ['needs_fetch', 'cancelled', 'needs_fetch']);
    assert.equal(rows[2].linked_request_id, rows[0].id);
  });

  scenario('any owned edition counts as in the library, and a lost album is fetched again on the same request', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    await importRelease(pool, musicBrainz.album.deluxe);
    await setLibraryStatus(pool, musicBrainz.album.deluxe, 'duplicate');
    const owned = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(owned.payload.mediaRequest.requestState, 'already_exists');
    let rows = await requestRows(pool);
    assert.equal(rows[0].edition, musicBrainz.album.deluxe);

    await pool.query('DELETE FROM library_release_reconciliations');
    const again = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(again.payload.mediaRequest.id, owned.payload.mediaRequest.id);
    rows = await requestRows(pool);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].request_state, 'needs_fetch');
    assert.equal(rows[0].edition, musicBrainz.album.standard);
  });

  scenario('an album wanted through a followed artist is joined at its edition, but a tracks-only choice is not', async ({ adminId, createPerson, pool }) => {
    const ana = await createPerson('ana');
    const deluxe = await importRelease(pool, musicBrainz.album.deluxe);
    const want = (evidence) => pool.query(`INSERT INTO library_wanted_releases (app_user_id, metadata_artist_id, metadata_release_group_id,
        metadata_release_id, wanted_status, expected_track_count, matched_track_count, missing_track_count, evidence)
      VALUES ($1, $2, $3, $4, 'missing', 1, 0, 1, $5)`, [adminId, deluxe.artist.id, deluxe.releaseGroup.id, deluxe.release.id, JSON.stringify(evidence)]);
    await want({ operatorTrackScope: { mode: 'tracks' } });
    const apart = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal((await requestRows(pool))[0].edition, musicBrainz.album.standard);
    await ana.client.requestJson(`${path}/${apart.payload.mediaRequest.id}/cancel`, { csrf: true, json: {}, method: 'POST' });
    await pool.query('DELETE FROM library_wanted_releases');
    await want({});
    await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    const rows = await requestRows(pool);
    assert.equal(rows[1].edition, musicBrainz.album.deluxe);
    assert.equal(rows[1].linked_request_id, null);
  });

  scenario('a tracks-only request for the album is not joined', async ({ createPerson, pool }) => {
    const [ana, ben] = [await createPerson('ana'), await createPerson('ben')];
    await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.deluxe }));
    await pool.query(`UPDATE media_requests SET evidence = evidence || '{"operatorArtistReconciliation":{"operatorTrackScope":{"mode":"tracks"}}}'`);
    const response = await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(response.payload.mediaRequest.linked, false);
    assert.equal((await requestRows(pool))[1].edition, musicBrainz.album.standard);
  });

  scenario('an admin request skips people who already have it', async ({ admin, createPerson, pool }) => {
    const people = [await createPerson('ana'), await createPerson('ben'), await createPerson('cat')];
    await submit(people[0].client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    const payload = draft({ musicbrainzReleaseId: musicBrainz.album.deluxe, requestedForUserIds: people.map(({ id }) => id) });
    const response = await submit(admin, payload);
    assert.equal(response.response.status, 201, response.payload.error?.message);
    assert.equal(response.payload.mediaRequest.fanOutMessage, 'Request created for 2 users (1 additional target). 1 already had this request.');
    const rows = await requestRows(pool);
    assert.deepEqual(new Set(rows.map((row) => row.requested_for_user_id)), new Set(people.map(({ id }) => id)));
    assert.equal(rows.length, 3);
    assert.ok(rows.slice(1).every((row) => row.linked_request_id === rows[0].id));
    const repeated = await submit(admin, payload);
    assert.equal(repeated.response.status, 200);
    assert.equal(repeated.payload.mediaRequest.fanOutMessage, 'Everyone selected already had this request.');
    assert.equal((await requestRows(pool)).length, 3);
  });

  scenario('asking again repairs a stuck request and one attached to the wrong album', async ({ createPerson, pool }) => {
    const [ana, ben, cat] = [await createPerson('ana'), await createPerson('ben'), await createPerson('cat')];
    const wrong = await importRelease(pool, musicBrainz.other.standard);
    const stuck = await insertOldRequest(pool, ana, {});
    const misattached = await insertOldRequest(pool, ben, { mbid: musicBrainz.album.standard, matched: wrong });

    const other = await submit(cat.client, draft({ releaseTitle: 'Kind of Blue', musicbrainzReleaseId: musicBrainz.other.standard }));
    assert.equal(other.payload.mediaRequest.linked, false);

    const repairedAna = await submit(ana.client, draft({ releaseGroupId: musicBrainz.album.groupId }));
    const repairedBen = await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(repairedAna.payload.mediaRequest.id, stuck);
    assert.equal(repairedBen.payload.mediaRequest.id, misattached);
    const rows = await requestRows(pool);
    assert.equal(rows.length, 3);
    for (const id of [stuck, misattached]) {
      const row = rows.find((candidate) => candidate.id === id);
      assert.equal(row.edition, musicBrainz.album.standard);
      assert.equal(row.request_state, 'needs_fetch');
      assert.ok(row.evidence.repairedAt);
    }
    assert.equal(rows.find((row) => row.id === misattached).linked_request_id, stuck);
    const audits = await pool.query("SELECT 1 FROM audit_events WHERE event_type = 'media_request_repaired'");
    assert.equal(audits.rows.length, 2);
  });

  scenario('typed requests match only the exact title and otherwise need review once', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    await importRelease(pool, musicBrainz.other.standard);
    for (const status of [201, 200]) {
      const response = await submit(ana.client, draft());
      assert.equal(response.response.status, status);
      assert.equal(response.payload.mediaRequest.requestState, 'needs_review');
    }
    const [row, ...rest] = await requestRows(pool);
    assert.equal(rest.length, 0);
    assert.equal(row.matched_metadata_release_id, null);
  });

  scenario('an old request without an ID is judged by its title, and one with an ID by its album', async ({ createPerson, pool }) => {
    const [ana, ben, cat] = [await createPerson('ana'), await createPerson('ben'), await createPerson('cat')];
    const wrong = await importRelease(pool, musicBrainz.other.standard);
    await importRelease(pool, musicBrainz.album.standard);
    const deluxe = await importRelease(pool, musicBrainz.album.deluxe);
    const mistaken = await insertOldRequest(pool, ana, { matched: wrong });
    const sameAlbum = await insertOldRequest(pool, ben, { mbid: musicBrainz.album.standard, matched: deluxe });
    const joined = await submit(cat.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    const repaired = await submit(ana.client, draft({ releaseGroupId: musicBrainz.album.groupId }));
    const again = await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(joined.payload.mediaRequest.linkedRequestId, sameAlbum);
    assert.equal(repaired.payload.mediaRequest.id, mistaken);
    assert.equal(again.payload.mediaRequest.id, sameAlbum);
    const rows = await requestRows(pool);
    assert.deepEqual(rows.map((row) => row.edition), Array(3).fill(musicBrainz.album.deluxe));
  });

  scenario('a waiting request becomes owned when another edition arrives and the person asks again', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    const first = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    await importRelease(pool, musicBrainz.album.deluxe);
    await setLibraryStatus(pool, musicBrainz.album.deluxe, 'complete');
    const again = await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(again.payload.mediaRequest.id, first.payload.mediaRequest.id);
    assert.equal(again.payload.mediaRequest.requestState, 'already_exists');
    assert.equal((await requestRows(pool))[0].edition, musicBrainz.album.deluxe);
  });

  scenario('typed requests can be left and asked for again, and one person can ask for several tracks', async ({ createPerson, pool }) => {
    const [ana, ben] = [await createPerson('ana'), await createPerson('ben')];
    await submit(ana.client, draft());
    const joined = await submit(ben.client, draft());
    assert.equal(joined.payload.mediaRequest.linked, true);
    await ben.client.requestJson(`${path}/${joined.payload.mediaRequest.id}/cancel`, { csrf: true, json: {}, method: 'POST' });
    const again = await submit(ben.client, draft());
    assert.equal(again.response.status, 201, again.payload.error?.message);
    assert.equal(again.payload.mediaRequest.linked, true);

    await submit(ana.client, draft({ releaseTitle: 'Kind of Blue', musicbrainzReleaseId: musicBrainz.other.standard }));
    const tracks = [];
    for (const trackTitle of ['So What', 'All Blues']) {
      tracks.push(await submit(ben.client, draft({ requestKind: 'track', releaseTitle: 'Kind of Blue', trackTitle })));
    }
    assert.deepEqual(tracks.map(({ response }) => response.status), [201, 201]);
    assert.deepEqual(tracks.map(({ payload }) => payload.mediaRequest.linked), [true, false]);
    assert.equal((await requestRows(pool)).length, 6);
  });

  scenario('an album is not searched or downloaded again while its download is active, and new requests are searched first', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    await submit(ana.client, draft({ releaseTitle: 'Kind of Blue', musicbrainzReleaseId: musicBrainz.other.standard }));
    const [blue, kindOfBlue] = (await requestRows(pool)).map((row) => row.matched_metadata_release_id);
    const getPoolFn = () => pool;
    await createLibraryDiscoveryRequestService({ getPoolFn }).reconcileDiscoveryRequests();
    await pool.query(`UPDATE library_discovery_requests SET evidence = evidence || '{"strategy":"eligible_now"}' WHERE metadata_release_id = $1`, [kindOfBlue]);
    await pool.query(`UPDATE library_discovery_requests SET evidence = evidence || '{"lastSearchId":"first-search"}' WHERE metadata_release_id = $1`, [blue]);
    const scope = { discoveryScope: { metadataReleaseId: blue } };
    const active = await seedImportCandidateFixture({ queryable: pool, candidateOverrides: { status: 'downloading',
      sourceResponseKey: 'first', sourceSearchId: 'first-search', normalizedPayload: scope } });
    const second = await seedImportCandidateFixture({ queryable: pool, candidateOverrides: { status: 'pending',
      sourceResponseKey: 'second', sourceSearchId: 'second-search', normalizedPayload: scope } });
    const candidates = createImportCandidateService({ pool, slskdService: {} });
    await assert.rejects(candidates.selectImportCandidate({ importCandidateId: second.id }), { code: 'music_queue_candidate_already_active' });

    const store = createLibraryDiscoveryRequestStore({ getPoolFn });
    const claim = async (queryable) => (await store.claimNextReadyAutomaticDiscoveryRequest({ queryable,
      dispatchedAt: new Date(Date.now() + 1000).toISOString(), nextSearchAfter: new Date(Date.now() + 60_000).toISOString() }))?.metadataReleaseId;
    const claimOrder = async () => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        return [await claim(client), await claim(client)];
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    };
    assert.deepEqual(await claimOrder(), [kindOfBlue, undefined]);
    await pool.query("UPDATE import_candidates SET status = 'failed' WHERE id = $1", [active.id]);
    assert.deepEqual(await claimOrder(), [blue, kindOfBlue]);
  });

  scenario('albums downloading at the same time are all followed until they finish', async ({ pool }) => {
    const runs = createImportCandidateExecutionRunStore({ getPoolFn: () => pool });
    const seed = (key) => seedImportCandidateFixture({ queryable: pool, candidateOverrides: { status: 'selected', sourceResponseKey: key, sourceSearchId: key } });
    const [first, finished, newest] = [await seed('first'), await seed('finished'), await seed('newest')];
    const startRun = async (...candidates) => {
      const run = await runs.createOperationRun({ requestedCandidateCount: candidates.length, status: 'completed' });
      await initializeImportExecutionRunItems(run.id, candidates.map((candidate, index) => ({ importCandidateId: candidate.id,
        itemStatus: 'queued', planningSnapshot: {}, position: index + 1, statusMessage: 'Queued' })), pool);
      return run.id;
    };
    const olderRunId = await startRun(first, finished);
    const newestRunId = await startRun(newest);
    await pool.query("UPDATE import_candidates SET status = CASE WHEN id = $1 THEN 'applied' ELSE 'downloading' END", [finished.id]);
    assert.deepEqual(await runs.listRestoredExecutionRuns({ excludeRunId: newestRunId }),
      { runIds: [olderRunId], candidateIdsByRun: { [olderRunId]: [first.id] } });
    await pool.query("UPDATE import_candidates SET status = 'applied' WHERE id = $1", [first.id]);
    assert.deepEqual((await runs.listRestoredExecutionRuns({ excludeRunId: newestRunId })).runIds, []);
  });

  scenario('an automatic choice that could not start yet waits its turn, unless the album arrived or nobody wants it', async ({ createPerson, pool }) => {
    const ana = await createPerson('ana');
    await submit(ana.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    await submit(ana.client, draft({ releaseTitle: 'Kind of Blue', musicbrainzReleaseId: musicBrainz.other.standard }));
    const [{ id: requestId, matched_metadata_release_id: blue }, { matched_metadata_release_id: kindOfBlue }] = await requestRows(pool);
    const seed = (key, status, payload) => seedImportCandidateFixture({ queryable: pool, candidateOverrides: { status,
      sourceResponseKey: key, sourceSearchId: key, normalizedPayload: payload } });
    const choose = async (key, metadataReleaseId, { age = '1 minute', reason = DEFAULT_AUTO_SELECTION_REASON, ...payload } = {}) => {
      const candidate = await seed(key, 'selected', { discoveryScope: { metadataReleaseId }, ...payload });
      await pool.query(`INSERT INTO import_candidate_events (import_candidate_id, event_type, previous_status, new_status, reason, occurred_at)
        VALUES ($1, 'import_candidate_selected', 'pending', 'selected', $2, clock_timestamp() - $3::interval)`, [candidate.id, reason, age]);
      return candidate.id;
    };
    const waiting = async () => (await findWaitingAutomaticDownload(pool))?.importCandidateId ?? null;
    await choose('picked-by-admin', kindOfBlue, { reason: 'Picked by hand' });
    await choose('being-started-now', kindOfBlue, { age: '0 seconds' });
    assert.equal(await waiting(), null);

    const first = await choose('first', blue, { requestOwnership: { sourceMediaRequestId: requestId } });
    const later = await choose('later', kindOfBlue);
    assert.deepEqual(await findWaitingAutomaticDownload(pool), { importCandidateId: first, sourceSearchId: 'first' });

    const other = await seed('other', 'downloading', { discoveryScope: { metadataReleaseId: blue } });
    for (const status of ['downloading', 'import_pending', 'applied']) {
      await pool.query('UPDATE import_candidates SET status = $2, updated_at = NOW() WHERE id = $1', [other.id, status]);
      assert.equal(await waiting(), later, status);
    }
    await pool.query("UPDATE import_candidates SET updated_at = NOW() - INTERVAL '1 day' WHERE id = $1", [other.id]);
    assert.equal(await waiting(), first, 'an album that arrived long ago and is wanted again');
    await setLibraryStatus(pool, musicBrainz.album.standard, 'complete');
    assert.equal(await waiting(), later, 'an album already in the library');
    await pool.query('DELETE FROM library_release_reconciliations');

    await pool.query('UPDATE media_requests SET matched_metadata_release_id = $2 WHERE id = $1', [requestId, kindOfBlue]);
    assert.equal(await waiting(), later, 'a repaired request that means another album');
    const ben = await createPerson('ben');
    await submit(ben.client, draft({ musicbrainzReleaseId: musicBrainz.album.standard }));
    assert.equal(await waiting(), first, 'someone else wants it');

    const runs = createImportCandidateExecutionRunStore({ getPoolFn: () => pool });
    await runs.createOperationRun({ requestedCandidateCount: 1, status: 'pending', summary: { executionMode: 'download_enqueue', selectedCandidateId: first } });
    assert.equal(await waiting(), later, 'a start that was already tried');
    await pool.query("UPDATE media_requests SET request_state = 'cancelled'");
    assert.equal(await waiting(), null, 'cancelled');
  });
});
