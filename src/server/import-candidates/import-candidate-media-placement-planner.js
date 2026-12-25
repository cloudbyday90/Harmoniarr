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

import { posix as path } from 'node:path';

function normalizePathSegment(value) {
  return typeof value === 'string' ? value.trim().replaceAll('\\', '/').replaceAll('//', '/') : '';
}

/** Every album goes to the one shared music folder, whoever asked for it. */
export function createImportCandidateMediaPlacementPlanner() {
  function planCandidateLibraryPlacement({ musicRoot, relativeFolderPath }) {
    const relativeSegments = normalizePathSegment(relativeFolderPath).split('/').filter(Boolean);

    return {
      previewFolderPath: path.join(musicRoot, ...(relativeSegments.length ? relativeSegments : ['unmapped-candidate'])),
      reusePolicy: {
        alternateFormatPolicy: 'explicit_lossy_derivative_only',
        crossVolumeFallback: 'operator_visible_copy_required',
        duplicateLosslessPolicy: 'allow_canonical_primary_copy',
        sameVolumeLinkMode: 'prefer_hardlink',
      },
      rootFolderPolicy: 'single_root',
      userRootPath: musicRoot,
    };
  }

  return {
    planCandidateLibraryPlacement,
  };
}
