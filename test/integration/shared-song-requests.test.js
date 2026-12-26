/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, suite, test } from 'node:test';
import { createApp } from '../../src/server/app.js';
import { getPool } from '../../src/server/database.js';
import { createImportCandidateReleaseRecheckStore } from '../../src/server/import-candidates/import-candidate-release-recheck-store.js';
import { hasCurrentSafeAddParticipants } from '../../src/server/import-candidates/import-candidate-release-safe-add-preparation-service.js';
import { MUSIC_QUEUE_RECOVERY_DISCOVERY_SOURCE } from '../../src/server/import-candidates/music-queue-recovery-policy.js';
import { createLibraryDiscoveryQualityContextService } from '../../src/server/library/library-discovery-quality-context-service.js';
import { createLibraryDiscoveryRequestService } from '../../src/server/library/library-discovery-request-service.js';
import { createLibraryDiscoveryRequestStore } from '../../src/server/library/library-discovery-request-store.js';
import { createLibraryDiscoveryRunStore } from '../../src/server/library/library-discovery-run-store.js';
import { createLibraryDiscoverySearchAuthorityStore } from '../../src/server/library/library-discovery-search-authority-store.js';
import { createLibrarySongPresenceStore } from '../../src/server/library/library-song-presence-store.js';
import { createLibraryWantedReleaseService } from '../../src/server/library/library-wanted-release-service.js';
import { createOperationQueueHandlers } from '../../src/server/operation-queue-handlers.js';
import { createOperationQueueStore } from '../../src/server/operation-queue-store.js';
import { hashPassword } from '../../src/server/security.js';
import { defaultOperatorArtistMonitoringPolicy } from '../../src/server/metadata/operator-artist-monitoring-policy.js';
import { createOperatorArtistSaveService } from '../../src/server/metadata/operator-artist-save-service.js';
import { createOperatorTrackScopeVerificationService } from '../../src/server/metadata/operator-track-scope-verification-service.js';
import { withIntegrationApp } from '../../testing/integration/app-runtime.js';
import { loginWithPassword } from '../../testing/integration/auth-helpers.js';
import { executeOperatorReconciliationFixtureRun } from '../../testing/integration/operator-reconciliation-execution-fixture.js';
import { seedOperatorReconciliationLifetimeRun } from '../../testing/integration/operator-reconciliation-lifetime-fixture.js';
import { resolveIntegrationTestRuntimeConfig } from '../../testing/integration/runtime-config.js';
import { createPostgresIntegrationRuntime } from '../../testing/postgres-integration-runtime.js';

const config = resolveIntegrationTestRuntimeConfig();
let postgres;

