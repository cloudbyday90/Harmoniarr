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
- **Songs chosen on an artist or album page were never downloaded.** The choice was
  saved, but no request was made. Following an artist could also fail to make
  requests once an album's songs were loaded. Both were older bugs, caused by one
  wrong setting in how the app is put together. Tests did not use that setting, so
  they missed it. A test now makes both choices through the running app.
- **A song the library already has is not downloaded again.** This covers songs
  chosen on an artist or album page and songs typed into the request form. The
  request is marked "In library" straight away. When two people choose the same
  missing song, they share one search, and both requests finish when it arrives. If
  the file is later deleted, songs chosen on a page are searched for again; songs
  typed into the form are not.
- **Switching to another song did nothing.** The request stayed on the first song, so
  the new one never arrived. Now the first request is cancelled and the new pick gets
  its own request and its own search. The same happens when someone switches from a
  song to the whole album, or removes their pick. Songs that already arrived stay in
  the library, and other people's requests are left alone.
- **A song pick blocked the album for everyone.** If one person was waiting for an
  album and another picked a song from it, the search was refused for both. If the
  song was picked first, someone who then followed the artist got no request for the
  album at all. A song picked while the album was downloading also stopped the album
  from being added automatically. Now there is one search, for the album, and the song
  request finishes when that song is in the library. A song that is already downloading
  finishes first. If nobody wants the album any more, the song gets its own search.
- **Joining a running download stopped it from being added.** If a second person started
  wanting an album while it was downloading, or picked a song while a song from the same
  album was downloading, the finished files were not added automatically. Asking while
  the search was still running did the same, and asking before a planned second search
  cancelled that search. Now a latecomer is left out of the running attempt and gets the
  music when it arrives. If it does not arrive, the next search is for everyone.
- **Leaving a running download stopped it from being added.** When several people were
  waiting for the same download and one of them stopped wanting it, the finished files
  were not added automatically. Leaving while the search was still running did the same,
  and leaving before a planned second search cancelled that search. Now the download
  carries on while somebody still wants it, and the person who left is dropped when it is
  over. A cancelled request stays cancelled. If nobody wants it any more, it is not
  added, as before.
- **An album still did not download if somebody had picked a song from it.** The first
  version of the album fix above made the right search, but a later check refused every
  result, so nothing was downloaded. The same check refused a finished song if somebody
  else had picked another song from that album. It now looks only at the people the
  download is for. The tests had missed it because they did not include that check, and
  the real-app check had only looked at the search. Both now follow it to the end.

After the first two song fixes, every test was run again: 6,539 server, 4,593 client and 758
script tests pass, and 740 database and 251 browser tests passed first time. Another
13 database or browser files failed at first and passed on their own; their logs show
dropped or timed-out database connections. Only the three Windows failures listed under
Checks remain. In the real-app check, two more people asked for a song from an album
that had already arrived. Nothing more was searched for or downloaded.

After the leaving fix, every test was run again on a busy computer: 6,543 server, 4,593
client and 758 script tests pass. Of 286 database and browser files, 280 passed the first
time or when run again alone. The other six were:

- the three Windows failures listed under Checks;
- two files that still expected the old behaviour: one expected a shared download to be
  refused when only one person dropped their song, the other expected one database query
  fewer. Both were updated and pass;
- `music-queue-automatic-library-add`, which failed again alone with timed-out database
  connections, and then on its 90-second limit. It passes when it keeps its database
  connections open and has more time. The cause is in the test setup, not in this fix.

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

- **A song that has only just arrived.** The library knows about a new file once a
  scan has seen it, and a scan follows each import. Someone who asks for the song in
  between could still start a second search. Nothing is overwritten.
- **A picked song waits for the album.** While someone is waiting for the whole album,
  the song is not searched for separately, even if the album cannot be found. The
  person who picked the song sees "Queued" until it arrives.
- **Latecomers get what is already on its way.** Someone who joins while an album is
  downloading gets that copy, even if they prefer a higher quality.
- **An album that has started downloading is finished.** Someone who switches from the
  album to one song from it, while the album downloads, still gets the whole album.
- **One song per person on each album.** The screens allow more, but picking two songs
  from the same album blocks the search for both, unless someone else wants the whole
  album. Across everyone, at most two different songs from one album can be searched
  for at once.
- **Picked songs wait for the next regular search,** which runs every 15 minutes. Typed
  requests are searched for straight away.
- **Unsure matches do not count.** If a file could not be matched to a song with
  certainty, the song can still be searched for.
- **Followers who arrive second are not listed.** If someone has already asked for
  an album, a follower of the artist gets no request of their own, so no name.
- **Plex decides who can play what.** The names are a record, not a permission.

## When upgrading

- Nothing needs to be done. New albums go to the shared folder from the first
  start.
- Old personal folders can stay where they are. Moving them by hand was not
  tested. Single songs delivered there count as in the library once a scan has
  matched them.
- Songs people chose earlier on an artist or album page may start downloading,
  because those choices now work.
