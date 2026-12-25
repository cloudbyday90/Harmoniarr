# Menu, Search and Album Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a Plex user find any album, ask for it, and see the same true label for it on every page.

**Architecture:** Two new read endpoints: an album search that asks MusicBrainz for release groups and re-sorts them, and a status lookup that answers for the signed-in person only. The status lookup reuses the existing fulfillment service, so cards and My Requests cannot disagree. The client gets two small composables shared by the four pages that show album cards, and one file that owns every label.

**Tech Stack:** Node ESM server, Vue 3 client, PostgreSQL, `node --test`.

**Spec:** [docs/REQUEST_SCREENS_DESIGN.md](../../REQUEST_SCREENS_DESIGN.md)

## Global Constraints

- Work on local `main`. No branches, no push.
- No database migration, no new setting, no new dependency.
- Labels, exactly: `Request`, `Requested`, `Downloading`, `In library`, `Needs help`, `Cancelled`.
- The status lookup never reveals another person's request, for any role.
- The Soulseek search is shown to `admin` only. Its server routes are already admin-only; leave them alone.
- `/app/missing` and `/app/missing/:decisionId` stay reachable for requesters.
- Several files have mixed line endings: edit only the matched text.
- New files start with the short copyright header used in `library-media-request-overlap-store.js`.
- Every PowerShell call that runs node or npm starts with `$env:PATH="$((Resolve-Path .tmp/node-security-2026-11-14/toolchain).Path);$env:PATH"`.
- Browser tests serve the built app: run `npm run build` after any client change. Browser and database tests need `HARMONIARR_INTEGRATION_MEDIA_IMAGE`.
- Tests that assert old wording are updated to the new wording. No scenario is deleted or weakened.

## Review Focus

1. Someone else is downloading the album: the viewer's card says `Request`, and the response has no trace of the other person. (Task 2)
2. The status lookup fails or is slow: cards still render with `Request`, no error covers the page, and pressing it is safe because the server already prevents duplicates. (Task 4)
3. An admin already asked for an album and wants to ask for someone else: the album dialog must still allow it. (Task 4)
4. Search text with punctuation or only symbols (`AC/DC`, `P!nk`, `÷`, `AND`): no MusicBrainz query error, and a sensible search. (Task 1)
5. Two searches in quick succession: the slower first answer must not replace the second. (Task 5)

---

### Task 1: Album search on the server

**Files:**
- Create: `src/server/metadata/musicbrainz-album-search-policy.js`
- Modify: `src/server/integrations/musicbrainz/musicbrainz-client.js`, `musicbrainz-response-policy.js`
- Modify: `src/server/metadata/musicbrainz-search-service.js`, `metadata-module.js`
- Modify: `src/server/routes/metadata-routes.js`, `src/server/route-inventory.js`
- Test: create `test/server/musicbrainz-album-search-policy.test.js`; extend `musicbrainz-client.test.js`, `musicbrainz-search-service.test.js`, `metadata-routes.test.js`, `metadata-module.test.js`, `pagination-regression.test.js`

**Interfaces:**
- Produces: `buildAlbumSearchQuery(text) → string`
- Produces: `rankAlbumSearchResults(text, albums) → albums`, a new sorted array
- Produces: `musicBrainzClient.searchReleaseGroups({ query, limit, offset, dismax, signal })`, like `searchReleases`, with operation `release-group search` and a 4,000,000-byte budget
- Produces: `musicBrainzSearchService.searchAlbums({ query, limit }) → { query, limit, total, results }`
- Produces: `GET /api/v1/metadata/musicbrainz/albums/search?q=&limit=` (signed-in, limit 1–25, default 24) `→ { ok, provider: 'musicbrainz', search }`
- Each result: `{ sourceProvider: 'musicbrainz', releaseGroupId, title, artistCredit, artist: { id, name, sortName } | null, date: string | null, releaseGroup: { id, primaryType, secondaryTypes }, editionCount }`. There is no `id`, so existing helpers treat it as an album and not an edition.

