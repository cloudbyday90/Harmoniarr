# CI repair, December 2026

December 30, 2026. Baseline main: `f2b2977`. This records why the GitHub Actions
workflows failed in December, what changed, and what was measured.

Everything below was checked locally, on Windows and in Ubuntu 26.04 containers
with the pinned Node, npm and Playwright versions. A local pass is not a hosted
pass: check the first hosted runs after the change is pushed.

## Why each workflow failed

| Workflow | Cause | Change |
| --- | --- | --- |
| Repository Validation | Its PostgreSQL services were version 17; the schema check requires 18. This stopped the main job before it started. | The services use the reviewed 18.6 image, the same as the recovery rehearsal. |
| Repository Validation | Behind that: hosted runners have no FFmpeg, and the tests did not fit in 20 minutes. | The job installs FFmpeg, runs its integration files against one server, and may take 45 minutes. |
| Browser Validation | The save bar covered part of the Apple private key field. | The page keeps more space free while a text area has focus. |
| Browser Validation | In a release's details, a timer moved focus to Close after a person had already moved on. | Focus moves once, and only if nothing else has it. |
| Browser Validation | All nine cancellations were the job's own 20-minute limit. The suite alone took up to 19.6 minutes. | The limit is 35 minutes. |
| Security Scanning | Advisories for `cross-spawn`, `glob` and `minimatch`, all from Testcontainers. | Testcontainers is updated; an old override is gone. |
| Security Scanning | Trivy reported two test images that run as root. That stopped the secret scan, so its report never existed. | Both images run as a normal user, and the two scans are independent. |
| Supply Chain | GitHub accepts at most 1,024 files in one attestation. The build has 1,237. | The files are attested in batches, then the batches are compared with the full list. |
| Container Image Maintenance | The GHCR package does not exist, because nothing has been released yet. | A read-only check runs before the delete step. |
| Dependabot | It looked up this project's own image, which is not in a registry. | That one image is ignored. |

Two tests also depended on timing. One looked at the setup page before it had
loaded. The other expected an ended process to disappear at once. Both now wait
for the state they check. The Linux Canonical Media lane had an outdated count; see
[its outcome](LINUX_CANONICAL_MEDIA_OUTCOME.md).

## How the new checks work

**Provenance.** `scripts/attestation-subjects.js split` refuses to continue unless
the checksum list and `dist` match in both directions. It writes batches of at most
1,024 files. The workflow has three batch steps, so it can cover 3,072 files; a
larger build fails and says so. After signing, `verify` reads the signed
attestations and fails unless every file is covered exactly once.

**Trivy.** `scripts/verify-trivy-evidence.js` accepts a report only if it is a
complete Trivy report that agrees with how its scan ended. A finding fails its scan
and its report is still uploaded. A missing or broken report fails the job. Only
rule names and counts are printed.

**GHCR.** `scripts/check-ghcr-package-publication.js` treats "not found" as "not
published yet" only while the repository has no release and no tag. After that, "not
found" fails the job, as does any other error. Retention rules and permissions are
unchanged.

**Drift.** Contract tests in `test/scripts/` compare the workflows with these
rules, including the PostgreSQL version against the one the schema check requires,
and that the two validation steps still run everything `npm run validate` runs.

## Measurements

Integration tests, 806 tests in 167 files. Both ways started together, one file at a
time, in two identical 4-CPU containers. The rest of the slower run shared the machine
with the browser suite:

| | One server per file | One shared server |
| --- | ---: | ---: |
| Time | 2,294 s | 1,070 s |
| Passed / failed / skipped | 794 / 0 / 12 | 794 / 0 / 12 |

The test names and results are identical. The 12 skipped tests were skipped before
too: they need `HARMONIARR_INTEGRATION_MEDIA_IMAGE`. A file that fails is tried once
more to tell a real failure from an unstable one; the job fails in both cases.

The complete serial browser suite passed: 255 of 255 tests, none skipped, in 1,362
seconds. One of them is new.

Looked at and left alone:

- **Cancelling superseded runs.** In December no pull request run was overtaken
  while running, and two pushes were (18.3 minutes in total).
- **Playwright's two install steps.** The second finds everything in place and
  costs about 1.5 seconds, mostly for building the client.
- **Another cache.** The npm cache was empty because jobs that install nothing
  saved it first. They no longer use it. An install took 8.3 seconds instead of
  13.6 with a full cache.

## What to watch

- **First release.** Until now the GHCR cleanup always failed. Once an image is
  published, the scheduled cleanup starts deleting old untagged versions. Images for
  several platforms, and attestations stored with an image, can depend on untagged
  versions. Review the rule before the first release.
- **Draft releases.** The workflow's token cannot see drafts. If a release stops
  after pushing an image but before publishing, and the package is also invisible to
  the token, the check would still say "not published yet".
- **Pushing to main** now publishes attestations to GitHub and the public Sigstore
  log. Before, that step always failed.
- **Linux Canonical Media** needs Docker API 1.56 and refuses an older engine. It
  has never run on GitHub.