/** One album with three songs, and two people who can each choose one of them. */
async function seedSongs() {
  const { metadata, run, user: alice, other: bob } = await seedOperatorReconciliationLifetimeRun();
  const pool = getPool();
  // Nobody follows the artist or has a check waiting until they choose a song.
  await pool.query("UPDATE operation_runs SET status='cancelled' WHERE id=$1", [run.id]);
  await pool.query('UPDATE operator_artist_monitoring SET is_monitored=FALSE');
  const addRecording = async title => (await pool.query(`INSERT INTO metadata_recordings(source_provider,source_recording_id,musicbrainz_recording_id,title)
    VALUES('musicbrainz',$1::text,$1::uuid,$2) RETURNING id,musicbrainz_recording_id AS mbid`, [randomUUID(), title])).rows[0];
  const addSong = async (mediumId, position, title, recording) => ({ position, title, recording,
    id: (await pool.query(`INSERT INTO metadata_tracks(metadata_medium_id,metadata_recording_id,position,title,length_ms)
      VALUES($1,$2,$3,$4,2000) RETURNING id`, [mediumId, recording.id, position, title])).rows[0].id });
  const first = (await pool.query(`SELECT tracks.id,tracks.title,tracks.position,recordings.id AS recording_id,recordings.musicbrainz_recording_id AS mbid
    FROM metadata_tracks tracks JOIN metadata_recordings recordings ON recordings.id=tracks.metadata_recording_id WHERE tracks.id=$1`, [metadata.metadataTrackId])).rows[0];
  const songs = [{ id: first.id, title: first.title, position: first.position, recording: { id: first.recording_id, mbid: first.mbid } }];
  for (const [index, title] of ['Second song', 'Third song'].entries()) {
    songs.push(await addSong(metadata.metadataMediumId, index + 2, title, await addRecording(title)));
  }
  await pool.query('UPDATE metadata_releases SET track_count=3 WHERE id=$1', [metadata.metadataReleaseId]);
  const rootId = (await pool.query("INSERT INTO library_roots(name,path,canonical_path) VALUES('Music','/music','/music') RETURNING id")).rows[0].id;
  const saves = createOperatorArtistSaveService({ getOperatorArtistProjection: async () => null, startMetadataArtistRefresh: async () => ({ accepted: true }) });
  const wanted = createLibraryWantedReleaseService({ assertMaintenanceWriteAllowed: async () => {} });
  const discovery = createLibraryDiscoveryRequestService();
  const revisions = new Map([[alice.id, 1]]); let lastClaim;
  const count = async table => (await pool.query(`SELECT COUNT(*)::int AS count FROM ${table}`)).rows[0].count;

  return { addSong, alice, bob, metadata, pool, songs,
    /** Saves this person's pick for the album: one or more songs, 'album' for all of it, or null for nothing. */
    async choose(person, pick) {
      const revision = revisions.get(person.id) ?? 0; const picked = pick === 'album' || !pick ? [] : [pick].flat();
      const saved = await saves.saveOperatorArtist({ appUserId: person.id, metadataArtistId: metadata.metadataArtistId,
        expectedSnapshotRevision: revision, draft: {
          monitoring: { ...defaultOperatorArtistMonitoringPolicy, isMonitored: true, monitoredReleaseGroupTypes: ['album'],
            ...(pick === 'album' ? { releaseScope: 'current_and_future', wantedAutomationMode: 'current_and_future_matching' }
              : { releaseScope: 'track_only', wantedAutomationMode: 'manual_only', selectionSourceMode: 'policy_plus_overrides' }) },
          releaseGroupSelections: [], trackOverrides: picked.map(song => ({ metadataReleaseGroupId: metadata.metadataReleaseGroupId,
            metadataReleaseId: metadata.metadataReleaseId, recordingMbid: song.recording.mbid, mediumPosition: 1,
            trackPosition: song.position, isDesired: true, remapStatus: 'resolved' })) } });
      revisions.set(person.id, revision + 1);
      await executeOperatorReconciliationFixtureRun(saved.reconciliation.run);
    },
    /** What a library scan records for a file it recognises. */
    async addToLibrary(song, { matchStatus = 'matched', releaseId = metadata.metadataReleaseId } = {}) {
      const name = `${randomUUID()}.flac`;
      const fileId = (await pool.query(`INSERT INTO library_files(library_root_id,canonical_path,relative_path,filename,extension,size_bytes)
        VALUES($1,$2,$3,$3,'flac',1) RETURNING id`, [rootId, `/music/${name}`, name])).rows[0].id;
      await pool.query(`INSERT INTO library_file_matches(library_file_id,metadata_release_group_id,metadata_release_id,metadata_track_id,
        metadata_recording_id,match_status,confidence,matched_by) VALUES($1,$2,$3,$4,$5,$6,'high','test')`,
      [fileId, metadata.metadataReleaseGroupId, releaseId, song.id, song.recording.id, matchStatus]);
      return fileId;
    },
    /** What a library scan records once every song of the album is there. */
    async completeAlbum() {
      for (const song of songs) await this.addToLibrary(song);
      await pool.query(`INSERT INTO library_release_reconciliations(metadata_artist_id,metadata_release_group_id,metadata_release_id,
        reconciliation_status,expected_track_count,matched_track_count,missing_track_count,matched_file_count,duplicate_track_count)
        VALUES($1,$2,$3,'complete',3,3,0,3,0)`, [metadata.metadataArtistId, metadata.metadataReleaseGroupId, metadata.metadataReleaseId]);
    },
    removeFromLibrary: fileId => pool.query("UPDATE library_files SET deleted_at=NOW() WHERE id=$1", [fileId]),
    async recheck() { await wanted.reconcileWantedReleases(); await discovery.reconcileDiscoveryRequests(); },
    async state() {
      const requests = (await pool.query('SELECT requested_for_user_id,request_state FROM media_requests')).rows;
      const of = person => requests.filter(row => row.requested_for_user_id === person.id).map(row => row.request_state);
      return { alice: of(alice), bob: of(bob), searches: await count('library_discovery_requests'), wanted: await count('library_wanted_releases') };
    },
    /** Each request in the order it was made, as "what: state". */
    async picks(person) {
      return (await pool.query(`SELECT request_state AS state,evidence #> '{operatorArtistReconciliation,operatorTrackScope}' AS scope
        FROM media_requests WHERE requested_for_user_id=$1 ORDER BY created_at,id`, [person.id])).rows
        .map(row => `${row.scope?.mode === 'tracks' ? row.scope.tracks.map(track => track.title).join('+') : 'album'}: ${row.state}`);
    },
    search: async () => (await pool.query(`SELECT request_status AS status,search_attempt_count AS attempts,
      evidence #>> '{operatorTrackScope,tracks,0,title}' AS song FROM library_discovery_requests`)).rows,
    claimSearch: async () => createLibraryDiscoveryRequestStore().claimNextReadyAutomaticDiscoveryRequest({
      dispatchedAt: new Date(Date.now() + 60_000).toISOString(), nextSearchAfter: new Date(Date.now() + 120_000).toISOString() }),
    /** Claims the search and says what it looks for, and for whom. */
    async startSearch() {
      const claimed = await this.claimSearch();
      if (!claimed) return null;
      lastClaim = claimed;
      const context = await createLibraryDiscoveryQualityContextService().resolveSharedDiscoveryQualityContext(claimed);
      const titles = (context.operatorTrackScopes ?? []).filter(entry => entry.scope.mode === 'tracks').flatMap(entry => entry.scope.tracks.map(track => track.title));
      return { looksFor: titles.length > 0 ? titles : 'album', people: claimed.operatorLinks.map(link => link.appUserId),
        requestedFor: claimed.evidence.sourceRequestedForUserId };
    },
    cancelRequests: person => pool.query("UPDATE media_requests SET request_state='cancelled' WHERE requested_for_user_id=$1", [person.id]),
    /** Leaves the claimed search waiting for answers, as when the provider is still collecting them. */
    waitForAnswers: () => createLibraryDiscoverySearchAuthorityStore().deferContinuation({ claimedRequest: lastClaim, nextSearchAfter: new Date().toISOString() }),
    /** After a failed download, the next search is saved for later and for the same people. */
    async planNextSearch(...people) {
      const ids = (await pool.query('SELECT id FROM library_wanted_releases WHERE app_user_id=ANY($1::uuid[])', [people.map(person => person.id)])).rows.map(row => row.id);
      const nextSearchAfter = new Date(Date.now() + 7_200_000).toISOString();
      await createLibraryDiscoveryRunStore().createOperationRun({ status: 'pending', nextAttemptAt: nextSearchAfter, triggeredByUserId: null,
        triggerSource: MUSIC_QUEUE_RECOVERY_DISCOVERY_SOURCE, summary: { musicQueueRecovery: { metadataReleaseId: metadata.metadataReleaseId } } });
      return { isStillAllowed: async () => hasCurrentSafeAddParticipants(
        await createImportCandidateReleaseRecheckStore().readParticipantPolicies({ wantedReleaseIds: ids }), ids) };
    },
    /** A download that is still running for what these people want. */
    async startDownload(...people) {
      const wantedOf = async person => (await pool.query('SELECT id FROM library_wanted_releases WHERE app_user_id=$1', [person.id])).rows[0].id;
      const ids = []; for (const person of people) ids.push(await wantedOf(person));
      const readPeople = () => createImportCandidateReleaseRecheckStore().readParticipantPolicies({ wantedReleaseIds: ids });
      const metadataReleaseId = metadata.metadataReleaseId;
      const request = (await pool.query(`SELECT id FROM media_requests WHERE requested_for_user_id=$1 AND request_state='needs_fetch'
        ORDER BY created_at DESC,id DESC LIMIT 1`, [people[0].id])).rows[0];
      const evidence = { sourceMediaRequestId: request?.id, sourceRequestedForUserId: people[0].id };
      const musicQueue = await createLibraryDiscoveryQualityContextService().resolveSharedDiscoveryQualityContext({ metadataReleaseId, evidence,
        operatorLinks: (await readPeople()).filter(link => ids.includes(link.wantedReleaseId)) });
      const normalizedPayload = { discoveryScope: { metadataReleaseId }, musicQueue, ...(request ? { requestOwnership: { ...evidence, metadataReleaseId } } : {}) };
      const id = (await pool.query(`INSERT INTO import_candidates(source_provider,source_search_id,source_response_key,username,folder_path,status,raw_payload,normalized_payload,discovered_at)
        VALUES('slskd',$1,$1,'peer','folder','downloading','{}',$2::jsonb,NOW()) RETURNING id`, [randomUUID(), JSON.stringify(normalizedPayload)])).rows[0].id;
      const picked = new Map((musicQueue.operatorTrackScopes ?? []).filter(entry => entry.scope.mode === 'tracks')
        .flatMap(entry => entry.scope.tracks).map(track => [track.metadataTrackId, track]));
      const files = [...picked.values()].map(track => ({ id: randomUUID(), filename: `0${track.trackPosition} ${track.title}.flac`, folderPath: 'folder',
        extension: 'flac', sizeBytes: 1, lengthSeconds: track.lengthMs / 1000, isLocked: false }));
      return { finish: () => pool.query("UPDATE import_candidates SET status='applied' WHERE id=$1", [id]),
        /** The import is refused when it is no longer for the people, or the songs, it was downloaded for. */
        async canImport() {
          if (!hasCurrentSafeAddParticipants(await readPeople(), ids)) return false;
          try { await createOperatorTrackScopeVerificationService().assertCandidateCurrent({ id, normalizedPayload, files }); return true; }
          catch (error) { if (error.code === 'operator_track_scope_verification_required') return false; throw error; }
        } };
    },
    events: async type => (await pool.query('SELECT COUNT(*)::int AS count FROM media_request_events WHERE event_type=$1', [type])).rows[0].count,
  };
}

