/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import {
  assertSupplyChainWorkflowContract,
  parseChecksumManifest,
  splitAttestationSubjects,
  splitSubjects,
  verifyAttestedSubjects,
} from '../../scripts/attestation-subjects.js';

const workflowPath = new URL('../../.github/workflows/supply-chain.yml', import.meta.url);
const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const manifestOf = (names) => names.map((name) => `${sha256(name)}  ${name}\n`).join('');
const numberedNames = (count) => Array.from({ length: count }, (_, index) => `dist/server/file-${String(index).padStart(5, '0')}.js`);

/** What the pinned actions/attest does with a checksum file: first space, one flag character, silent skips and merges. */
function readAsAttestAction(source) {
  const subjects = [];
  for (const record of source.split('\n').filter(Boolean)) {
    const space = record.indexOf(' ');
    if (space === -1) continue;
    const rest = record.slice(space + 1);
    const name = rest.startsWith('*') || rest.startsWith(' ') ? rest.slice(1) : rest;
    const digest = record.slice(0, space);
    if (!subjects.some((subject) => subject.name === name && subject.digest.sha256 === digest)) subjects.push({ name, digest: { sha256: digest } });
  }
  return subjects;
}
const bundleOf = (subject) => JSON.stringify({
  dsseEnvelope: { payload: Buffer.from(JSON.stringify({ predicateType: 'https://slsa.dev/provenance/v1', subject })).toString('base64') },
});

