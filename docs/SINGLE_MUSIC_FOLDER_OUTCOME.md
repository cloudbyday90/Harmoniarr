# One shared music folder: outcome

Date: 2026-12-24. Built from the [design](SINGLE_MUSIC_FOLDER_DESIGN.md) and its
[plan](superpowers/plans/2026-12-24-single-music-folder.md) on local `main`.

## What works now

- Every new album goes to the shared music folder, even for someone who had a
  personal folder.
- Personal folders are gone from Settings, under both Users and Media storage.
- An album shows who asked for it. Each person sees "You requested this" on
  their own albums. Admins also see "Requested by alice, bob". The server sends
  names to admins only.
- Two people who each want one song from the same download both get it in the
  shared folder.

No files were moved and there is no database migration. Albums in an old
personal folder still count as in the library. Saved folder names stay in the
database, unused, and old backups that contain them are still accepted.

Two endpoints are gone and now return 404:
`POST /api/v1/users/:userId/provision-managed-library-root` and
`POST /api/v1/users/me/claim-managed-library-root`.

## Faults found while testing

| Fault | Found by | Now |
| --- | --- | --- |
| The album window failed for every album already in the library. This was an older bug: it read a database column that never existed | Real-app check | It opens, and marks the songs the library has |
| A song download shared by two people, half finished before the upgrade, could never finish. It also stopped the list of finished downloads from loading | Review | It starts again in the shared folder. The old copy stays |
| Following an artist for chosen songs showed as having asked for the album | Review | Only full-album requests count |
| An old request matched to the wrong album could show a name there | Review | It is left out |

The second row replaces a limit accepted in the design, which said an admin
could finish such a download. No screen allowed that.

## Fixed afterwards

- **One bad song download hid the others.** A song download can stop passing its
  checks, for example when one of the two people sharing it is disabled, or the
  file already delivered is changed or deleted. The list of finished downloads
  then did not load, and adding everything at once stopped too. The list of
  selected matches and "Start download run" had the same fault. Now only
  that download is marked "Blocked", with a reason, and the others carry on. It
  becomes ready again by itself if the person or the file comes back. Other errors,
  such as a database failure, are still shown as errors.

## Different from the plan

The plan had the album window show "You requested this" straight after a request.
The window closes after a request, so the line appears the next time the album is
opened.

## Checks

| Check | Result |
| --- | --- |
| Server tests | 6,485 pass |
| Client tests | 4,585 pass |
| Script tests | 758 pass |
| Lint, build and policy checks | Pass |
| Database tests | 740 of 748 pass, 1 skipped; see below |
| Browser tests | 245 of 246 pass; see below |
| Real-app check | Pass |

In the real-app check, one person had a saved personal folder and Settings held
an old folder entry. Three albums, each wanted by two people, all landed in the
shared folder with one search and one transfer each. An album in the old personal
folder was still in the library when someone new asked for it: nothing was
downloaded and the file did not move. The admin saw all three names. The check
used a stand-in for slskd and metadata loaded in advance.
**Live Soulseek and live MusicBrainz were not used.**

The tests that did not pass in the full run:

- Two database tests and one browser test fail on Windows, as they did before
  this work: creating a backup (one of each) and `postgres-startup-server`.
- Five database tests timed out while everything ran at once. They are in
  `music-queue-automatic-library-add`, `operator-track-delivery-recovery` and
  `operator-track-catalog`. All pass on their own. The one in
  `operator-track-catalog` failed once more on a rerun, then passed three times.
  Repeating its delivery step 169 times failed once, because the test's database
  connection timed out.

Not run: the tests that run inside the Docker image (`test/native`), restoring an
old backup, upgrading a real installation, and
`npm run validate:docker-controlled-provider-pipeline`.

## Known limits

- **One song, two people, at different times.** If someone asks for a single song
  that another person already received, Harmoniarr may download it again and then
  stop, because the file already exists. An admin sees it as blocked and nothing
  is overwritten, but the second person's request stays open. This was already so
  for people without a personal folder; it now applies to everyone. It was found
  by reading the code and has not been reproduced. Full albums are not affected.
- **Followers who arrive second are not listed.** If someone has already asked for
  an album, a follower of the artist gets no request of their own, so no name.
- **Plex decides who can play what.** The names are a record, not a permission.

## When upgrading

- Nothing needs to be done. New albums go to the shared folder from the first
  start.
- Old personal folders can stay where they are. Moving them by hand was not
  tested, and single songs delivered there could be asked for again.
