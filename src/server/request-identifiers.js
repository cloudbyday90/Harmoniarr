/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * Licensed under GPL-3.0-or-later. See LICENSE.
 */
const idPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
/** The standard empty UUID, which nothing in Harmoniarr or MusicBrainz has. */
const nobody = '00000000-0000-0000-0000-000000000000';

/**
 * Every name for one of our own IDs in an address, except matchId: the routes that take one check it against the release's
 * own matches and say what is wrong. Names and IDs that belong to slskd are not here either.
 */
export const harmoniarrIdNames = Object.freeze(['artistId', 'assetId', 'backupArtifactId', 'collectionItemId', 'decisionId',
  'importCandidateFileId', 'importCandidateId', 'intentId', 'lockId', 'mediaRequestId', 'metadataReleaseId',
  'refreshTokenId', 'releaseGroupId', 'releaseId', 'runId', 'userId', 'wantedReleaseId']);

export const isId = (value) => typeof value === 'string' && idPattern.test(value);

/**
 * PostgreSQL refuses to look for an ID that cannot exist, which used to end in "Unexpected server error".
 * Looking for the ID nothing has gives the route's own answer for something that does not exist.
 */
export function lookupId(value) {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return null;
  return isId(value) ? value : nobody;
}

/** Runs before each route's own sign-in check and limits, which still apply. */
export function replaceImpossibleIds(app) {
  for (const name of harmoniarrIdNames) {
    app.param(name, (request, _response, next, value) => {
      if (!isId(value)) request.params[name] = nobody;
      next();
    });
  }
}
