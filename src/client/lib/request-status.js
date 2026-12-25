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

/** Every label a person can see for something they asked for. */
const STATUSES = new Map([
  ['requested', { label: 'Requested', variant: 'info' }],
  ['downloading', { label: 'Downloading', variant: 'info' }],
  ['in_library', { label: 'In library', variant: 'success' }],
  ['needs_help', { label: 'Needs help', variant: 'warning' }],
  ['cancelled', { label: 'Cancelled', variant: 'muted' }],
]);

const CODE_BY_FULFILLMENT = new Map([
  ['queued', 'requested'],
  ['downloading', 'downloading'],
  ['import_pending', 'downloading'],
  ['fulfilled', 'in_library'],
  ['already_available', 'in_library'],
  ['under_review', 'needs_help'],
  ['failed', 'needs_help'],
]);

/**
 * Say where a request stands, from its state and its download progress.
 *
 * @param {object|null|undefined} request - Media request object from the API.
 * @returns {'requested' | 'downloading' | 'in_library' | 'needs_help' | 'cancelled'}
 */
export function getRequestStatusCode(request) {
  const requestState = request?.requestState;
  if (requestState === 'cancelled') return 'cancelled';
  if (requestState === 'already_exists') return 'in_library';

  const fulfillmentCode = request?.fulfillmentStatus?.code;
  // Reviewing a pasted link is one of its normal steps, not a problem.
  if (request?.requestKind === 'external_url' && fulfillmentCode === 'under_review') return 'requested';
  return CODE_BY_FULFILLMENT.get(fulfillmentCode)
    ?? (requestState === 'needs_review' || requestState === 'failed' ? 'needs_help' : 'requested');
}

/**
 * Describe a request for a status pill. A pasted link keeps the server's own
 * label, because its steps are not album steps.
 *
 * @param {object|null|undefined} request - Media request object from the API.
 * @returns {{ label: string, variant: string }}
 */
export function describeRequestStatus(request) {
  const status = STATUSES.get(getRequestStatusCode(request));
  const ownLabel = request?.requestKind === 'external_url' ? request.fulfillmentStatus?.label : null;
  return { label: ownLabel || status.label, variant: status.variant };
}

/**
 * Describe an album's status for its card.
 *
 * @param {string|null|undefined} status
 * @returns {{ label: string, variant: string } | null} `null` when the album can be requested.
 */
export function describeAlbumStatus(status) {
  return STATUSES.get(status) ?? null;
}

/**
 * Returns true when a request has an expected release date strictly in the
 * future, indicating it is a "pre-request" for an upcoming album.
 *
 * Only full YYYY-MM-DD dates are considered future-dated. Partial dates
 * (year-only or year-month) return false.
 *
 * @param {object} request - Media request object from the API.
 * @returns {boolean}
 */
export function isComingSoon(request) {
  const raw = request?.expectedReleaseDate ?? null;
  if (!raw || typeof raw !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const today = new Date();
  const todayStr = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');
  return raw > todayStr;
}

/**
 * Returns a formatted "Coming Soon" label showing the month and year of the
 * expected release date, or a generic label when precision is unavailable.
 *
 * @param {object} request - Media request object from the API.
 * @returns {string|null} Display label, or null when not a pre-request.
 */
export function getComingSoonLabel(request) {
  if (!isComingSoon(request)) return null;
  const raw = request.expectedReleaseDate;
  try {
    const date = new Date(`${raw}T00:00:00.000Z`);
    if (Number.isNaN(date.getTime())) return 'Coming soon';
    return `Coming ${date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', timeZone: 'UTC' })}`;
  } catch {
    return 'Coming soon';
  }
}
