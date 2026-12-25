/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { assignReleaseTracksToFiles } from '../../src/server/library/release-track-file-assignment.js';

function album(...discs) {
  return discs.flatMap((titles, disc) => titles.map((title, index) => ({
    discNumber: disc + 1, position: index + 1, title, trackId: `${disc + 1}-${index + 1}`,
  })));
}

function listed(...filenames) {
  return filenames.map((filename, index) => ({
    id: filename, filename, extension: filename.split('.').pop(), sourceFileIndex: index,
  }));
}

function assign(tracks, ...filenames) {
  const result = assignReleaseTracksToFiles({ files: listed(...filenames), orderedTracks: tracks });
  return result && Object.fromEntries([...result].map(([id, track]) => [id, track.trackId]));
}

const threeSongs = album(['Airbag', 'Paranoid Android', 'Exit Music (For a Film)']);

test('numbered and titled files go to their own songs in any listing order', () => {
  assert.deepEqual(assign(threeSongs, '03 Exit Music.flac', '01 Airbag.flac', '02 Paranoid Android.flac'), {
    '03 Exit Music.flac': '1-3', '01 Airbag.flac': '1-1', '02 Paranoid Android.flac': '1-2',
  });
});

test('artist, album and year shared by every file name do not hide the song', () => {
  assert.deepEqual(assign(threeSongs,
    'Radiohead - OK Computer (1997) - 02 - Paranoid Android.mp3',
    'Radiohead - OK Computer (1997) - 03 - Exit Music.mp3',
    'Radiohead - OK Computer (1997) - 01 - Airbag.mp3'), {
    'Radiohead - OK Computer (1997) - 02 - Paranoid Android.mp3': '1-2',
    'Radiohead - OK Computer (1997) - 03 - Exit Music.mp3': '1-3',
    'Radiohead - OK Computer (1997) - 01 - Airbag.mp3': '1-1',
  });
});

test('a title settles the song when the numbers follow another edition', () => {
  assert.deepEqual(assign(threeSongs, '01 Exit Music.flac', '02 Airbag.flac', '03 Paranoid Android.flac'), {
    '01 Exit Music.flac': '1-3', '02 Airbag.flac': '1-1', '03 Paranoid Android.flac': '1-2',
  });
});

test('a number alone settles the song when the names carry no title', () => {
  assert.deepEqual(assign(threeSongs, 'Track 03.flac', 'Track 01.flac', 'Track 02.flac'), {
    'Track 03.flac': '1-3', 'Track 01.flac': '1-1', 'Track 02.flac': '1-2',
  });
});

test('songs with the same title are told apart by their numbers', () => {
  assert.deepEqual(assign(album(['Interlude', 'Home', 'Interlude']),
    '03 Interlude.flac', '02 Home.flac', '01 Interlude.flac'), {
    '03 Interlude.flac': '1-3', '02 Home.flac': '1-2', '01 Interlude.flac': '1-1',
  });
});

test('titles that are or start with numbers are not mistaken for track numbers', () => {
  assert.deepEqual(assign(album(['Seven', '99 Problems', '1']), '03 1.flac', '02 99 Problems.flac', '01 Seven.flac'), {
    '03 1.flac': '1-3', '02 99 Problems.flac': '1-2', '01 Seven.flac': '1-1',
  });
});

test('titles outside the Latin alphabet are compared too', () => {
  assert.deepEqual(assign(album(['夜に駆ける', 'たぶん']), 'たぶん.flac', '夜に駆ける.flac'), {
    'たぶん.flac': '1-2', '夜に駆ける.flac': '1-1',
  });
});

test('discs are told apart by disc and track, joined or running numbers', () => {
  const twoDiscs = album(['Intro', 'Rain'], ['Intro', 'Sun']);
  assert.deepEqual(assign(twoDiscs, '2-01 Intro.flac', '2-02 Sun.flac', '1-02 Rain.flac', '1-01 Intro.flac'), {
    '2-01 Intro.flac': '2-1', '2-02 Sun.flac': '2-2', '1-02 Rain.flac': '1-2', '1-01 Intro.flac': '1-1',
  });
  assert.deepEqual(assign(twoDiscs, '201 Intro.flac', '202 Sun.flac', '102 Rain.flac', '101 Intro.flac'), {
    '201 Intro.flac': '2-1', '202 Sun.flac': '2-2', '102 Rain.flac': '1-2', '101 Intro.flac': '1-1',
  });
  assert.deepEqual(assign(twoDiscs, '03 Intro.flac', '04 Sun.flac', '02 Rain.flac', '01 Intro.flac'), {
    '03 Intro.flac': '2-1', '04 Sun.flac': '2-2', '02 Rain.flac': '1-2', '01 Intro.flac': '1-1',
  });
});

test('names that say nothing keep the listing order', () => {
  assert.deepEqual(assign(threeSongs, 'zz.flac', 'qq.flac', 'jj.flac'), {
    'zz.flac': '1-1', 'qq.flac': '1-2', 'jj.flac': '1-3',
  });
});

test('one unreadable name takes the song the others leave over', () => {
  assert.deepEqual(assign(threeSongs, 'zz.flac', '01 Airbag.flac', '02 Paranoid Android.flac'), {
    'zz.flac': '1-3', '01 Airbag.flac': '1-1', '02 Paranoid Android.flac': '1-2',
  });
});

test('other files are ignored and a different number of songs is not guessed', () => {
  assert.deepEqual(assign(album(['Airbag']), 'cover.jpg', '01 Airbag.flac'), { '01 Airbag.flac': '1-1' });
  assert.equal(assign(threeSongs, '01 Airbag.flac', '02 Paranoid Android.flac'), null);
  assert.equal(assign([], 'cover.jpg'), null);
});

test('a very long album is settled quickly', () => {
  const titles = Array.from({ length: 400 }, (_, index) => `Movement ${index} of the long evening suite ${index * 7}`);
  const started = performance.now();
  const result = assign(album(titles), ...titles.map((title, index) => `${index + 1} ${title}x.flac`).reverse());
  assert.equal(result['1 Movement 0 of the long evening suite 0x.flac'], '1-1');
  assert.ok(performance.now() - started < 5000);
});
