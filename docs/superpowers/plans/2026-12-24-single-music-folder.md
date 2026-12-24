# One Shared Music Folder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put every new album in the shared music folder and show on each album who asked for it.

**Architecture:** The placement planner and the single-track delivery service are the only two places that choose a folder; both will return the shared music folder. Settings and endpoints for personal folders are then removed, while the stored values stay unused in the database. The album detail endpoint returns the viewer's own request and, for admins only, everyone's names.

**Tech Stack:** Node ESM server, Vue 3 client, PostgreSQL, `node --test`.

**Spec:** [docs/SINGLE_MUSIC_FOLDER_DESIGN.md](../../SINGLE_MUSIC_FOLDER_DESIGN.md)

## Global Constraints

- Work on local `main`. No branches, no push.
- No files are moved and no database migration is added. `app_users.managed_library_relative_root` and the `paths.userMusicRoots` setting keep their stored values.
- Leave the database trigger and `wanted-root-read-authority-policy.js` as they are.
- Names reach admins only, enforced by the server.
- Copy, exactly: `You requested this` and `Requested by alice, bob`.
- Several files have mixed line endings: edit only the matched text.
- A test that changes a personal folder to force "something changed" must force it another way (change `paths.music`, or disable the user). Do not delete the scenario or weaken what it asserts.

## Review Focus

1. A person with a personal folder full of music requests a new album: it goes to the shared folder, and the old albums still count as in the library. (Task 1)
2. Two single tracks would get the same file name in the shared folder: refuse, never overwrite. (Task 1)
3. A saved personal folder no longer exists on disk: the folder check must not stay "degraded" with nothing in Settings to fix it. (Task 2)
4. A non-admin reads the album endpoint directly: no names in the response. (Task 3)
5. An admin requested an album for someone else: the admin must not see "You requested this". (Task 3)

---

### Task 1: Every new file goes to the shared folder

**Files:**
- Modify: `src/server/import-candidates/import-candidate-media-placement-planner.js`
- Modify: `src/server/import-candidates/import-candidate-preview-service.js`
- Modify: `src/server/metadata/operator-track-delivery-plan-service.js`
- Modify: `src/server/metadata/operator-track-root-context-store.js`, `operator-track-acquisition-store.js` (stop reading the personal folder)
- Modify: `src/server/library/library-scan-receipt-service.js`, `library-wanted-receipt-verification-service.js` (renamed method)
- Test: `test/server/import-candidate-preview-service.test.js`, `operator-track-root-context.test.js`, `operator-track-union.test.js`
- Test: `test/integration/operator-track-catalog.test.js`, `operator-track-delivery-recovery.test.js`, `library-scan-receipt-invalidation.test.js`, `library-wanted-bounded-roots.test.js`, `library-wanted-root-authority.test.js`, `music-queue-automatic-library-add.test.js`, `missing-music-add-to-library.test.js`, `missing-music-library-add-recheck.test.js`

**Interfaces:**
- Produces: `planCandidateLibraryPlacement({ musicRoot, relativeFolderPath }) → { previewFolderPath, reusePolicy, rootFolderPolicy: 'single_root', userRootPath: musicRoot }`
- Produces: `resolveDeliveryRoot({ ownerId, queryable = null, settings = null, expectedTransactionId = null }) → Promise<string>`, replacing `resolvePrivateOwnerRoot`. Returns the shared music folder without a trailing slash; still refuses a missing or disabled owner and a missing music folder.
- `preview.library` no longer has `targetUser` or `configuredUserRootPaths`. `previewImportCandidate` still accepts `targetUser` and ignores it.

- [ ] **Step 1: Write the failing preview test**

In the preview test file, replace the personal-folder and legacy-mapping tests with one test, `puts the album in the shared folder even when the user has a personal folder`: `getAppUserById` returns `managedLibraryRelativeRoot: 'family/alice'`, and `paths.userMusicRoots` holds an entry for the same user.

```js
assert.equal(preview.library.previewFolderPath, '/data/music/Autechre/Amber');
assert.equal(preview.library.rootFolderPolicy, 'single_root');
assert.equal(preview.library.reusePolicy.duplicateLosslessPolicy, 'allow_canonical_primary_copy');
assert.equal(preview.validation.warnings.some(({ code }) => code.startsWith('per_user_destination')), false);
```

- [ ] **Step 2: Write the failing track tests**

In `operator-track-union.test.js`, expect both tracks in one album folder, then add the name clash:

