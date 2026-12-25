/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

const MAX_WORDS = 12;

// Hundreds of albums can share a title. Famous ones are reissued often, so the
// number of editions lifts them into the results MusicBrainz returns.
const BOOSTS = 'status:official primarytype:album^2 releases:[3 TO *]^4 releases:[10 TO *]^8';

export function quoteLucene(value) {
  return `"${value.replace(/([-+!(){}[\]^"~*?:\\/]|&&|\|\|)/g, '\\$1')}"`;
}

function isConnector(word) {
  return word.toLowerCase() === 'by';
}

/** Every word has to appear in the title or the artist, whichever way round they were typed. */
export function buildAlbumSearchQuery(text) {
  const words = text.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).slice(0, MAX_WORDS);
  if (words.length === 0) return `releasegroup:${quoteLucene(text)} ${BOOSTS}`;

  const onlyConnectors = words.every(isConnector);
  const clauses = words.map((word) => {
    const quoted = quoteLucene(word);
    const required = onlyConnectors || !isConnector(word) ? '+' : '';
    return `${required}(releasegroup:${quoted} OR artist:${quoted} OR artistname:${quoted})`;
  });
  return `${clauses.join(' ')} ${BOOSTS}`;
}

function normalize(value) {
  const text = String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
  // A title made of symbols only, such as "÷", has to stay comparable.
  return text.replace(/['’‘`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() || text;
}

function toWords(value) {
  return new Set(normalize(value).split(' ').filter(Boolean));
}

function hasSameWords(left, right) {
  return left.size === right.size && [...left].every((word) => right.has(word));
}

/** Exact matches first, then the albums with the most editions, then MusicBrainz's own order. */
export function rankAlbumSearchResults(text, albums) {
  const wanted = normalize(text);
  const wantedWords = toWords(text);
  const wantedWithoutConnectors = new Set([...wantedWords].filter((word) => !isConnector(word)));

  function isExact({ artistCredit, title }) {
    const words = toWords(`${title ?? ''} ${artistCredit ?? ''}`);
    return normalize(title) === wanted || normalize(artistCredit) === wanted
      || hasSameWords(words, wantedWords) || hasSameWords(words, wantedWithoutConnectors);
  }

  // Array.prototype.sort keeps the order of equal items.
  return albums
    .map((album) => ({ album, editions: album.editionCount ?? 0, exact: isExact(album) }))
    .sort((left, right) => Number(right.exact) - Number(left.exact) || right.editions - left.editions)
    .map(({ album }) => album);
}