- [ ] **Step 1: Write the failing policy tests**

```js
const boosts = 'status:official primarytype:album^2 releases:[3 TO *]^4 releases:[10 TO *]^8';
const word = (text) => `(releasegroup:"${text}" OR artist:"${text}" OR artistname:"${text}")`;

assert.equal(buildAlbumSearchQuery('the bends'), `+${word('the')} +${word('bends')} ${boosts}`);
// "by" helps people, not the search, so it must not be required
assert.equal(buildAlbumSearchQuery('bends by radiohead'), `+${word('bends')} ${word('by')} +${word('radiohead')} ${boosts}`);
assert.equal(buildAlbumSearchQuery('AC/DC - AND'), `+${word('AC\\/DC')} +${word('AND')} ${boosts}`);
assert.equal(buildAlbumSearchQuery('by'), `+${word('by')} ${boosts}`);
assert.equal(buildAlbumSearchQuery('÷'), `releasegroup:"÷" ${boosts}`);
```

Also: only the first 12 words with a letter or digit are used.

Ranking tests, with titles, artists and edition counts:

```js
// 'discovery' → Electric Light Orchestra (138), Mike Oldfield (80), Daft Punk (25), then 'Secret Discovery' (200)
// 'radiohead kid a' and 'kid a by radiohead' → 'Kid A' / Radiohead before 'KID A MNESIA' / Radiohead
// 'radiohead' → OK Computer (39), Pablo Honey (36), The Bends (35)
// 'beyonce' matches 'BEYONCÉ'; equal albums keep their MusicBrainz order; the input array is unchanged
```

- [ ] **Step 2: Run them and see them fail**

Run: `node --test test/server/musicbrainz-album-search-policy.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the policy file**

Move `escapeLucenePhrase` and `quoteLucene` here from the search service and export them. To compare text: remove accents, lowercase, drop apostrophes, turn everything that is not a letter or digit into one space. An album is exact when its title equals the search, its artist equals the search, or the set of words in title plus artist equals the set of words in the search (ignoring `by` in the search). Sort by exact first, then edition count high to low, then original order.

- [ ] **Step 4: Write the failing service, client and route tests**

The service asks the client for `limit: 50` with the built query, ranks, then cuts to `limit`. Assert the result shape above, a missing `count` becoming `0`, a missing date becoming `null`, a 400 for an empty query, and the provider-health callback on failure. The route test asserts that a signed-out call gets 401.

- [ ] **Step 5: Implement, then run**

Run: `node --test test/server/musicbrainz-album-search-policy.test.js test/server/musicbrainz-client.test.js test/server/musicbrainz-search-service.test.js test/server/metadata-routes.test.js test/server/metadata-module.test.js test/server/route-inventory.test.js test/server/pagination-regression.test.js`
Expected: PASS.

- [ ] **Step 6: Check it against the real MusicBrainz**

Send `the bends`, `the bends by radiohead`, `ac/dc back in black` and `blue`, with a generic client name, one second apart, trying again when it is busy. Expected first result: The Bends / Radiohead, the same, Back in Black / AC/DC, Blue / Joni Mitchell.

- [ ] **Step 7: Commit** — `feat: search MusicBrainz for albums instead of editions`

---

### Task 2: Status lookup on the server

**Files:**
- Create: `src/server/library/library-album-status-service.js`
- Modify: `src/server/library/library-media-request-overlap-store.js` (export the shared condition), `src/server/metadata/release-group-tracklist-service.js` (use it)
- Modify: `src/server/library/library-media-request-store.js`, `library-release-availability-store.js`, `library-module.js`
- Modify: `src/server/routes/library-routes.js`, `src/server/route-inventory.js`
- Test: create `test/server/library-album-status-service.test.js`; extend `library-routes.test.js`, `library-module.test.js`, `test/integration/album-request-links.test.js`

**Interfaces:**
- Produces: `isAlbumRequest` (SQL text): the request kind, state, full-album and attached conditions now inside `albumRequests` in the tracklist service
- Produces: `mediaRequestStore.listLatestAlbumRequests({ requestedForUserId, releaseGroupMbids }) → Promise<Array<{ releaseGroupMbid, request }>>`, the newest one per album, with `request` mapped by `mapMediaRequestRow`
- Produces: `releaseAvailabilityStore.listAlbumsInLibrary({ releaseGroupMbids }) → Promise<string[]>`: albums with any edition whose `reconciliation_status` is `complete` or `duplicate`
- Produces: `buildAlbumStatuses({ appUserId, releaseGroupIds }) → Promise<Record<string, 'requested' | 'downloading' | 'in_library'>>`
- Produces: `GET /api/v1/library/album-statuses?releaseGroupIds=<comma-separated>` (signed-in) `→ { ok, statuses }`. Albums without a status are left out.

- [ ] **Step 1: Write the failing service tests**

One test per row, with fake stores and the real fulfillment service:

| In library | Viewer's newest request | Status |
| --- | --- | --- |
| yes | any, or none | `in_library` |
| no | none | left out |
| no | waiting, needs review, or its download failed | `requested` |
| no | downloading or being added | `downloading` |
| no | delivered | `in_library` |
| no | `already_exists` (the library copy is gone) | left out |

Also: IDs are lowercased and de-duplicated; IDs that are not UUIDs are skipped, so one bad ID cannot hide the others; more than 50 gives a 400 `validation_error`; an empty list returns `{}` without a query; only the viewer's `appUserId` reaches the store.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/server/library-album-status-service.test.js`
Expected: FAIL, module not found.