```js
assert.deepEqual(previews.map(file => file.libraryPath),
  ['/music/Artist/Album/01 Track 1.flac', '/music/Artist/Album/02 Track 2.flac']);
// same names differing only by case
await assert.rejects(service.planFilePreviews(clashing), { code: 'operator_track_scope_verification_required' });
```

In `operator-track-root-context.test.js`, expect `/music`, `/changed`, `/custom` and `/explicit` instead of the `/users/private` paths, and keep the disabled-owner refusal.

- [ ] **Step 3: Run them and see them fail**

Run: `node --test test/server/import-candidate-preview-service.test.js test/server/operator-track-union.test.js test/server/operator-track-root-context.test.js`
Expected: FAIL on the new paths.

- [ ] **Step 4: Implement**

Planner and preview: remove the user, personal-folder and warning code, and the preview service's `getAppUserById` dependency with its wiring. Delivery service: `readRoots` still requires two participants but no longer requires separate folders; `planFilePreviews` and `assertPreviewCurrent` refuse two files with the same path, ignoring case.

- [ ] **Step 5: Run the same command.** Expected: PASS.

- [ ] **Step 6: Update the database tests and add the upgrade case**

Three of them reuse a file from a personal folder (`music-queue-automatic-library-add` and the two `missing-music` files). Keep each scenario, but put the existing file at the shared destination and assert that it stays untouched.

In `library-scan-receipt-invalidation.test.js`, add `keeps a track received in an old personal folder`: a receipt whose file is under `<music>/users/first/` is still available, and is still marked missing when its file is deleted.

Run each listed file on its own: `node --test --test-concurrency=1 test/integration/<file>`
Expected: PASS.

- [ ] **Step 7: Commit** — `feat: add every album to the shared music folder`

### Task 2: Remove personal folders from Settings

**Files:**
- Modify: `src/client/views/SettingsUsersView.vue`, `SettingsMediaStorageView.vue`, `src/client/components/settings/SettingsFolderReadiness.vue`
- Modify: `src/client/composables/useSettingsForm.js`, `useSettingsUserMutations.js`, `src/client/lib/settings-form.js`, `settings-media-storage-presentation.js`, `settings-users-presentation.js`, `users-api.js`
- Delete: `src/client/components/settings/SettingsUserMusicRootRow.vue`, `src/server/app-user-provisioning-service.js` and its test
- Modify: `src/server/app-user-module.js`, `app.js`, `app-user-service.js`, `routes/app-user-routes.js`, `route-inventory.js`, `integrations/plex/plex-directory-import-service.js`, `paths/path-validation-service.js`
- Test: the matching files under `test/client`, `test/server` and `test/browser`

**Interfaces:**
- Consumes: nothing from Task 1, but must land after it.
- Produces: `createAppUser` and `updateAppUser` without `managedLibraryRelativeRoot`; user responses without that field; `pathValidation` without `userMusicRoots`; a settings payload without `paths.userMusicRoots`.
- Removed endpoints: `POST /api/v1/users/:userId/provision-managed-library-root` and `POST /api/v1/users/me/claim-managed-library-root`.
- Unchanged: `settings-validator.js` still accepts `paths.userMusicRoots`, so old backups restore.

- [ ] **Step 1: Write the failing tests**

- `app-user-routes.test.js`: `ignores a personal folder sent by an older client`. Create and update succeed, and the service receives no `managedLibraryRelativeRoot`. Both removed endpoints return 404.
- `path-validation-service.test.js`: `ignores saved personal folders`. With a `userMusicRoots` entry whose folder does not exist and everything else healthy, `summary.status` is `'healthy'` and the result has no `userMusicRoots`.
- `settings-form.test.js`: `Object.hasOwn(payload.paths, 'userMusicRoots')` is `false`.
- `settings-service.test.js`: saving another path leaves a stored `userMusicRoots` value unchanged.

- [ ] **Step 2: Run those four files.** Expected: FAIL.

- [ ] **Step 3: Implement.** Remove the fields, buttons, hints and code above. In Media storage, change the readiness subtitle to `Review saved path translations.`

- [ ] **Step 4: Run the four files, then `npm run lint` and `npm run build`.** Expected: PASS. `git grep -n -i "personal folder\|provision folder\|per-user library" -- src/client` prints nothing.

- [ ] **Step 5: Check both Settings pages in the running app** at desktop and phone width: no gaps, empty groups or broken focus order.

- [ ] **Step 6: Commit** — `feat: remove personal folders from settings`

