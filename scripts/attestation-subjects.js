/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { posix, resolve } from 'node:path';

import { appendGitHubOutputEntries } from './github-actions-output.js';
import { getScriptPositionals } from './script-arguments.js';
import { runDirectScriptTask } from './script-runtime.js';

/** GitHub refuses a statement with more subjects, and actions/attest refuses a larger checksum file. */
const maxSubjectsPerBatch = 1024;
const maxBatchBytes = 512 * 1024;
/** The workflow has this many build provenance steps. */
export const attestationBatchSteps = 3;

const recordPattern = /^([0-9a-f]{64}) [ *]([^\p{Cc}]+)$/u;

/**
 * Strict on purpose: actions/attest silently skips lines it cannot read and merges repeated ones,
 * and it does not undo the escaping sha256sum applies to backslashes and line breaks in names.
 */
export function parseChecksumManifest(source) {
  if (source.trim() === '') throw new Error('The checksum manifest has no files to attest');
  if (!source.endsWith('\n')) throw new Error('The checksum manifest does not end with a line break, so it may be cut off');
  const names = new Set();
  return source.slice(0, -1).split('\n').map((line, index) => {
    const [, digest, name] = recordPattern.exec(line) ?? [];
    if (!name) throw new Error(`Checksum manifest line ${index + 1} is not a sha256sum record this workflow can attest`);
    if (names.has(name)) throw new Error(`Checksum manifest line ${index + 1} repeats ${name}`);
    names.add(name);
    return { digest, line, name };
  });
}

export function splitSubjects(entries, { maxBytes = maxBatchBytes, maxSubjects = maxSubjectsPerBatch } = {}) {
  const batches = [];
  let bytes = 0;
  for (const entry of entries) {
    const size = Buffer.byteLength(entry.line) + 1;
    if (batches.length === 0 || batches.at(-1).length === maxSubjects || bytes + size > maxBytes) {
      batches.push([]);
      bytes = 0;
    }
    batches.at(-1).push(entry);
    bytes += size;
  }
  return batches;
}

async function assertBuiltFilesMatch({ cwd, entries, root }) {
  const listed = new Map(entries.map(({ digest, name }) => [name, digest]));
  for (const entry of await readdir(resolve(cwd, root), { recursive: true, withFileTypes: true })) {
    if (entry.isDirectory()) continue;
    const name = posix.relative(cwd.replaceAll('\\', '/'), posix.join(entry.parentPath.replaceAll('\\', '/'), entry.name));
    if (!entry.isFile()) throw new Error(`${name} is not a regular file, so its provenance cannot be attested`);
    if (!listed.has(name)) throw new Error(`${name} was built but is not in the manifest`);
    const digest = createHash('sha256').update(await readFile(resolve(cwd, name))).digest('hex');
    if (digest !== listed.get(name)) throw new Error(`${name} changed after the manifest was made`);
    listed.delete(name);
  }
  const [missing] = listed.keys();
  if (missing) throw new Error(`${missing} is in the manifest but was not built`);
}

export async function splitAttestationSubjects({
  cwd = process.cwd(),
  env = process.env,
  manifestPath,
  maxSubjects = maxSubjectsPerBatch,
  outputDirectory,
  root,
}) {
  const entries = parseChecksumManifest(await readFile(resolve(cwd, manifestPath), 'utf8'));
  await assertBuiltFilesMatch({ cwd, entries, root });
  const batches = splitSubjects(entries, { maxSubjects });
  if (batches.length > attestationBatchSteps) {
    throw new Error(`${entries.length} files need ${batches.length} attestation batches, but the workflow has ${attestationBatchSteps}. `
      + 'Add a build provenance step for each further batch.');
  }

  await mkdir(resolve(cwd, outputDirectory), { recursive: true });
  const outputs = [];
  for (const [index, batch] of batches.entries()) {
    const path = `${outputDirectory}/batch-${index + 1}.sha256`;
    await writeFile(resolve(cwd, path), batch.map(({ line }) => `${line}\n`).join(''));
    outputs.push({ name: `batch-${index + 1}`, value: path });
  }
  await appendGitHubOutputEntries(env.GITHUB_OUTPUT, outputs);
  return { batches: batches.length, subjects: entries.length };
}

