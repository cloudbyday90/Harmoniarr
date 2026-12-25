/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program. If not, see <https://www.gnu.org/licenses/>.
 */

function buildValidationError(fieldName, message) {
  return new Error(`${fieldName} ${message}`);
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function containsControlCharacters(value) {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0);
    return codePoint !== undefined && codePoint <= 0x1F;
  });
}

function normalizeRelativeRoot(value, fieldName) {
  if (typeof value !== 'string') {
    throw buildValidationError(fieldName, 'must be a string');
  }

  const normalized = value
    .trim()
    .replaceAll('\\', '/')
    .replace(/^\/+|\/+$/g, '');

  if (!normalized) {
    throw buildValidationError(fieldName, 'must not be empty');
  }

  const segments = normalized.split('/');

  if (segments.some((segment) => segment.length === 0)) {
    throw buildValidationError(fieldName, 'must not contain empty path segments');
  }

  if (segments.some((segment) => segment === '.' || segment === '..')) {
    throw buildValidationError(fieldName, 'must not contain dot traversal segments');
  }

  if (segments.some((segment) => /[<>:"\\|?*]/.test(segment) || containsControlCharacters(segment))) {
    throw buildValidationError(fieldName, 'contains unsupported path characters');
  }

  return segments.join('/');
}

function findDuplicateValues(values) {
  const duplicates = new Set();
  const seen = new Set();

  for (const value of values) {
    if (seen.has(value)) {
      duplicates.add(value);
      continue;
    }

    seen.add(value);
  }

  return [...duplicates].sort();
}

/** Personal folders are no longer used, but old settings and backups can still contain them. */
export function normalizeUserMusicRoots(value, { fieldName = 'paths.userMusicRoots' } = {}) {
  if (!Array.isArray(value)) {
    throw buildValidationError(fieldName, 'must be an array');
  }

  const normalizedEntries = value.map((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw buildValidationError(`${fieldName}[${index}]`, 'must be an object');
    }

    const userId = normalizeText(entry.userId);
    if (!userId) {
      throw buildValidationError(`${fieldName}[${index}].userId`, 'must be a non-empty string');
    }

    const relativeRoot = normalizeRelativeRoot(entry.relativeRoot, `${fieldName}[${index}].relativeRoot`);

    return {
      relativeRoot,
      userId,
    };
  });

  const duplicateUserIds = findDuplicateValues(normalizedEntries.map((entry) => entry.userId.toLowerCase()));
  if (duplicateUserIds.length > 0) {
    throw buildValidationError(fieldName, `contains duplicate userId values: ${duplicateUserIds.join(', ')}`);
  }

  const duplicateRoots = findDuplicateValues(normalizedEntries.map((entry) => entry.relativeRoot.toLowerCase()));
  if (duplicateRoots.length > 0) {
    throw buildValidationError(fieldName, `contains duplicate relativeRoot values: ${duplicateRoots.join(', ')}`);
  }

  return normalizedEntries;
}
