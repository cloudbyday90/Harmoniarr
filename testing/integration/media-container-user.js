/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 * This program is free software: licensed under GPL-3.0-or-later.
 * See LICENSE for details.
 */

/** A Linux bind mount keeps its owner, so the container must be that user. Docker Desktop maps owners itself. */
export function mediaContainerUserArguments({ platform = process.platform, getuid = process.getuid, getgid = process.getgid } = {}) {
  return platform === 'linux' ? ['--user', `${getuid()}:${getgid()}`] : [];
}
