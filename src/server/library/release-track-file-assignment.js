/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

import { sequenceMatchRatio } from './candidate-track-matcher.js';
import { normalizeMatchText } from './conventional-tag-matching.js';
import { isAudioFileExtension } from './library-file-type-policy.js';

// A right number outweighs a vague title, and a clear title outweighs a wrong number.
const NUMBER_SCORE = 0.5;
const CLEAR_TITLE_RATIO = 0.6;
// Titles left over after the clear cases are compared pair by pair, so very
// long lists from strangers fall back to their numbers instead.
const MAX_COMPARED_FILES = 60;

const isNumber = (token) => /^\d{1,3}$/u.test(token);

function readFilename(filename) {
  const base = String(filename ?? '').split(/[\\/]/u).pop().replace(/\.[^.]+$/u, '');
  const text = (normalizeMatchText(base) ?? '').replace(/\b(?:cd|disc|disk)\s*(\d{1,2})\b/gu, ' $1 ');
  return text.split(' ').filter(Boolean);
}

function findSharedTokens(tokenLists) {
  if (tokenLists.length < 2) return new Set();
  const [first, ...others] = tokenLists.map((tokens) => new Set(tokens));
  return new Set([...first].filter((token) => others.every((tokens) => tokens.has(token))));
}

function readNames(files, tracks) {
  const tokenLists = files.map((file) => readFilename(file.filename));
  const shared = findSharedTokens(tokenLists);
  const ownLists = tokenLists.map((tokens) => tokens.filter((token) => !shared.has(token)));
  const isMultiDisc = new Set(tracks.map((track) => track.discNumber)).size > 1;
  const findTrack = (disc, position) => tracks.findIndex((track) => track.discNumber === disc && track.position === position);
  const firstNumbers = ownLists.map((tokens) => Number(tokens.find(isNumber)));
  const runsAcrossDiscs = isMultiDisc && new Set(firstNumbers).size === files.length
    && firstNumbers.every((number) => number >= 1 && number <= files.length);

  function findNumberedTrack(tokens, at) {
    const number = Number(tokens[at]);
    if (runsAcrossDiscs) return { track: number - 1, length: 1 };
    if (!isMultiDisc) {
      const track = findTrack(tracks[0].discNumber, number);
      if (track >= 0) return { track, length: 1 };
    } else if (isNumber(tokens[at + 1] ?? '')) {
      const track = findTrack(number, Number(tokens[at + 1]));
      if (track >= 0) return { track, length: 2 };
    }
    return { track: findTrack(Math.floor(number / 100), number % 100), length: 1 };
  }

  return ownLists.map((own, index) => {
    const at = own.findIndex(isNumber);
    const numbered = at >= 0 ? findNumberedTrack(own, at) : { track: -1, length: 0 };
    const withoutNumber = at >= 0 ? own.toSpliced(at, numbered.length) : own;
    const all = tokenLists[index];
    const afterNumber = at >= 0 ? all.slice(all.indexOf(own[at]) + numbered.length) : all;
    return {
      numberedTrack: numbered.track,
      titles: [...new Set([withoutNumber, afterNumber, all].map((tokens) => tokens.join(' ')).filter(Boolean))],
    };
  });
}

function matchNamesToTracks(names, tracks) {
  const trackTitles = tracks.map((track) => normalizeMatchText(track.title) ?? '');
  const trackByName = new Map();
  const usedTracks = new Set();
  const claim = (name, track) => {
    trackByName.set(name, track);
    usedTracks.add(track);
  };
  const openNames = () => names.keys().filter((name) => !trackByName.has(name)).toArray();
  const similarity = (name, track) => (trackTitles[track]
    ? Math.max(0, ...names[name].titles.map((title) => sequenceMatchRatio(trackTitles[track], title))) : 0);

  // The exact title, when only one song and one file carry it.
  for (const [track, title] of trackTitles.entries()) {
    if (!title || trackTitles.indexOf(title) !== trackTitles.lastIndexOf(title)) continue;
    const named = openNames().filter((name) => names[name].titles.includes(title));
    if (named.length === 1) claim(named[0], track);
  }

  // The right number with a title that agrees.
  const numberedCounts = Map.groupBy(openNames(), (name) => names[name].numberedTrack);
  for (const [track, numbered] of numberedCounts) {
    if (track < 0 || usedTracks.has(track) || numbered.length !== 1) continue;
    if (similarity(numbered[0], track) >= CLEAR_TITLE_RATIO) claim(numbered[0], track);
  }

  // Whatever is left: the best mix of title and number first.
  const remaining = openNames();
  const compareTitles = remaining.length <= MAX_COMPARED_FILES;
  const pairs = remaining.flatMap((name) => trackTitles.flatMap((_, track) => {
    if (usedTracks.has(track)) return [];
    const isNumbered = names[name].numberedTrack === track;
    const ratio = compareTitles ? similarity(name, track) : 0;
    return isNumbered || ratio >= CLEAR_TITLE_RATIO
      ? [{ name, track, score: ratio + (isNumbered ? NUMBER_SCORE : 0) }] : [];
  }));
  pairs.sort((left, right) => right.score - left.score || left.track - right.track || left.name - right.name);
  for (const { name, track } of pairs) {
    if (!trackByName.has(name) && !usedTracks.has(track)) claim(name, track);
  }

  // Names that say nothing keep the order they were listed in.
  const openTracks = trackTitles.keys().filter((track) => !usedTracks.has(track)).toArray();
  for (const name of openNames()) claim(name, openTracks.shift());
  return trackByName;
}

/** The tracks of a release in playing order. */
export function buildOrderedReleaseTracks({ mediaRows, trackRows }) {
  return [...mediaRows]
    .sort((left, right) => left.position - right.position)
    .flatMap((medium) => trackRows
      .filter((track) => track.metadata_medium_id === medium.id)
      .sort((left, right) => left.position - right.position)
      .map((track) => ({
        discNumber: medium.position,
        mediumId: medium.id,
        position: track.position,
        title: track.title,
        trackId: track.id,
      })));
}

export function listReleaseAudioFiles(files) {
  return (files ?? [])
    .filter((file) => isAudioFileExtension(file.extension))
    .sort((left, right) => Number(left.sourceFileIndex ?? 0) - Number(right.sourceFileIndex ?? 0));
}

/**
 * Decide which song of a release each downloaded audio file is, by the number
 * and title in its name. Another person's computer may list files in any order,
 * so that order only settles names that say nothing.
 *
 * @returns {Map<string, object>|null} file id to track, or null unless the
 *   download has exactly one audio file per song.
 */
export function assignReleaseTracksToFiles({ files, orderedTracks }) {
  const audioFiles = listReleaseAudioFiles(files);
  if (orderedTracks.length === 0 || audioFiles.length !== orderedTracks.length) return null;
  const trackByName = matchNamesToTracks(readNames(audioFiles, orderedTracks), orderedTracks);
  return new Map(audioFiles.map((file, index) => [file.id, orderedTracks[trackByName.get(index)]]));
}