suite('One song, one download, whoever asks', () => {
  before(async () => { postgres = await createPostgresIntegrationRuntime({ config, env: {} }); }, { timeout: config.suiteSetupTimeoutMs });
  after(async () => { await postgres?.cleanup(); }, { timeout: config.suiteTeardownTimeoutMs });
  const scenario = (name, run) => test(name, { timeout: config.scenarioTimeoutMs }, async () => { let application; return withIntegrationApp({ config,
    createAppFn: options => { application = createApp(options); return application; },
    withPostgresIntegrationRuntimeFn: ({ run: work, phaseObserver }) => postgres.runIsolatedDatabase(work, { phaseObserver }),
    run: async ({ client }) => run(await seedSongs(), client, application) }); });

  scenario('a song that is already in the library is never searched for', async c => {
    await c.addToLibrary(c.songs[0]);
    await c.choose(c.bob, c.songs[0]);
    assert.deepEqual(await c.state(), { alice: [], bob: ['already_exists'], searches: 0, wanted: 0 });
    await c.recheck(); await c.recheck();
    assert.deepEqual(await c.state(), { alice: [], bob: ['already_exists'], searches: 0, wanted: 0 });
    assert.equal(await c.events('operator_track_source_retired'), 0, 'Checking again changes nothing');
  });

  scenario('two people asking for one song share a search, and both are done when it arrives', async c => {
    await c.choose(c.alice, c.songs[0]); await c.choose(c.bob, c.songs[0]); await c.recheck();
    assert.deepEqual(await c.state(), { alice: ['needs_fetch'], bob: ['needs_fetch'], searches: 1, wanted: 2 });
    const fileId = await c.addToLibrary(c.songs[0]); await c.recheck();
    const done = { alice: ['already_exists'], bob: ['already_exists'], searches: 0, wanted: 0 };
    assert.deepEqual(await c.state(), done);
    await c.recheck();
    assert.equal(await c.events('operator_track_source_retired'), 2);

    await c.removeFromLibrary(fileId); await c.recheck();
    assert.deepEqual(await c.state(), { alice: ['needs_fetch'], bob: ['needs_fetch'], searches: 1, wanted: 2 });
    await c.recheck();
    assert.equal(await c.events('operator_track_source_reopened'), 2);
    await c.addToLibrary(c.songs[0]); await c.recheck();
    assert.deepEqual(await c.state(), done);
  });

  scenario('another song, or an unsure match, does not count as the song', async c => {
    await c.addToLibrary(c.songs[1]); await c.addToLibrary(c.songs[0], { matchStatus: 'ambiguous' });
    await c.choose(c.bob, c.songs[0]); await c.recheck();
    assert.deepEqual(await c.state(), { alice: [], bob: ['needs_fetch'], searches: 1, wanted: 1 });
  });

  scenario('the same recording counts from another edition of the album, but not from another place on this one', async c => {
    const repeated = await c.addSong(c.metadata.metadataMediumId, 4, 'First song again', c.songs[0].recording);
    const presence = createLibrarySongPresenceStore();
    const present = () => presence.listSongsInLibrary({ metadataTrackIds: [c.songs[0].id] });
    await c.addToLibrary(repeated);
    assert.deepEqual(await present(), []);
    const deluxeId = (await c.pool.query(`INSERT INTO metadata_releases(metadata_release_group_id,source_provider,source_release_id,musicbrainz_release_id,title,status)
      VALUES($1,'musicbrainz',$2::text,$2::uuid,'Deluxe','Official') RETURNING id`, [c.metadata.metadataReleaseGroupId, randomUUID()])).rows[0].id;
    const mediumId = (await c.pool.query('INSERT INTO metadata_media(metadata_release_id,position,track_count) VALUES($1,1,1) RETURNING id', [deluxeId])).rows[0].id;
    await c.addToLibrary(await c.addSong(mediumId, 1, 'First song (deluxe)', c.songs[0].recording), { releaseId: deluxeId });
    assert.deepEqual(await present(), [c.songs[0].id]);
  });

  scenario('the running app makes a request for a chosen song, and for a followed album that has songs', async (c, client, application) => {
    const owner = c.alice; const password = 'Chosen-song-password-42!';
    await c.pool.query('UPDATE app_users SET password_hash=$2 WHERE id=$1', [owner.id, await hashPassword(password)]);
    assert.equal((await loginWithPassword(client, { password, username: 'reconciliation-owner' })).response.status, 200);
    const choose = async (expectedSnapshotRevision, draft) => {
      const { response, payload } = await client.requestJson(`/api/v1/metadata/artists/${c.metadata.metadataArtistId}/operator`, {
        csrf: true, method: 'PUT', json: { expectedSnapshotRevision, releaseGroupSelections: [], trackOverrides: [], ...draft } });
      assert.equal(response.status, 200, JSON.stringify(payload));
      // The queue only runs in the started server, so hand its work to the app's own worker here.
      const operationType = 'operator_artist_reconciliation';
      const run = await createOperationQueueStore().claimNextRunnableRun({ operationTypes: [operationType] });
      const { completion } = await createOperationQueueHandlers({ metadataModule: application.metadataModule })[operationType]({ run });
      await completion;
      const finished = (await c.pool.query('SELECT status,error_message FROM operation_runs WHERE id=$1', [run.id])).rows[0];
      assert.equal(finished.status, 'completed', finished.error_message);
      return (await c.pool.query('SELECT request_state,evidence FROM media_requests WHERE requested_for_user_id=$1', [owner.id])).rows;
    };
    const monitoring = { ...defaultOperatorArtistMonitoringPolicy, isMonitored: true, monitoredReleaseGroupTypes: ['album'] };
    const song = c.songs[0];
    const [request, ...others] = await choose(1, { monitoring: { ...monitoring, releaseScope: 'track_only', selectionSourceMode: 'policy_plus_overrides', wantedAutomationMode: 'manual_only' },
      trackOverrides: [{ metadataReleaseGroupId: c.metadata.metadataReleaseGroupId, metadataReleaseId: c.metadata.metadataReleaseId,
        recordingMbid: song.recording.mbid, mediumPosition: 1, trackPosition: song.position, isDesired: true, remapStatus: 'resolved' }] });
    assert.equal(others.length, 0);
    assert.deepEqual(request?.evidence.operatorArtistReconciliation.operatorTrackScope.tracks.map(track => track.title), [song.title]);

    await c.pool.query('DELETE FROM media_requests'); await c.pool.query('DELETE FROM library_discovery_requests');
    const albums = await choose(2, { monitoring });
    assert.deepEqual(albums.map(row => row.request_state), ['needs_fetch']);
  });

  scenario('switching to another song drops the first one, and leaves other people alone', async c => {
    const [first, second] = c.songs;
    await c.choose(c.alice, first); await c.choose(c.bob, first); await c.recheck();
    await c.choose(c.alice, second); await c.recheck();
    assert.deepEqual(await c.picks(c.alice), [`${first.title}: cancelled`, `${second.title}: needs_fetch`]);
    assert.deepEqual(await c.picks(c.bob), [`${first.title}: needs_fetch`]);
    assert.equal(await c.events('cancelled'), 1);
    await c.choose(c.alice, second); await c.recheck();
    assert.equal((await c.picks(c.alice)).length, 2, 'Saving the same pick again changes nothing');
    await c.choose(c.alice, first);
    assert.deepEqual(await c.picks(c.alice), [`${first.title}: cancelled`, `${second.title}: cancelled`, `${first.title}: needs_fetch`]);
  });

  scenario('a song that already arrived stays, and the next pick is searched for', async c => {
    const [first, second] = c.songs;
    await c.choose(c.alice, first); await c.addToLibrary(first); await c.recheck();
    await c.choose(c.alice, second); await c.recheck();
    assert.deepEqual(await c.picks(c.alice), [`${first.title}: already_exists`, `${second.title}: needs_fetch`]);
    assert.deepEqual((await c.search()).map(row => row.song), [second.title]);
    await c.choose(c.alice, first); await c.recheck();
    assert.deepEqual(await c.picks(c.alice), [`${first.title}: already_exists`, `${second.title}: cancelled`]);
    assert.deepEqual(await c.search(), []);
  });

  scenario('switching from a song to the whole album, or to nothing, drops the song', async c => {
    const [song] = c.songs;
    await c.choose(c.alice, song); await c.recheck();
    await c.choose(c.alice, 'album'); await c.recheck();
    assert.deepEqual(await c.picks(c.alice), [`${song.title}: cancelled`, 'album: needs_fetch']);
    assert.deepEqual((await c.search()).map(row => row.song), [null]);

    await c.choose(c.bob, c.songs[1]); await c.choose(c.bob, null);
    assert.deepEqual(await c.picks(c.bob), [`${c.songs[1].title}: cancelled`]);
  });

  scenario('a song nobody could find does not use up the search for the next pick', async c => {
    const [first, second] = c.songs;
    await c.choose(c.alice, first); await c.recheck();
    await c.pool.query("UPDATE library_discovery_requests SET request_status='blocked',blocked_reason='search_attempts_exhausted',search_attempt_count=99,last_search_at=NOW()");
    await c.choose(c.alice, second); await c.recheck();
    assert.deepEqual(await c.search(), [{ status: 'ready', attempts: 0, song: second.title }]);
  });

  scenario('a download still running for the old song does not hold up the new one', async c => {
    const [first, second] = c.songs;
    await c.choose(c.alice, first); await c.recheck();
    const wanted = (await c.pool.query("SELECT id,evidence->'operatorTrackScope' AS scope FROM library_wanted_releases")).rows[0];
    await c.pool.query(`INSERT INTO import_candidates(source_provider,source_search_id,source_response_key,username,folder_path,status,raw_payload,normalized_payload,discovered_at)
      VALUES('slskd','switch','switch','peer','folder','downloading','{}',$1::jsonb,NOW())`, [JSON.stringify({
      discoveryScope: { metadataReleaseId: c.metadata.metadataReleaseId },
      musicQueue: { operatorTrackScopes: [{ wantedReleaseId: wanted.id, scope: wanted.scope }] } })]);
    assert.equal(await c.claimSearch(), null, 'One download at a time for the same song');
    await c.choose(c.alice, second); await c.recheck();
    assert.equal((await c.claimSearch())?.evidence.operatorTrackScope.tracks[0].title, second.title);
  });

  for (const order of ['album first', 'song first']) {
    scenario(`an album and one song from it share the album search (${order})`, async c => {
      const [song] = c.songs; const album = () => c.choose(c.alice, 'album'); const pick = () => c.choose(c.bob, song);
      for (const ask of order === 'album first' ? [album, pick] : [pick, album]) { await ask(); await c.recheck(); }
      assert.deepEqual(await c.startSearch(), { looksFor: 'album', people: [c.alice.id], requestedFor: c.alice.id });
      await c.addToLibrary(song); await c.recheck();
      assert.deepEqual(await c.picks(c.bob), [`${song.title}: already_exists`]);
      assert.deepEqual(await c.picks(c.alice), ['album: needs_fetch']);
    });
  }

  scenario('songs that need review do not hold up somebody else waiting for the album', async c => {
    await c.choose(c.bob, [c.songs[0], c.songs[1]]); await c.choose(c.alice, 'album'); await c.recheck();
    assert.deepEqual(await c.startSearch(), { looksFor: 'album', people: [c.alice.id], requestedFor: c.alice.id });
  });

  scenario('when nobody wants the album any more, the song gets a search of its own', async c => {
    const [song] = c.songs;
    await c.choose(c.alice, 'album'); await c.choose(c.bob, song); await c.recheck();
    await c.pool.query("UPDATE library_discovery_requests SET request_status='blocked',blocked_reason='search_attempts_exhausted',search_attempt_count=99,last_search_at=NOW()");
    await c.pool.query("UPDATE media_requests SET request_state='cancelled' WHERE requested_for_user_id=$1", [c.alice.id]);
    await c.choose(c.alice, null); await c.recheck();
    assert.deepEqual(await c.search(), [{ status: 'ready', attempts: 0, song: song.title }]);
    assert.deepEqual(await c.startSearch(), { looksFor: [song.title], people: [c.bob.id], requestedFor: c.bob.id });
  });

  scenario('picking a song while the album downloads does not stop the album from being imported', async c => {
    await c.choose(c.alice, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice);
    assert.equal(await download.canImport(), true);
    await c.choose(c.bob, c.songs[0]); await c.recheck();
    assert.equal(await download.canImport(), true);
  });

  scenario('a song that is already downloading finishes first, and then the album is searched for', async c => {
    const [song] = c.songs;
    await c.choose(c.bob, song); await c.recheck();
    const download = await c.startDownload(c.bob);
    await c.choose(c.alice, 'album'); await c.recheck();
    assert.equal(await download.canImport(), true);
    assert.equal(await c.startSearch(), null, 'One download at a time');
    await download.finish(); await c.addToLibrary(song); await c.recheck();
    assert.deepEqual(await c.startSearch(), { looksFor: 'album', people: [c.alice.id], requestedFor: c.alice.id });
  });

  scenario('someone who asks for an album that is already downloading does not stop it from being imported', async c => {
    await c.choose(c.alice, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice);
    await c.choose(c.bob, 'album'); await c.recheck(); await c.recheck();
    assert.equal(await download.canImport(), true);
    assert.equal(await c.startSearch(), null, 'One download at a time');
    await download.finish();
    await c.completeAlbum(); await c.recheck();
    const { searches, wanted } = await c.state();
    assert.deepEqual({ searches, wanted }, { searches: 0, wanted: 0 }, 'Nobody is still waiting');
  });

  scenario('when that download brings nothing, the next search is for both people', async c => {
    await c.choose(c.alice, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice);
    await c.choose(c.bob, 'album'); await c.recheck();
    await download.finish(); await c.recheck();
    assert.deepEqual((await c.startSearch()).people.sort(), [c.alice.id, c.bob.id].sort());
  });

  for (const [what, index] of [['the same song', 0], ['another song from that album', 1]]) {
    scenario(`someone who picks ${what} while a song downloads does not stop it from being imported`, async c => {
      const [song] = c.songs; const wanted = c.songs[index];
      await c.choose(c.alice, song); await c.recheck();
      const download = await c.startDownload(c.alice);
      await c.choose(c.bob, wanted); await c.recheck();
      assert.equal(await download.canImport(), true);
      await download.finish(); await c.addToLibrary(song); await c.recheck();
      assert.deepEqual(await c.picks(c.alice), [`${song.title}: already_exists`]);
      if (index === 0) assert.deepEqual(await c.picks(c.bob), [`${song.title}: already_exists`]);
      else assert.deepEqual(await c.startSearch(), { looksFor: [wanted.title], people: [c.bob.id], requestedFor: c.bob.id });
    });
  }

  scenario('someone who asks while the search is still running is not mixed into its download', async c => {
    await c.choose(c.alice, 'album'); await c.recheck();
    assert.deepEqual((await c.startSearch()).people, [c.alice.id]);
    await c.waitForAnswers();
    await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice); await c.recheck();
    assert.equal(await download.canImport(), true);
  });

  scenario('someone who asks before a planned second search does not cancel it', async c => {
    await c.choose(c.alice, 'album'); await c.recheck();
    const plan = await c.planNextSearch(c.alice);
    await c.choose(c.bob, 'album'); await c.recheck();
    assert.equal(await plan.isStillAllowed(), true);
  });

  scenario('people who were already waiting together stay together during the download', async c => {
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.pool.query(`DELETE FROM library_discovery_request_wanted_release_links links USING library_wanted_releases wanted
      WHERE wanted.id=links.wanted_release_id AND wanted.app_user_id=$1`, [c.bob.id]);
    assert.equal(await download.canImport(), false);
    await c.recheck();
    assert.equal(await download.canImport(), true);
  });

  scenario('someone who leaves while the album downloads does not stop it from being imported', async c => {
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.cancelRequests(c.alice); await c.choose(c.alice, null); await c.recheck(); await c.recheck();
    assert.equal(await download.canImport(), true);
    await download.finish(); await c.completeAlbum(); await c.recheck();
    const { searches, wanted } = await c.state();
    assert.deepEqual({ searches, wanted }, { searches: 0, wanted: 0 }, 'Nobody is still waiting');
  });

  scenario('when that download brings nothing, the next search is only for the person who stayed', async c => {
    await c.pool.query("UPDATE metadata_releases SET release_date='2020-01-01'");
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.cancelRequests(c.alice); await c.choose(c.alice, null); await c.recheck();
    await download.finish(); await c.recheck();
    assert.deepEqual((await c.startSearch()).people, [c.bob.id]);
    assert.equal((await c.state()).wanted, 1);
  });

  scenario('a download goes on for a latecomer when the person it was started for leaves', async c => {
    await c.choose(c.alice, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice);
    await c.choose(c.bob, 'album'); await c.recheck();
    await c.cancelRequests(c.alice); await c.choose(c.alice, null); await c.recheck();
    assert.equal(await download.canImport(), true);
  });

  scenario('a download that nobody wants any more is not imported', async c => {
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.choose(c.alice, null); await c.recheck(); await c.choose(c.bob, null); await c.recheck();
    assert.equal(await download.canImport(), false);
    assert.equal((await c.state()).wanted, 0);
  });

  scenario('a download is not imported for somebody whose account was disabled', async c => {
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.pool.query('UPDATE app_users SET is_disabled=TRUE WHERE id=$1', [c.alice.id]); await c.recheck();
    assert.equal(await download.canImport(), false);
  });

  scenario('someone who switches from the album to a song while it downloads does not stop it', async c => {
    const [song] = c.songs;
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.cancelRequests(c.alice); await c.choose(c.alice, song); await c.recheck();
    assert.equal(await download.canImport(), true);
    await download.finish(); await c.addToLibrary(song); await c.recheck();
    assert.equal((await c.picks(c.alice)).at(-1), `${song.title}: already_exists`);
  });

  scenario('someone who leaves while the search is still running does not stop its download', async c => {
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    assert.equal((await c.startSearch()).people.length, 2);
    await c.waitForAnswers();
    await c.choose(c.alice, null); await c.recheck();
    assert.equal((await c.state()).wanted, 2, 'Both are still part of this attempt');
    const download = await c.startDownload(c.alice, c.bob); await c.recheck();
    assert.equal(await download.canImport(), true);
  });

  scenario('someone who leaves before a planned second search does not cancel it', async c => {
    await c.choose(c.alice, 'album'); await c.choose(c.bob, 'album'); await c.recheck();
    const plan = await c.planNextSearch(c.alice, c.bob);
    await c.choose(c.alice, null); await c.recheck();
    assert.equal(await plan.isStillAllowed(), true);
  });

  for (const [what, index] of [['the same song', 0], ['different songs from one album', 1]]) {
    scenario(`when two people are waiting for ${what} and one leaves, the download still arrives for the other`, async c => {
      const [song] = c.songs; const other = c.songs[index];
      await c.choose(c.alice, song); await c.choose(c.bob, other); await c.recheck();
      const download = await c.startDownload(c.alice, c.bob);
      assert.equal(await download.canImport(), true);
      await c.choose(c.alice, null); assert.equal(await download.canImport(), true, 'Before the next check of what is wanted');
      await c.recheck();
      assert.equal(await download.canImport(), true);
      assert.deepEqual(await c.picks(c.alice), [`${song.title}: cancelled`]);
      await download.finish(); await c.addToLibrary(other); await c.recheck();
      assert.deepEqual(await c.picks(c.bob), [`${other.title}: already_exists`]);
      assert.equal((await c.state()).wanted, 0);
      assert.deepEqual(await c.picks(c.alice), [`${song.title}: cancelled`]);
    });
  }

  scenario('a song download goes on for a latecomer who picked the same song when the first person leaves', async c => {
    const [song] = c.songs;
    await c.choose(c.alice, song); await c.recheck();
    const download = await c.startDownload(c.alice);
    await c.choose(c.bob, song); await c.recheck();
    await c.choose(c.alice, null); await c.recheck();
    assert.equal(await download.canImport(), true);
    await download.finish(); await c.addToLibrary(song); await c.recheck();
    assert.deepEqual(await c.picks(c.bob), [`${song.title}: already_exists`]);
  });

  scenario('a song download that nobody wants any more does not hold up another song', async c => {
    const [first, second] = c.songs;
    await c.choose(c.alice, first); await c.recheck();
    const download = await c.startDownload(c.alice);
    await c.choose(c.bob, second); await c.recheck();
    await c.choose(c.alice, null); await c.recheck();
    assert.equal(await download.canImport(), false);
    assert.deepEqual(await c.startSearch(), { looksFor: [second.title], people: [c.bob.id], requestedFor: c.bob.id });
  });

  scenario('someone who switches songs while a shared song downloads gets the new one searched for afterwards', async c => {
    const [first, second] = c.songs;
    await c.choose(c.alice, first); await c.choose(c.bob, first); await c.recheck();
    const download = await c.startDownload(c.alice, c.bob);
    await c.choose(c.alice, second); await c.recheck();
    assert.equal(await download.canImport(), true);
    await download.finish(); await c.addToLibrary(first); await c.recheck();
    assert.deepEqual(await c.startSearch(), { looksFor: [second.title], people: [c.alice.id], requestedFor: c.alice.id });
  });
  scenario('a song typed into the request form is found by its title on that album', async c => {
    const presence = createLibrarySongPresenceStore();
    const has = trackTitle => presence.hasSongTitle({ metadataReleaseId: c.metadata.metadataReleaseId, trackTitle });
    assert.equal(await has('Second song'), false);
    const fileId = await c.addToLibrary(c.songs[1]);
    assert.equal(await has('  second SONG '), true);
    assert.equal(await has('Third song'), false);
    await c.removeFromLibrary(fileId);
    assert.equal(await has('Second song'), false);
  });
});
