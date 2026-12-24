# Requests That Always Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Any album request finds the exact album, shares one download per album, and starts a search straight away.

**Architecture:** A resolver turns the request into an exact local release, importing it from MusicBrainz first when needed, before any transaction opens. Inside the creation transaction, a per-album lock guards the choice between "in library", "join an edition" and "new edition". After commit, a small starter asks the existing discovery heartbeat to run now.

**Tech Stack:** Node 24 ESM, PostgreSQL, Vue 3, `node --test`.

**Spec:** [docs/REQUEST_PIPELINE_DESIGN.md](../../REQUEST_PIPELINE_DESIGN.md)

## Global Constraints

- Work on local `main`. No branches, no push.
- No new tables, migrations, settings or approval steps.
- MusicBrainz is called before the database transaction opens. Overlap is decided inside it, under a per-album lock.
- `findActiveDuplicateRequest` and followed-artist behavior do not change.
- Starting a search can never fail a saved request.
- The checks before files are added to the library do not change.
- New files carry the short copyright header. Lint runs with `--max-warnings 0`.

## Review Focus

1. A person cancels, then asks for the same album again: a new request is saved. Today the unique index on `(linked_request_id, requested_for_user_id)` rejects it. (Task 2)
2. Two people ask for different editions at the same moment: both end up on one edition. (Task 2)
3. MusicBrainz is down but the album is already known locally: the request still works. (Task 1)
4. An old request attached to the wrong album ("Blue" on "Kind of Blue"): asking for "Blue" repairs it, and it is not reused for "Kind of Blue". (Task 2)
5. A request arrives while a search run is active, or while slskd is down: the search starts when that clears. (Task 4)

---

### Task 1: Find the exact album

**Files:**
- Create: `src/server/library/library-media-request-release-resolver-service.js`
- Modify: `src/server/metadata/metadata-repository.js`, `library-media-request-service.js`, `library-media-request-creation-error.js`, `library-module.js`, `src/server/app.js`
- Test: `test/server/library-media-request-release-resolver-service.test.js`, `test/server/library-media-request-service.test.js`

**Interfaces — produces:**
- Repository: `findMetadataReleaseByReference(id, queryable)` and `listMetadataReleasesByReleaseGroupReference(id, queryable)`. Both accept a MusicBrainz ID or a local ID and return `metadata_releases` rows.
- `createLibraryMediaRequestReleaseResolverService({ metadataSearchService, findRelease, listReleaseGroupReleases, importReleaseById, getReleaseGroupReleases })` returning `{ resolveRelease({ actorUserId, artistName, releaseTitle, musicbrainzReleaseId, releaseGroupId, requestMetadata }) }`, which resolves to `{ release: { metadataReleaseId, metadataReleaseGroupId, musicbrainzReleaseId } | null, evidence }`.
- `createLibraryModule` options `importMusicBrainzRelease` and `listMusicBrainzReleaseGroupReleases`. `app.js` passes closures, because the metadata module is built later.

**Rules:** release ID first, then album ID, then exact text. IDs that are not UUIDs are ignored. For an album ID, a local edition is used when it is canonical or official; otherwise MusicBrainz picks with `selectMaterializationReleaseCandidate`. If MusicBrainz then fails, any local edition is used.

| Case | Error |
| --- | --- |
| MusicBrainz unavailable, nothing local | 503 `media_request_metadata_unavailable`: "Album details could not be loaded right now. Nothing was saved. Please try again in a moment." |
| MusicBrainz has no such release, or no editions | 404 `media_request_release_not_found`: "This album could not be found on MusicBrainz. Nothing was saved." |