async function createDist(t, names) {
  const cwd = await mkdtemp(join(tmpdir(), 'harmoniarr-attestation-subjects-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  await mkdir(join(cwd, 'dist'), { recursive: true });
  for (const name of names) {
    await mkdir(dirname(join(cwd, name)), { recursive: true });
    await writeFile(join(cwd, name), name);
  }
  await writeFile(join(cwd, 'dist.sha256'), manifestOf(names));
  await writeFile(join(cwd, 'output'), '');
  const split = (options = {}) => splitAttestationSubjects({
    cwd, env: { GITHUB_OUTPUT: join(cwd, 'output') }, manifestPath: 'dist.sha256', outputDirectory: 'subjects', root: 'dist', ...options,
  });
  return { cwd, split };
}

for (const [count, sizes] of [[1, [1]], [1024, [1024]], [1025, [1024, 1]], [2500, [1024, 1024, 452]]]) {
  test(`${count} subjects become batches of ${sizes.join(', ')} that together are the original manifest`, () => {
    const manifest = manifestOf(numberedNames(count));
    const batches = splitSubjects(parseChecksumManifest(manifest));
    assert.deepEqual(batches.map(({ length }) => length), sizes);
    assert.equal(batches.flat().map(({ line }) => `${line}\n`).join(''), manifest);
    assert.deepEqual(splitSubjects(parseChecksumManifest(manifest)), batches, 'The same manifest must always give the same batches');
  });
}

test('a batch also stays below the size the attest action accepts for one checksum file', () => {
  const names = Array.from({ length: 700 }, (_, index) => `dist/${'long-name-'.repeat(100)}${index}`);
  const batches = splitSubjects(parseChecksumManifest(manifestOf(names)));
  assert.ok(batches.length > 1);
  for (const batch of batches) assert.ok(Buffer.byteLength(batch.map(({ line }) => `${line}\n`).join('')) <= 512 * 1024);
  assert.deepEqual(batches.flat().map(({ name }) => name), names);
});

test('refuses an empty manifest', () => {
  for (const source of ['', '\n']) assert.throws(() => parseChecksumManifest(source), /no files to attest/u);
});

for (const [name, source, expected] of [
  ['a duplicate file', manifestOf(['dist/a.js', 'dist/a.js']), /line 2 repeats dist\/a\.js/u],
  ['a line the attest action would skip', `${manifestOf(['dist/a.js'])}dist/b.js\n`, /line 2 is not a sha256sum record/u],
  ['a blank line', `${manifestOf(['dist/a.js'])}\n${manifestOf(['dist/b.js'])}`, /line 2 is not a sha256sum record/u],
  ['a shortened digest', `${sha256('a').slice(1)}  dist/a.js\n`, /line 1 is not a sha256sum record/u],
  ['a name sha256sum had to escape', `\\${sha256('a')}  dist/a\\nb.js\n`, /line 1 is not a sha256sum record/u],
  ['a control character in a name', `${sha256('a')}  dist/a\rb.js\n`, /line 1 is not a sha256sum record/u],
  ['a cut-off last line', manifestOf(['dist/a.js']).trimEnd(), /does not end with a line break/u],
]) {
  test(`refuses ${name}`, () => {
    assert.throws(() => parseChecksumManifest(source), expected);
  });
}

test('writes the batches, names them for the workflow and keeps unusual file names intact', async (t) => {
  const names = ['dist/ leading space.js', 'dist/-dash.js', 'dist/a  two spaces.js', 'dist/ünï-音楽.js', "dist/it's $HOME `x`.js", 'dist/sub/.hidden'];
  const { cwd, split } = await createDist(t, names);
  const result = await split({ maxSubjects: 4 });
  assert.deepEqual(result, { batches: 2, subjects: names.length });
  assert.equal(await readFile(join(cwd, 'output'), 'utf8'), 'batch-1=subjects/batch-1.sha256\nbatch-2=subjects/batch-2.sha256\n');
  const files = await Promise.all([1, 2].map((number) => readFile(join(cwd, `subjects/batch-${number}.sha256`), 'utf8')));
  assert.equal(files.join(''), manifestOf(names));
  assert.deepEqual(files.flatMap(readAsAttestAction), names.map((name) => ({ name, digest: { sha256: sha256(name) } })));
});

test('refuses more batches than the workflow attests, before writing any', async (t) => {
  const { cwd, split } = await createDist(t, numberedNames(7));
  await assert.rejects(split({ maxSubjects: 2 }), /7 files need 4 attestation batches, but the workflow has 3/u);
  assert.equal(await readFile(join(cwd, 'output'), 'utf8'), '');
  await assert.rejects(readFile(join(cwd, 'subjects/batch-1.sha256')), { code: 'ENOENT' });
});

for (const [name, change, expected] of [
  ['changed', (cwd) => writeFile(join(cwd, 'dist/b.js'), 'other'), /dist\/b\.js changed after the manifest was made/u],
  ['missing', (cwd) => unlink(join(cwd, 'dist/b.js')), /dist\/b\.js is in the manifest but was not built/u],
  ['unlisted', (cwd) => writeFile(join(cwd, 'dist/c.js'), 'dist/c.js'), /dist\/c\.js was built but is not in the manifest/u],
]) {
  test(`refuses a ${name} built file`, async (t) => {
    const { cwd, split } = await createDist(t, ['dist/a.js', 'dist/b.js']);
    await change(cwd);
    await assert.rejects(split(), expected);
  });
}

test('refuses a link among the built files, which the manifest cannot cover', async (t) => {
  const { cwd, split } = await createDist(t, ['dist/a.js']);
  await mkdir(join(cwd, 'elsewhere'));
  await symlink(join(cwd, 'elsewhere'), join(cwd, 'dist/link'), 'junction');
  await assert.rejects(split(), /dist\/link is not a regular file/u);
});

test('accepts attestations only when they cover every manifest entry exactly once', () => {
  const manifest = parseChecksumManifest(manifestOf(numberedNames(5)));
  const subjects = manifest.map(({ digest, name }) => ({ name, digest: { sha256: digest } }));
  const verify = (...groups) => verifyAttestedSubjects({ manifest, bundles: groups.map(bundleOf) });

  assert.equal(verify(subjects.slice(0, 3), subjects.slice(3)), 5);
  assert.throws(() => verify(subjects.slice(0, 3)), /2 files have no attestation, starting with dist\/server\/file-00003\.js/u);
  assert.throws(() => verify(subjects.slice(0, 3), subjects.slice(2)), /file-00002\.js is attested more than once/u);
  assert.throws(() => verify(subjects, [{ name: 'dist/extra.js', digest: { sha256: sha256('x') } }]), /dist\/extra\.js is attested but not in the manifest/u);
  assert.throws(() => verify([{ ...subjects[0], digest: { sha256: sha256('x') } }, ...subjects.slice(1)]), /file-00000\.js is attested with another digest/u);
  assert.throws(() => verify(), /5 files have no attestation/u);
  assert.throws(() => verifyAttestedSubjects({ manifest, bundles: ['{"dsseEnvelope":{}}'] }), /attestation bundle 1 cannot be read/u);
});

test('the workflow attests every batch it can produce and then checks the coverage', async () => {
  const source = (await readFile(workflowPath, 'utf8')).replaceAll('\r\n', '\n');
  assert.equal(assertSupplyChainWorkflowContract(source), true);
  for (const [from, to] of [
    [`subject-checksums: \${{ steps.subjects.outputs.batch-3 }}`, `subject-checksums: \${{ steps.subjects.outputs.batch-2 }}`],
    [`            \${{ steps.provenance-2.outputs.bundle-path }}\n`, ''],
    [`subject-checksums: \${{ steps.subjects.outputs.batch-1 }}`, 'subject-checksums: supply-chain/dist.sha256'],
    ['          subject-path: supply-chain/harmoniarr.spdx.json\n', ''],
    ["!github.event.pull_request.head.repo.fork) && steps.subjects.outputs.batch-2 != ''", "true) && steps.subjects.outputs.batch-2 != ''"],
    ['dist supply-chain/subjects\n', 'dist supply-chain/subjects || true\n'],
    ['verify supply-chain/dist.sha256\n', 'verify supply-chain/dist.sha256 || true\n'],
    [/(Verify complete build provenance\n {8}if: ).+\n/u, '$1false\n'],
    [/(Verify complete build provenance\n)/u, '$1        continue-on-error: true\n'],
    [/(id: provenance-3\n)/u, '$1        continue-on-error: true\n'],
  ]) {
    assert.notEqual(source.replace(from, to), source, `Fixture must match the workflow: ${from}`);
    assert.throws(() => assertSupplyChainWorkflowContract(source.replace(from, to)), /supply chain workflow/u);
  }
});
