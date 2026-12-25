# Requests that always work: design

Date: 2026-12-24. Status: **approved 2026-12-24**. See the
[step 1 build plan](superpowers/plans/2026-12-24-request-pipeline.md).

## Why

Harmoniarr is where Plex users request music and it downloads through slskd.
A request should search and download by itself, and people who want the same
album should share one download. Today neither is reliable.

## What is wrong today

Found by reading the code; not yet reproduced in a running app.

1. A request only starts a search if the album is already in Harmoniarr's own
   catalog. Any other request is saved, says it is queued, and never moves.
2. The album is matched by similar text, not by its ID, so "Blue" can attach to
   "Kind of Blue" by the same artist.
3. Different editions of one album become separate downloads.
4. Requesting the same album twice adds a second entry for the same person.
5. A new request can wait up to 15 minutes before the search looks at it.

## What will happen instead

**When someone requests an album**

1. Harmoniarr finds the exact album by its MusicBrainz ID. If it does not know
   the album, it fetches the details first.
2. Artist pages and the new-releases strip name an album but no edition. For
   those, Harmoniarr picks the edition with the rule it already uses for
   followed artists: official first, then earliest.
3. The search starts straight away instead of at the next 15-minute check.
4. If MusicBrainz cannot be reached, the person sees "try again" and nothing is
   saved. No request is accepted that cannot move.

**When requests overlap**, one album means one download:

| Situation | Result |
| --- | --- |
| Any complete edition is in the library | "In library"; no download |
| Someone already asked for any edition | Join that edition and its download |
| The album is already wanted because someone follows the artist | Join that edition |
| The same person asks again | Their existing request is shown; nothing is added |
| One person cancels | Only they are removed; it continues for the others |
| An admin requests for several people | Anyone who already has it is skipped |

**Requests already stuck:** asking for the album again repairs the old request
instead of adding another.

**Requests typed by hand with no album ID** still match by text, but only on an
exact artist and title. If nothing matches, they say "Needs review" instead of
pretending to search.

## Approaches considered

1. **Fix it when the request is made (chosen).** Smallest change, uses existing
   import code, and people learn at once if something is wrong. The request
   takes a few seconds longer for an unknown album.
2. **Save first and look the album up in the background.** Survives a
   MusicBrainz outage, but needs a new background job and another status.
3. **Change only the screens.** Requests would still stall.

## Limits we accept

- Someone who wants the deluxe edition may get the standard one.
- If someone requests one edition and an admin later follows the artist and
  picks a different edition, both can still download.
- Requests for selected tracks only are not treated as the whole album, so a
  full-album request does not join one.
- Only clear matches download by themselves. Uncertain ones still wait in
  Missing Music, and the checks before adding files to the library are unchanged.

## Not included

Approvals, quotas, edition preferences, new settings, new tables, and changes to
the menu or album cards. The menu and cards are step 2; see its
[design](REQUEST_SCREENS_DESIGN.md) and [outcome](REQUEST_SCREENS_OUTCOME.md).

## How we will know it works

1. A requester asks for an album by an artist nobody follows. A search starts
   without an admin, and a clear match downloads.
2. A second person asks for another edition. There is still one download, and
   both people see its progress.
3. The first person cancels. The download finishes for the second.
4. The same person asks twice. There is one entry.
5. "Blue" does not attach to "Kind of Blue".
6. An album requested from an artist page starts a search too.
7. Two people asking at the same moment still produce one download.

Automated tests cover each case, with the database rules tested against real
PostgreSQL. The full path is then checked once against the controlled test
provider, not live Soulseek.

## Notes for the builder

- Request preparation: `src/server/library/library-media-request-service.js`.
  Overlap and saving: `library-media-request-creation-service.js` and
  `library-media-request-store.js`.
- Reuse `importReleaseById`, `getMetadataReleaseByMusicBrainzReleaseId` and
  `selectMaterializationReleaseCandidate`. The client already sends
  `releaseGroupId`; the server ignores it today.
- Fetch from MusicBrainz before the database transaction opens. Decide overlap
  inside it, under a per-album lock.
- `findActiveDuplicateRequest` is also used when following artists. Leave that
  behavior alone.
- Starting the search must not make a saved request fail, including when a
  search is already running or slskd is not set up.