- [ ] **Step 1: Write failing resolver tests:** known release makes no import; unknown release is imported; album ID prefers canonical, then official; album ID with only a bootleg locally asks MusicBrainz; MusicBrainz down with a local edition uses it; both errors above; text "Blue" does not match "Kind of Blue"; text match ignores case and spacing; no album title returns `null`; a malformed ID falls back to text.
- [ ] **Step 2: Run them, expect FAIL** (`node --test test/server/library-media-request-release-resolver-service.test.js`)
- [ ] **Step 3: Implement the resolver and repository reads.**
- [ ] **Step 4: Use it in `prepareMediaRequest`.** No release means `needs_review`. Store the matched edition's MusicBrainz ID on the request and the asked-for IDs in `evidence.requestedMusicbrainzReleaseId` / `evidence.requestedReleaseGroupId`. Remove `textLooksRelated`, `findExistingRelease` and `findLocalMetadataRelease`. Let the two new codes through `normalizeMediaRequestCreationError`.
- [ ] **Step 5: Update the service tests that relied on loose matching, run them, expect PASS, commit** (`feat: find the exact album for every request`)

### Task 2: One album, one download

**Files:**
- Create: `src/server/library/library-media-request-overlap-store.js`
- Modify: `library-media-request-creation-service.js`, `library-media-request-store.js`, `library-media-request-service.js`
- Test: `test/server/library-media-request-creation-service.test.js`, `test/integration/library-media-request-overlap.test.js`

**Interfaces — produces:**
- `createLibraryMediaRequestOverlapStore()` returning `{ lockAlbum, resolveEdition, listOwnRequests, releaseFinishedLinks }`; each takes `queryable`.
  - `resolveEdition({ metadataReleaseGroupId, metadataReleaseId, targetUserIds })` → `{ metadataReleaseId, musicbrainzReleaseId, requestState, linkedRequestId, reason }`, `reason` one of `library`, `active_request`, `wanted`, `requested`.
  - `listOwnRequests({ targetUserIds, metadataReleaseGroupId, musicbrainzReleaseIds, artistName, releaseTitle })` → `[{ id, requestedForUserId, requestState, repairable }]`, oldest per person, rows locked.
  - `releaseFinishedLinks({ linkedRequestId, targetUserIds })` clears the link on that person's cancelled or failed rows.
- `mediaRequestStore.repairMediaRequest({ mediaRequestId, matchedMetadataReleaseGroupId, matchedMetadataReleaseId, musicbrainzReleaseId, requestState, linkedRequestId, evidencePatch, queryable })`.
- `createRequestFamily` result gains `alreadyRequested: boolean`, `searchNeeded: boolean` and, for several people, `fanOut.alreadyRequested: [{ id, username }]`.

**Edition order:** library edition that is `complete` or `duplicate` (requested edition first) → oldest active full-album request → wanted edition → requested edition. Track-only scopes are never joined.

**Same person:** an active request is returned as is. It is repaired in place when it has no matched release, is attached to a different edition than its own MusicBrainz ID, or says "in library" when the library no longer has the album. Repair sets `evidence.repairedAt` and writes a `media_request_repaired` audit record.

Track requests keep today's duplicate handling. Requests with no matched release lock and compare by artist and title.

- [ ] **Step 1: Write failing PostgreSQL tests**, one per row of the spec's overlap table, plus Review Focus 1, 2 and 4, a stuck request repaired in place, and a track-only request that is not joined. Assert row counts, `matched_metadata_release_id`, `linked_request_id` and `request_state`.
- [ ] **Step 2: Run, expect FAIL** (`node --test test/integration/library-media-request-overlap.test.js`)
- [ ] **Step 3: Implement the store and the creation changes.** Activity and notifications go out only for newly created requests.
- [ ] **Step 4: Update creation-service unit tests; run both, expect PASS, commit** (`feat: share one download per album`)

### Task 3: Everyone sees the shared download

**Files:**
- Modify: `src/server/import-candidates/import-candidate-repository.js`, `import-candidate-service.js`, `library-media-request-fulfillment-service.js`, `library-module.js`
- Test: `test/server/library-media-request-fulfillment-service.test.js`, `test/integration/library-media-request-overlap.test.js`