- [ ] **Step 3: Implement the service, store methods, wiring and route**

`listLatestAlbumRequests` selects from the existing `baseSelect` where `media_requests.id` is in a `DISTINCT ON (album)` subquery that uses `isAlbumRequest`. The route always passes `session.appUserId`, for admins too.

- [ ] **Step 4: Add the database tests** to `album-request-links.test.js`

Alice asks for the standard edition: Alice gets `requested`, Bob's response is `{}` and does not contain `alice`, and an admin's is `{}`. Alice asked for the deluxe edition of another album: still `requested`. A complete edition: `in_library` for all three. The partly owned album: left out. A cancelled request and a chosen-songs request: left out. An old request attached to the wrong album: left out.

- [ ] **Step 5: Run**

Run: `node --test test/server/library-album-status-service.test.js test/server/library-routes.test.js test/server/library-module.test.js test/server/route-inventory.test.js`, and separately `node --test test/integration/album-request-links.test.js`
Expected: PASS, including the existing tests for who asked for an album.

- [ ] **Step 6: Commit** — `feat: look up the viewer's album statuses`

---

### Task 3: One set of labels, and an honest My Requests

**Files:**
- Modify: `src/client/lib/request-status.js`, `my-requests-presentation.js`
- Modify: `src/client/components/media/RequestStatusPill.vue`, `RequestCard.vue`
- Modify: `src/client/views/MyRequestsView.vue`, `RequestDetailView.vue`
- Test: `test/client/request-status.test.js`, `my-requests-presentation.test.js`; browser tests `my-requests-card-grid-keyboard-roving`, `post-request-my-requests-refresh`, `submitted-request-detail-handoff`, and every `request-detail-*`

**Interfaces:**
- Produces: `getRequestStatusCode(request) → 'requested' | 'downloading' | 'in_library' | 'needs_help' | 'cancelled'`
- Produces: `describeRequestStatus(request) → { label, variant }`
- Produces: `describeAlbumStatus(status) → { label, variant } | null`; `null` for anything unknown
- `RequestStatusPill` takes `label` and `variant` instead of `status`; its accessible name is `Status: <label>`
- Removes: `getRequestStatusLabel`, `getRequestStatusVariant`, `normalizeRequestStatus`, `getMyRequestFilterStatus`

