/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAlbumSearchQuery, rankAlbumSearchResults } from '../../src/server/metadata/musicbrainz-album-search-policy.js';

const boosts = 'status:official primarytype:album^2 releases:[3 TO *]^4 releases:[10 TO *]^8';
const word = (text) => `(releasegroup:"${text}" OR artist:"${text}" OR artistname:"${text}")`;
const album = (title, artistCredit, editionCount) => ({ title, artistCredit, editionCount });
const names = (albums) => albums.map(({ title, artistCredit }) => `${title} / ${artistCredit}`);

test('an album search needs every word in the title or the artist', () => {
  assert.equal(buildAlbumSearchQuery('the bends'), `+${word('the')} +${word('bends')} ${boosts}`);
});

test('"by" helps people, not the search, so it is not required', () => {
  assert.equal(buildAlbumSearchQuery('bends by radiohead'), `+${word('bends')} ${word('by')} +${word('radiohead')} ${boosts}`);
  assert.equal(buildAlbumSearchQuery('By'), `+${word('By')} ${boosts}`);
});

test('punctuation, operators and symbols cannot break the search', () => {
  assert.equal(buildAlbumSearchQuery('AC/DC - AND'), `+${word('AC\\/DC')} +${word('AND')} ${boosts}`);
  assert.equal(buildAlbumSearchQuery('P!nk "x'), `+${word('P\\!nk')} +${word('\\"x')} ${boosts}`);
  assert.equal(buildAlbumSearchQuery('÷'), `releasegroup:"÷" ${boosts}`);
});

test('only the first 12 words are used', () => {
  const words = Array.from({ length: 15 }, (_, index) => `w${index}`);
  assert.equal(buildAlbumSearchQuery(words.join(' ')), `${words.slice(0, 12).map((text) => `+${word(text)}`).join(' ')} ${boosts}`);
});

test('albums with the exact title come first, then the most editions', () => {
  const ranked = rankAlbumSearchResults('discovery', [
    album('Secret Discovery', 'Secret Discovery', 200),
    album('Discovery', 'Daft Punk', 25),
    album('Discovery', 'Mike Oldfield', 80),
    album('Discovery', 'Electric Light Orchestra', 138),
  ]);
  assert.deepEqual(names(ranked), ['Discovery / Electric Light Orchestra', 'Discovery / Mike Oldfield', 'Discovery / Daft Punk', 'Secret Discovery / Secret Discovery']);
});

test('title and artist can be typed together in any order', () => {
  const albums = [album('KID A MNESIA', 'Radiohead', 60), album('Kid A', 'Radiohead', 31)];
  for (const text of ['radiohead kid a', 'Kid A by Radiohead', 'kid a - radiohead']) {
    assert.equal(rankAlbumSearchResults(text, albums)[0].title, 'Kid A', text);
  }
});

test('an artist name lists that artist by most editions', () => {
  const ranked = rankAlbumSearchResults('Radiohead', [
    album('Strung Out on Radiohead', 'Vitamin String Quartet', 90), album('The Bends', 'Radiohead', 35),
    album('OK Computer', 'Radiohead', 39), album('Pablo Honey', 'Radiohead', 36),
  ]);
  assert.deepEqual(ranked.map(({ title }) => title), ['OK Computer', 'Pablo Honey', 'The Bends', 'Strung Out on Radiohead']);
});

test('accents, case and apostrophes do not matter, and equal albums keep their order', () => {
  assert.equal(rankAlbumSearchResults('beyonce', [album('Tribute', 'Someone', 9), album('BEYONCÉ', 'Beyoncé', 1)])[0].title, 'BEYONCÉ');
  assert.equal(rankAlbumSearchResults("dont look back", [album('Look Back', 'A', 9), album('Don’t Look Back', 'Boston', 1)])[0].artistCredit, 'Boston');
  const equal = [album('Home', 'First', 1), album('Home', 'Second', 1)];
  assert.deepEqual(names(rankAlbumSearchResults('home', equal)), ['Home / First', 'Home / Second']);
});

test('ranking leaves its input alone and copes with missing values', () => {
  const albums = [album(null, null, undefined), album('÷', 'Ed Sheeran', 20)];
  const before = [...albums];
  assert.equal(rankAlbumSearchResults('÷', albums)[0].title, '÷');
  assert.deepEqual(albums, before);
});