function readBundleSubjects(bundle, index) {
  try {
    const statement = JSON.parse(Buffer.from(JSON.parse(bundle).dsseEnvelope.payload, 'base64').toString('utf8'));
    return statement.subject.map(({ digest, name }) => ({ digest: digest.sha256, name }));
  } catch {
    throw new Error(`Build attestation bundle ${index + 1} cannot be read`);
  }
}

/** Compares what was signed with the whole manifest. It does not check signatures; gh attestation verify does. */
export function verifyAttestedSubjects({ bundles, manifest }) {
  const waiting = new Map(manifest.map(({ digest, name }) => [name, digest]));
  const attested = new Set();
  for (const { digest, name } of bundles.flatMap(readBundleSubjects)) {
    if (attested.has(name)) throw new Error(`${name} is attested more than once`);
    if (!waiting.has(name)) throw new Error(`${name} is attested but not in the manifest`);
    if (waiting.get(name) !== digest) throw new Error(`${name} is attested with another digest than the manifest`);
    waiting.delete(name);
    attested.add(name);
  }
  const [first] = waiting.keys();
  if (first) throw new Error(`${waiting.size} files have no attestation, starting with ${first}`);
  return attested.size;
}

/** Every batch needs its own step and must be part of the final coverage check. */
export function assertSupplyChainWorkflowContract(workflowSource) {
  const trusted = "!github.event.repository.private && (github.event_name != 'pull_request' || !github.event.pull_request.head.repo.fork)";
  const requiredFragments = [
    'id: subjects\n        run: node scripts/attestation-subjects.js split supply-chain/dist.sha256 dist supply-chain/subjects\n',
    `if: \${{ ${trusted} }}\n        uses: actions/attest@281a49d4cbb0a72c9575a50d18f6deb515a11deb # v4\n        with:\n          subject-path: supply-chain/harmoniarr.spdx.json`,
    `- name: Verify complete build provenance\n        if: \${{ ${trusted} }}\n        run: node scripts/attestation-subjects.js verify supply-chain/dist.sha256\n        env:\n          HARMONIARR_ATTESTATION_BUNDLES: |\n`,
    'permissions:\n      contents: write\n      id-token: write\n      attestations: write',
  ];
  for (let number = 1; number <= attestationBatchSteps; number += 1) {
    const condition = number === 1 ? trusted : `${trusted} && steps.subjects.outputs.batch-${number} != ''`;
    requiredFragments.push(
      `id: provenance-${number}\n        if: \${{ ${condition} }}\n        uses: actions/attest@281a49d4cbb0a72c9575a50d18f6deb515a11deb # v4\n        with:\n          subject-checksums: \${{ steps.subjects.outputs.batch-${number} }}\n`,
      `            \${{ steps.provenance-${number}.outputs.bundle-path }}\n`,
    );
  }
  for (const fragment of requiredFragments) {
    if (!workflowSource.includes(fragment)) throw new Error(`supply chain workflow is missing required fragment: ${fragment}`);
  }
  if (workflowSource.split('subject-checksums:').length - 1 !== attestationBatchSteps) {
    throw new Error('supply chain workflow must attest each batch in exactly one step');
  }
  if (workflowSource.includes('continue-on-error')) throw new Error('supply chain workflow must not hide a failed step');
  return true;
}

async function run() {
  const [mode, manifestPath, root, outputDirectory] = getScriptPositionals();
  if (mode === 'split' && manifestPath && root && outputDirectory) {
    const { batches, subjects } = await splitAttestationSubjects({ manifestPath, outputDirectory, root });
    return `Split ${subjects} built files into ${batches} attestation batches`;
  }
  if (mode === 'verify' && manifestPath) {
    const manifest = parseChecksumManifest(await readFile(manifestPath, 'utf8'));
    const paths = (process.env.HARMONIARR_ATTESTATION_BUNDLES ?? '').split('\n').map((path) => path.trim()).filter(Boolean);
    const bundles = await Promise.all(paths.map((path) => readFile(path, 'utf8')));
    return `${verifyAttestedSubjects({ bundles, manifest })} built files are covered exactly once by ${bundles.length} attestations`;
  }
  throw new Error('Use split <manifest> <built folder> <output folder> or verify <manifest>');
}

await runDirectScriptTask(import.meta, {
  prefix: 'harmoniarr-attestation-subjects',
  renderSuccessMessage: (message) => message,
  run,
});
