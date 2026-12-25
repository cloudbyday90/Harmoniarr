import assert from 'node:assert/strict';
import test from 'node:test';
import { useSearchMusicWorkflow } from '../../src/client/composables/useSearchMusicWorkflow.js';

const artist = { id: 'artist-1', name: 'Radiohead' };
const album = { artistCredit: 'Radiohead', releaseGroup: { id: 'rg-1' }, releaseGroupId: 'rg-1', title: 'The Bends' };
const found = (...results) => ({ search: { results } });

function deferred() {
  let settle;
  const promise = new Promise((resolve, reject) => { settle = { reject, resolve }; });
  return { promise, ...settle };
}

test('a search asks once for artists and once for albums, and looks up their covers', async (t) => {
  const resolveArtworkFn = t.mock.fn(async () => {});
  const searchAlbums = t.mock.fn(async () => found(album));
  const searchArtists = t.mock.fn(async () => found(artist));
  const workflow = useSearchMusicWorkflow({ resolveArtworkFn, searchAlbums, searchArtists });

  const running = workflow.runMusicSearch('  radiohead  ');
  assert.equal(workflow.isMusicSearching.value, true);
  await running;

  assert.equal(searchArtists.mock.callCount(), 1);
  assert.equal(searchAlbums.mock.callCount(), 1);
  const { signal: artistSignal, ...artistOptions } = searchArtists.mock.calls[0].arguments[0];
  const { signal: albumSignal, ...albumOptions } = searchAlbums.mock.calls[0].arguments[0];
  assert.deepEqual(artistOptions, { limit: 10, query: 'radiohead' });
  assert.deepEqual(albumOptions, { limit: 24, query: 'radiohead' });
  assert.ok(artistSignal instanceof AbortSignal);
  assert.equal(artistSignal, albumSignal);

  assert.deepEqual(workflow.musicArtistResults.value, [artist]);
  assert.deepEqual(workflow.musicAlbumResults.value, [album]);
  assert.equal(workflow.hasMusicSearched.value, true);
  assert.equal(workflow.isMusicSearching.value, false);
  assert.equal(workflow.hasMusicResults.value, true);
  assert.equal(workflow.hasMissingResults.value, false);
  assert.deepEqual(resolveArtworkFn.mock.calls.map((call) => call.arguments[0]), [[
    { artworkRole: 'artist_thumbnail', ownerId: 'artist-1', ownerType: 'musicbrainz_artist' },
    { artworkRole: 'cover_front', ownerId: 'rg-1', ownerType: 'musicbrainz_release_group' },
  ]]);
});

test('an empty search asks nothing and goes back to the start', async (t) => {
  const searchAlbums = t.mock.fn(async () => found(album));
  const searchArtists = t.mock.fn(async () => found(artist));
  const workflow = useSearchMusicWorkflow({ searchAlbums, searchArtists });

  await workflow.runMusicSearch('radiohead');
  await workflow.runMusicSearch('   ');

  assert.equal(searchArtists.mock.callCount(), 1);
  assert.equal(searchAlbums.mock.callCount(), 1);
  assert.equal(workflow.hasMusicSearched.value, false);
  assert.equal(workflow.isMusicSearching.value, false);
  assert.equal(workflow.hasMusicResults.value, false);
});

for (const [name, failing, shown] of [
  ['albums stay when the artist search fails', 'searchArtists', 'musicAlbumResults'],
  ['artists stay when the album search fails', 'searchAlbums', 'musicArtistResults'],
]) {
  test(name, async () => {
    const workflow = useSearchMusicWorkflow({
      searchAlbums: async () => found(album),
      searchArtists: async () => found(artist),
      [failing]: async () => { throw new Error('busy'); },
    });

    await workflow.runMusicSearch('radiohead');

    assert.equal(workflow[shown].value.length, 1);
    assert.equal(workflow.hasMissingResults.value, true);
    assert.equal(workflow.musicSearchError.value, '');
    assert.equal(workflow.isMusicSearching.value, false);
  });
}

test('the error shows when both searches fail, and the next search clears it', async () => {
  let isBroken = true;
  const answer = (item) => async () => {
    if (isBroken) throw new Error('search exploded');
    return found(item);
  };
  const workflow = useSearchMusicWorkflow({ searchAlbums: answer(album), searchArtists: answer(artist) });

  await workflow.runMusicSearch('radiohead');
  assert.equal(workflow.musicSearchError.value, 'search exploded');
  assert.equal(workflow.hasMissingResults.value, false);
  assert.equal(workflow.hasMusicResults.value, false);
  assert.equal(workflow.isMusicSearching.value, false);

  isBroken = false;
  await workflow.runMusicSearch('radiohead');
  assert.equal(workflow.musicSearchError.value, '');
  assert.equal(workflow.hasMusicResults.value, true);
});

test('only the newest search may set results', async (t) => {
  const slow = deferred();
  const resolveArtworkFn = t.mock.fn(async () => {});
  const signals = [];
  const workflow = useSearchMusicWorkflow({
    resolveArtworkFn,
    searchAlbums: ({ query }) => (query === 'slow' ? slow.promise : Promise.resolve(found(album))),
    searchArtists: async ({ signal }) => {
      signals.push(signal);
      return found();
    },
  });

  const first = workflow.runMusicSearch('slow');
  await workflow.runMusicSearch('the bends');
  assert.deepEqual(signals.map((signal) => signal.aborted), [true, false]);

  slow.resolve(found({ ...album, title: 'Too late' }));
  await first;

  assert.deepEqual(workflow.musicAlbumResults.value, [album]);
  assert.equal(workflow.isMusicSearching.value, false);
  assert.equal(resolveArtworkFn.mock.callCount(), 1);
});

test('emptying the box stops a search that is still running', async () => {
  const slow = deferred();
  const workflow = useSearchMusicWorkflow({
    searchAlbums: () => slow.promise,
    searchArtists: async () => found(artist),
  });

  const running = workflow.runMusicSearch('slow');
  await workflow.runMusicSearch('');
  slow.reject(new Error('stopped'));
  await running;

  assert.equal(workflow.hasMusicSearched.value, false);
  assert.equal(workflow.isMusicSearching.value, false);
  assert.equal(workflow.musicSearchError.value, '');
  assert.equal(workflow.hasMusicResults.value, false);
});