**Interfaces — produces:** `importCandidateService.listImportCandidatesByMetadataReleaseIds({ metadataReleaseIds })`, matching `requestOwnership.metadataReleaseId` or `discoveryScope.metadataReleaseId` and leaving out track-participant candidates.

**Rule:** a full-album `needs_fetch` request also counts candidates for its matched release. Finished ones (`applied`, `rejected`, `failed`) count only when updated after the request was made or repaired. Cancelled requests stay cancelled.

- [ ] **Step 1: Write failing tests:** the second person sees "Downloading"; still true after the first cancels; an old applied candidate is ignored; a track request does not use shared candidates.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run, expect PASS, commit** (`feat: show shared download progress to every requester`)

### Task 4: Start the search straight away

**Files:**
- Create: `src/server/library/library-request-search-starter.js`
- Modify: `library-discovery-heartbeat.js`, `library-module.js`, `library-media-request-creation-service.js`, `library-media-request-service.js`, `src/server/startup-runtime.js`
- Test: `test/server/library-request-search-starter.test.js`, `test/server/library-discovery-heartbeat.test.js`, `test/server/startup-runtime.test.js`

**Interfaces — produces:**
- `createLibraryRequestSearchStarter({ retryDelayMs = 30_000, setTimeoutFn, clearTimeoutFn })` returning `{ connect(tick), requestSearch(), isSearchRequested(), start(), stop() }`.
- Heartbeat option `isSearchRequested = () => false`. When true and no run is active, the heartbeat starts a run even if nothing else is due. When true and a run is active, it reports `run_in_progress`.

**Rule:** the starter calls the heartbeat, so maintenance and slskd checks still apply. It retries every 30 seconds only for `run_in_progress` and `tick_in_progress`. For any other skip the request stays pending, and the ordinary heartbeat picks it up. A request that arrives during a tick is not lost.

- [ ] **Step 1: Write failing tests:** starts at once; several requests make one start; retries after an active run; no retry when slskd is not set up, and the next ordinary heartbeat starts it; a rejected tick is contained; `stop` clears the timer; no-op before `connect`.
- [ ] **Step 2: Run, expect FAIL. Step 3: Implement and wire. Step 4: Run, expect PASS, commit** (`feat: search for new requests straight away`)

### Task 5: Say what happened

**Files:**
- Modify: `src/server/routes/library-routes.js`, `src/client/composables/useReleaseRequest.js`, `src/client/lib/request-music-form.js`
- Test: `test/client/request-music-form.test.js`, the existing composable and route tests

**Copy:**

| Case | Message |
| --- | --- |
| Asked again | "{title} by {artist} is already in your requests." |
| In library | "{title} by {artist} is already in the library." |
| Needs review | "{title} by {artist} was saved but needs an admin to pick the right album." |
| Admin, some people skipped | adds "{n} already had this request." |

`alreadyRequested` responses use status 200, because nothing was created.

- [ ] **Step 1: Write failing tests for each message. Step 2: Run, expect FAIL. Step 3: Implement. Step 4: Run, expect PASS, commit** (`feat: explain repeated and in-library requests`)

### Task 6: Check the whole path

- [ ] **Step 1:** Run the full path once against the controlled test provider, starting from a real request made through the API for an artist nobody follows.
- [ ] **Step 2:** Run all server, client, script, lint, build, policy, database and browser checks.
- [ ] **Step 3:** Get a fresh review of the whole change and fix what it finds.
- [ ] **Step 4:** Write `docs/REQUEST_PIPELINE_OUTCOME.md` with what was built, what was checked and the known limits. Commit.

## Known limits to report

- An album whose earlier searches were used up stays with the admin in Missing Music, even when someone new asks for it.
- For an artist nobody follows, reading the code shows the finished download is not added to the library by itself: the automatic add only accepts downloads tied to a wanted release. The spec leaves those checks unchanged, so confirm this in Task 6 and take it back to the owner as a decision.
