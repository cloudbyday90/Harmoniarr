/*
 * Harmoniarr - Soulseek-native music library management
 * Copyright (C) 2026 Harmoniarr Contributors
 *
 * This program is free software: licensed under GPL-3.0
 * See LICENSE file for details.
 */

const requiredWorkflowFragments = [
  'permissions:\n  contents: read',
  // The suite alone took up to 20 minutes on hosted runners, and one Chromium install took 7.
  'timeout-minutes: 35',
  'actions/checkout@de0fac2e4500dabe0009e67214ff5f5447ce83dd',
  'uses: ./.github/actions/setup-project-npm',
  'npx playwright install --with-deps chromium',
  'HARMONIARR_BROWSER_TEST_EVIDENCE_PATH: browser-test-evidence/harmoniarr-browser-test.json',
  'HARMONIARR_BROWSER_TEST_CLEANUP_WAIT_MS: 25000',
  'npm run test:browser:serial',
  'node scripts/write-browser-test-evidence-summary.js',
  "if: always() && hashFiles('browser-test-evidence/harmoniarr-browser-test.json') != ''",
  'actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9',
  'if-no-files-found: warn',
  'retention-days: 14',
];

export function assertBrowserValidationWorkflowContract(workflowSource) {
  if (typeof workflowSource !== 'string' || workflowSource.trim() === '') {
    throw new Error('browser validation workflow source is required');
  }

  for (const fragment of requiredWorkflowFragments) {
    if (!workflowSource.includes(fragment)) {
      throw new Error(`browser validation workflow is missing required fragment: ${fragment}`);
    }
  }

  return true;
}