### Task 3: Show who asked for an album

**Files:**
- Modify: `src/server/metadata/release-group-tracklist-service.js`, `src/server/routes/metadata-routes.js`
- Modify: `src/client/composables/useReleaseDetail.js`, `src/client/components/media/ReleaseDetailModal.vue`
- Create: `src/client/lib/album-request-link-presentation.js`
- Test: `test/server/metadata/release-group-tracklist-service.test.js`, `test/server/metadata-routes.test.js`, `test/client/useReleaseDetail.test.js`, `test/client/album-request-link-presentation.test.js`, `test/browser/release-detail-modal-browser-verification.test.js`
- Create: `test/integration/album-request-links.test.js`

**Interfaces:**
- `getReleaseGroupTracklist({ ..., sessionUserId, includeRequesterNames = false })` adds `requesters: string[]` only when `includeRequesterNames` is true. The route passes `session.user?.role === 'admin'`.
- `requestState` keeps its shape, but now covers only requests made *for* the viewer.
- Both count requests with `request_kind = 'release'` whose state is not `cancelled` or `failed`, matched on the album rather than the edition. Names are usernames, each once, sorted without regard to case.
- When the album is known but its details come from MusicBrainz, both values are still filled in.
- `buildAlbumRequestLink({ requestState, requestedNow, requesters }) → { own: 'You requested this' | null, names: string | null }`, with `names` as `Requested by alice, bob`.

- [ ] **Step 1: Write the failing database test** in `album-request-links.test.js`, calling the real endpoint:

- Alice and Bob request different editions of one album; Carol cancelled hers. The admin gets `requesters` equal to `['alice', 'bob']`.
- Alice gets a `requestState`, and `Object.hasOwn(body, 'requesters')` is `false`.
- The admin requested it for Bob only: the admin's `requestState` is `null`.
- Someone who did not ask gets `requestState: null` and no `requesters`.

- [ ] **Step 2: Write the failing client tests** for `buildAlbumRequestLink`: own request, one just made for yourself (`requestedNow: true`), names, and neither (`{ own: null, names: null }`).

- [ ] **Step 3: Run both.** Expected: FAIL.

- [ ] **Step 4: Implement.** Show the lines under the action row in the album window. `requestedNow` is true only when the person requested the album for themselves in this window. The Request button stays as it is.

- [ ] **Step 5: Run the task's tests**, including the browser file with an admin and a requester. Expected: PASS, with no names in the requester's page.

- [ ] **Step 6: Commit** — `feat: show who requested an album`

### Task 4: Remove code that nothing uses

**Files:**
- Modify: `src/server/import-candidates/import-candidate-apply-operation-service.js`, `import-candidate-safe-auto-apply-input-policy.js`
- Modify: `src/server/paths/user-music-root-service.js`
- Test: `test/server/import-candidate-apply-operation-service.test.js`, `test/server/user-music-root-service.test.js`

**Interfaces:**
- Removes copying from another personal folder: `collectReusableCandidatePaths`, `resolveReusableSourcePath` and the `reuse_existing_lossless` step.
- `user-music-root-service.js` keeps only `normalizeUserMusicRoots` and what it needs.

- [ ] **Step 1: Confirm nothing else uses them**

Run: `git grep -n -E "resolveUserMusicRoot|buildUserMusicRootPath|configuredUserRootPaths|targetUserRootPath|reuse_existing_lossless" -- src`
Expected: only the files above. If anything else appears, keep what it needs.

- [ ] **Step 2: Remove the code and the tests that only covered it.**

- [ ] **Step 3: Run the two test files and the three database files that reused a file in Task 1.** Expected: PASS.

- [ ] **Step 4: Commit** — `refactor: remove personal folder leftovers`

### Task 5: Check the whole change

- [ ] **Step 1: Extend the real-app check.** Give one user a personal folder that already holds an album. Expected: new albums land in the shared folder, the old file has not moved, and requesting the old album reports it is in the library with no download.
- [ ] **Step 2: Run all server, client and script tests, lint, build and policy checks.** Expected: PASS.
- [ ] **Step 3: Run the full database and browser tests.** Rerun any failure alone, and compare with the code before this plan.
- [ ] **Step 4: Get one fresh review** of the whole change and fix confirmed findings.
- [ ] **Step 5: Write `docs/SINGLE_MUSIC_FOLDER_OUTCOME.md`,** update the personal-folder limits in `docs/REQUEST_PIPELINE_OUTCOME.md`, and commit.