- [ ] **Step 1: Write the failing tests**

| Request state | Fulfillment code | Label | Variant |
| --- | --- | --- | --- |
| `cancelled` | any | Cancelled | muted |
| `already_exists` | any | In library | success |
| `needs_fetch` | `fulfilled`, `already_available` | In library | success |
| `needs_fetch` | `downloading`, `import_pending` | Downloading | info |
| `needs_fetch` | `under_review`, `failed` | Needs help | warning |
| `needs_review`, `failed` | same or none | Needs help | warning |
| `needs_fetch` | `queued`, or none | Requested | info |

Pasted links (`external_url`) keep the server's own `fulfillmentStatus.label`, because their steps are not album steps. For them `under_review` counts as `requested` in the filter. A missing label falls back to `Requested`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/client/request-status.test.js test/client/my-requests-presentation.test.js`

- [ ] **Step 3: Implement**

My Requests filters become Requested, Downloading, In library and Needs help, with the status codes as values. Old filter links fall back to no filter by themselves. `RequestDetailView` uses `describeRequestStatus` for its main label only and keeps `role="status"` and `Request fulfillment`.

In `RequestCard`, take covers from `existingMatch.musicbrainzReleaseId`, then `request.musicbrainzReleaseId`. The IDs used today are internal and never match a cover. Add a browser assertion that a matched card's image address contains the MusicBrainz ID.

- [ ] **Step 4: Build and run** the client tests above and the listed browser tests, at most three browser files at a time. Expected: PASS.

- [ ] **Step 5: Commit** — `fix: show real progress and covers in My Requests`

---

### Task 4: Labels on every album card

