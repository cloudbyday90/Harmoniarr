/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkGhcrPackagePublication } from '../../scripts/check-ghcr-package-publication.js';

const workflowPath = new URL('../../.github/workflows/container-image-maintenance.yml', import.meta.url);
const versionsPath = '/users/example-owner/packages/container/example%2Fimage/versions';

/** Mocked GitHub API. Anything but the expected reads fails the test, so nothing can be written. */
async function check(t, responses) {
  const directory = await mkdtemp(join(tmpdir(), 'harmoniarr-ghcr-publication-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const [outputPath, summaryPath] = [join(directory, 'output'), join(directory, 'summary')];
  await Promise.all([writeFile(outputPath, ''), writeFile(summaryPath, '')]);
  const requested = [];
  const fetchImpl = async (url, { headers, method, signal }) => {
    const { origin, pathname, searchParams } = new URL(url);
    assert.equal(origin, 'https://api.github.com');
    assert.equal(method, 'GET');
    assert.equal(headers.authorization, 'Bearer synthetic-token');
    assert.equal(searchParams.get('per_page'), '1');
    assert.ok(signal instanceof AbortSignal);
    assert.ok(Object.hasOwn(responses, pathname), `Unexpected request: ${pathname}`);
    requested.push(pathname);
    const { status = 200, body = [] } = responses[pathname];
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  let error = null;
  try {
    await checkGhcrPackagePublication({
      env: {
        GITHUB_OUTPUT: outputPath,
        GITHUB_REPOSITORY: 'example-owner/example-repository',
        GITHUB_STEP_SUMMARY: summaryPath,
        GITHUB_TOKEN: 'synthetic-token',
        HARMONIARR_GHCR_PACKAGE_NAME: 'example/image',
        HARMONIARR_GHCR_PACKAGE_OWNER: 'example-owner',
      },
      fetchImpl,
    });
  } catch (caught) {
    error = caught;
  }
  assert.doesNotMatch(error?.message ?? '', /synthetic-token/u);
  return { error, output: await readFile(outputPath, 'utf8'), requested, summary: await readFile(summaryPath, 'utf8') };
}

test('a readable package goes on to the unchanged cleanup without further questions', async (t) => {
  const { error, output, requested, summary } = await check(t, { [versionsPath]: { body: [{ id: 1 }] } });
  assert.equal(error, null);
  assert.equal(output, 'published=true\n');
  assert.deepEqual(requested, [versionsPath]);
  assert.equal(summary, '');
});

test('a missing package with no release and no tag is not published yet, so there is nothing to clean up', async (t) => {
  const { error, output, summary } = await check(t, {
    [versionsPath]: { status: 404, body: {} },
    '/repos/example-owner/example-repository/releases': {},
    '/repos/example-owner/example-repository/tags': {},
  });
  assert.equal(error, null);
  assert.equal(output, 'published=false\n');
  assert.match(summary, /has not been published yet/u);
});

for (const [name, releases, tags] of [['a release', [{ id: 1 }], []], ['a tag', [], [{ name: 'v0.1.0' }]]]) {
  test(`a missing package fails when ${name} says an image should exist`, async (t) => {
    const { error, output } = await check(t, {
      [versionsPath]: { status: 404, body: {} },
      '/repos/example-owner/example-repository/releases': { body: releases },
      '/repos/example-owner/example-repository/tags': { body: tags },
    });
    assert.match(error?.message ?? '', /example\/image .* not found.*release or tag.*package name.*Actions access/u);
    assert.equal(output, '');
  });
}

for (const status of [401, 403, 429, 500]) {
  test(`HTTP ${status} is a failure, never an unpublished package`, async (t) => {
    const { error, output } = await check(t, { [versionsPath]: { status, body: 'provider detail' } });
    assert.match(error?.message ?? '', new RegExp(`HTTP ${status}`, 'u'));
    assert.equal(output, '');
  });
}

test('an unreadable release list is a failure, never proof that nothing was published', async (t) => {
  const { error, output } = await check(t, {
    [versionsPath]: { status: 404, body: {} },
    '/repos/example-owner/example-repository/releases': { status: 404, body: {} },
    '/repos/example-owner/example-repository/tags': {},
  });
  assert.match(error?.message ?? '', /releases.*HTTP 404/u);
  assert.equal(output, '');
});

test('an unexpected answer is a failure', async (t) => {
  const { error, output } = await check(t, { [versionsPath]: { body: { versions: [] } } });
  assert.match(error?.message ?? '', /unexpected answer/u);
  assert.equal(output, '');
});

test('the workflow deletes only a confirmed package outside dry runs, with unchanged retention and permissions', async () => {
  const source = (await readFile(workflowPath, 'utf8')).replaceAll('\r\n', '\n');
  const job = source.split('  cleanup-ghcr-untagged:\n')[1].split('  cleanup-dockerhub:\n')[0];
  const step = (name) => job.split(`      - name: ${name}\n`)[1]?.split('      - name: ')[0] ?? '';
  const active = "github.event_name != 'workflow_dispatch' || !inputs.dry_run";

  assert.ok(step('Check GHCR package publication').includes(`if: \${{ ${active} }}`));
  assert.ok(step('Check GHCR package publication').includes('run: node scripts/check-ghcr-package-publication.js'));
  for (const name of ['Delete stale GHCR untagged versions', 'Publish GHCR cleanup summary']) {
    assert.ok(step(name).includes(`if: \${{ (${active}) && steps.package.outputs.published == 'true' }}`), name);
  }
  assert.ok(step('Delete stale GHCR untagged versions').includes(`min-versions-to-keep: \${{ github.event_name == 'workflow_dispatch' && inputs.ghcr_keep_untagged || '10' }}`));
  assert.ok(step('Delete stale GHCR untagged versions').includes("delete-only-untagged-versions: 'true'"));
  assert.ok(job.includes('    permissions:\n      contents: read\n      packages: write\n'));
  assert.ok(!job.includes('continue-on-error'));
});
