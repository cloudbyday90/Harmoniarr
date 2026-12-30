/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

const imageLinePattern = /^\s*(?:-\s+)?image:\s*(['"]?)([^\s'"#]+)\1\s*(?:#.*)?$/u;
const postgresImagePattern = /^(?:docker\.io\/)?(?:library\/)?postgres(?:[:@].*)?$/u;

/** The one place that decides which PostgreSQL the app accepts is its schema guard. */
export function getSchemaAnchorPostgresMajor(guardSource) {
  const match = /context\.version \/ 10000\) !== (\d+)/u.exec(guardSource ?? '');
  if (!match) throw new Error('The schema guard no longer states its required PostgreSQL version');
  return Number(match[1]);
}

export function listWorkflowPostgresImages(workflowSource) {
  return workflowSource.split(/\r?\n/u)
    .map((line) => imageLinePattern.exec(line)?.[2])
    .filter((image) => image && postgresImagePattern.test(image));
}

function getPostgresMajor(image) {
  return Number(/^postgres:(\d+)/u.exec(image)?.[1]);
}

/** Workflow services must use the reviewed image, and that image must satisfy the guard. */
export function assertCiPostgresImageContract({ requiredMajor, reviewedImage, supportingImages = [], workflows }) {
  if (!/@sha256:[a-f0-9]{64}$/u.test(reviewedImage)) {
    throw new Error(`The reviewed PostgreSQL image must be pinned by digest: ${reviewedImage}`);
  }

  for (const image of [reviewedImage, ...supportingImages]) {
    if (getPostgresMajor(image) !== requiredMajor) {
      throw new Error(`The schema guard requires PostgreSQL ${requiredMajor}, but ${image} is configured`);
    }
  }

  let checkedServiceCount = 0;
  for (const { name, source } of workflows) {
    for (const image of listWorkflowPostgresImages(source)) {
      if (image !== reviewedImage) {
        throw new Error(`${name} uses ${image}; workflows must use the reviewed image ${reviewedImage}`);
      }
      checkedServiceCount += 1;
    }
  }

  if (checkedServiceCount === 0) throw new Error('The workflows contain no PostgreSQL service to check');
  return { checkedServiceCount, major: requiredMajor };
}
