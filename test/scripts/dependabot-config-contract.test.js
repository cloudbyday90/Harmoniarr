/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const read = async (path) => (await readFile(new URL(`../../${path}`, import.meta.url), 'utf8')).replaceAll('\r\n', '\n');

test('Dependabot skips only the project\'s own image and still checks everything else', async () => {
  const [config, ...composeFiles] = await Promise.all(['.github/dependabot.yml', 'compose.yaml', 'compose.slskd-example.yaml'].map(read));
  const entries = config.split(/^ {2}- package-ecosystem: /mu).slice(1);
  assert.deepEqual(entries.map((entry) => entry.split('\n')[0]), ['"npm"', '"docker"', '"docker-compose"', '"github-actions"']);

  const ownImages = new Set(composeFiles.map((source) => /\$\{HARMONIARR_IMAGE:-ghcr\.io\/([^:}]+):/u.exec(source)?.[1]));
  assert.equal(ownImages.size, 1, 'The Compose files must share one default application image');
  const [ownImage] = ownImages;

  // A name without versions or update types ignores the whole image before Dependabot asks the registry for it.
  const ignored = entries.map((entry) => /^ {4}ignore:\n((?: {6}.*\n)*)/mu.exec(entry)?.[1] ?? '');
  assert.deepEqual(ignored, ['', '', `      - dependency-name: "${ownImage}"\n`, '']);
  assert.doesNotMatch(config, /auto-?merge/iu);
});