**Files:**
- Create: `src/client/composables/useAlbumStatuses.js`, `src/client/composables/useAlbumRequestDialog.js`
- Modify: `src/client/lib/library-api.js` (`fetchAlbumStatuses({ releaseGroupIds, signal })`), `release-normalization.js` (`getReleaseGroupMbid(release)`)
- Modify: `src/client/components/media/ReleaseCard.vue`, `ReleaseDetailModal.vue`
- Modify: `src/client/components/home/RequesterHomePanel.vue`, `src/client/views/ActivityReleasesView.vue`, `ArtistDetailView.vue`, `SearchView.vue`
- Modify: `testing/browser/metadata-browser-fixtures.js`, `release-radar-browser-fixtures.js` (answer the new endpoint from the fixture's own requests)
- Test: create `test/client/useAlbumStatuses.test.js`, `test/client/useAlbumRequestDialog.test.js`, `test/browser/album-status-labels.test.js`; update `request-action-`, `request-failure-retry-` and `requester-role-request-browser-verification`

**Interfaces:**
- Consumes: `describeAlbumStatus` (Task 3), the status endpoint (Task 2)
- Produces: `useAlbumStatuses({ getReleases, fetchStatuses, pollIntervalMs = 30000 }) → { statusOf(release), markRequested(release), refresh() }`
- Produces: `useAlbumRequestDialog({ onRequested }) → { dialogProps, open(release), close, confirm, requestedForUserId, isRequesting(release) }`, replacing the same block of code repeated in four views
- `ReleaseCard` gets `albumStatus: String | null`. When it is set, the card shows the pill in place of the button. `requested` is removed.
- `ReleaseDetailModal` gets `albumStatus: String | null`

- [ ] **Step 1: Write the failing composable tests**

`useAlbumStatuses`: asks once for the albums on screen, in groups of 50; asks only for new ones when more load; a failed lookup keeps the last known labels and throws nothing; a late answer after the list or the signed-in person changed is dropped; it asks again every 30 seconds only for albums marked `requested` or `downloading`, and not while the tab is hidden; `markRequested` shows `requested` at once and never replaces `downloading` or `in_library`; it stops when its scope ends.

`useAlbumRequestDialog`: `onRequested` receives `{ release, requestedForUserId }`; an error stays in the dialog; it cannot close while sending.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/client/useAlbumStatuses.test.js test/client/useAlbumRequestDialog.test.js`

- [ ] **Step 3: Implement the composables, the card and the four pages**

Mark a card only when the request was for the viewer (`requestedForUserId === null`), then refresh. Home and new releases drop their own copy of the Request button and use the card's. On artist pages, the owner keeps the selection control and sees the pill above it. Requesters no longer get "Open in Missing Music" there; they get the button or the label.

In the album dialog: `in_library` shows the label for everyone. `requested` and `downloading` replace the button only when the person is asking for themselves, so an admin can still pick someone else.

- [ ] **Step 4: Write the browser test** `album-status-labels.test.js`

As a requester: ask for an album on the artist page, see `Requested`, reload, still `Requested`. The fixture moves it to downloading, then delivered: `Downloading`, then `In library`, on the artist page and in My Requests. When the lookup returns 500, cards show `Request` and no error. As an admin who already asked: the album dialog shows `Requested` for "Myself" and an enabled `Request` for another person.

- [ ] **Step 5: Build and run** the tests above plus `artist-*` browser tests, at most three browser files at a time. Expected: PASS.

- [ ] **Step 6: Commit** — `feat: show each album's status on its card`

---

### Task 5: A simple Search page

**Files:**
- Create: `src/client/components/NetworkSearchPanel.vue` (the Soulseek search moved out of `SearchView.vue`, behavior unchanged)
- Modify: `src/client/views/SearchView.vue`, `src/client/composables/useSearchMusicWorkflow.js`, `src/client/lib/metadata-api.js` (`searchMusicBrainzAlbums({ query, limit, signal })`)
- Modify: `src/client/composables/useGlobalSearch.js`, `src/client/components/GlobalSearchPalette.vue`
- Remove: the old edition search, now unused: `searchMusicBrainzReleases` in the client, `GET /api/v1/metadata/musicbrainz/releases/search`, `searchReleases` in the MusicBrainz search service and client, the `release search` budget, and their tests. Keep `metadata-search-service.js`, which is a different, local search.
- Test: `test/client/useSearchMusicWorkflow.test.js`, `useGlobalSearch.test.js`, `metadata-api.test.js`, `use-add-artist-modal-contract.test.js`; browser tests `platform-card-grid-keyboard-roving`, `operator-ui-smoke`, `requester-role-request-`, `request-action-`, `request-failure-retry-browser-verification`; create `test/browser/search-page.test.js`

**Interfaces:**
- Consumes: album search (Task 1), `useAlbumStatuses` and `useAlbumRequestDialog` (Task 4)
- Produces: `useSearchMusicWorkflow` returns `musicAlbumResults` instead of `musicReleaseResults`, and `runMusicSearch(text)`

- [ ] **Step 1: Write the failing tests**

Workflow: one artist call (limit 10) and one album call (limit 24); if one fails, the other's results still show with a short notice; if both fail, the error shows; only the newest search may set results.

Page: opening `/app/search?q=the%20bends` searches at once and fills the box; searching puts the words in the address, so Back returns to the previous results; an album appears once; a requester sees no Soulseek tab and sends no `/api/v1/slskd/*` request; an admin can open the tab.

Top bar: Enter with nothing picked, and the "Search all music for “…”" row, both open Search with those words; picking an edition opens Search with its title and artist.

- [ ] **Step 2: Run and see them fail**, then implement.

Page wording, exactly: heading `Search`; box label `Search for an artist or album`; placeholder `e.g. Radiohead, The Bends`; sections `Artists` and `Albums`; lists `Artist search results` and `Album search results`; empty `No results found` / `Check the spelling, or try just the artist or the album name.`; partial notice `Some results could not be loaded. Try again.`; tabs for admins `Music` and `Soulseek`. Remove the mode cards, pills, summary cards and their unused styles.

- [ ] **Step 3: Check nothing still uses the old search**

Run: `rg -n "musicbrainz/releases/search|searchMusicBrainzReleases|release search" src test testing`
Expected: no matches.

- [ ] **Step 4: Build and run** the tests above plus the Task 1 server tests. Expected: PASS.

- [ ] **Step 5: Commit** — `feat: make Search one simple page for artists and albums`

---

### Task 6: Menus and dead ends

**Files:**
- Modify: `src/client/lib/app-shell-presentation.js`, `src/client/router.js`, `src/client/components/AppShell.vue`, `src/client/components/home/RequesterHomePanel.vue`
- Test: `test/client/app-shell-presentation.test.js`; browser tests that reach Discover or Missing Music through a requester's menu (find them with `rg -n "linkName: '(Discover|Missing Music)'" test/browser testing/browser`), and `acquisition-overview-browser-verification`

**Interfaces:**
- Produces: route `new-releases` at `/app/new-releases`, showing `ActivityReleasesView`, open to everyone. `activity-releases` stays as it is.

- [ ] **Step 1: Write the failing menu tests**

```js
// requester: ['dashboard', 'search', 'my-requests']
// operator:  ['dashboard', 'search', 'discover', 'missing', 'activity', 'settings']
// admin:     ['dashboard', 'search', 'discover', 'missing', 'downloader', 'activity', 'settings']
```

Add a browser test as a requester: three menu items; "See all" opens the new releases with working Request buttons; no jobs counter; `/app/discover` opens from Home; `/app/missing` still opens by address.

- [ ] **Step 2: Implement and run**

Hide the jobs counter for requesters. At 390 px wide, take a screenshot of the admin's bottom bar, now seven items, and check that no label is cut off or overlaps.

Expected: PASS.

- [ ] **Step 3: Commit** — `feat: shorten the menu for Plex users and add Search for owners`

---

### Task 7: Missing Music opens with the list

**Files:**
- Modify: `src/client/views/MissingView.vue`
- Test: extend `test/browser/missing-music-worklist-browser-acceptance.test.js`

- [ ] **Step 1: Write the failing test**

The release list comes before the summaries; the summaries sit in a closed `Library summary` section; it opens by keyboard and shows the four counts, Library coverage and Reconciliation; Refresh still updates them; an opened release still appears above the list.

- [ ] **Step 2: Implement** with a native `<details>` after the list, holding the existing cards unchanged. Load errors stay at the top. "No wanted data yet" stays visible outside the closed section.

- [ ] **Step 3: Build and run** the `missing-music-*` browser tests, at most three at a time. Expected: PASS.

- [ ] **Step 4: Commit** — `feat: open Missing Music with the list`

---

### Task 8: Check the whole thing

- [ ] **Step 1: Run every suite**: server, client and scripts together; then lint, build and policy checks; then database and browser tests, at most three groups at a time. Rerun a timeout alone before calling it a failure, and compare any other failure with the code before this work.
- [ ] **Step 2: Check in the real app** with the controlled provider: search, request, `Requested` after a reload, `Downloading`, `In library`; a second person sees `Request` meanwhile and joins the same download; the admin sees Search and Soulseek.
- [ ] **Step 3: Take screenshots** of Search, an artist page, My Requests and Home, light and dark, desktop and 390 px, and look at each one.
- [ ] **Step 4: Get one independent review** of all the commits together, and fix what it proves.
- [ ] **Step 5: Write `docs/REQUEST_SCREENS_OUTCOME.md`** with what changed, what was checked, and what was not. Link it from both design documents.
- [ ] **Step 6: Commit** — `docs: record the request screens outcome`. Remove only the images and containers this work created. Ask before pushing.
