# Menu, search and album labels: outcome

Date: 2026-12-25. Built from the [design](REQUEST_SCREENS_DESIGN.md) and its
[plan](superpowers/plans/2026-12-25-request-screens.md) on local `main`.

## What works now

- **Search** has one box for artists and albums. "The Bends" finds Radiohead's
  album first, once. The words are in the address, so links, reloads and Back
  work. The top bar can open Search with the same words.
- **Album labels** are the same on Search, artist pages, Home and new releases:
  Request, Requested, Downloading, In library. They survive a reload.
- **My Requests** shows the real progress, and the covers.
- **Plex users** have three menu items: Home, Search and My Requests. "See all"
  opens a new-releases page they can use. Links meant for the owner take them to
  New releases or My Requests instead of Home.
- **The owner** has Search in the menu, with Soulseek as a second tab. Missing
  Music opens with the list, and its summary is folded away below it.

There is no database migration and no new setting.

## Faults found while testing

| Fault | Found by | Now |
| --- | --- | --- |
| Joining an album said "Someone already requested" it, and the server sent that person's name to the browser | Review | It says "Requested", like any other request. No name is sent |
| Picking an album in the top bar opened a broken artist page. Older | Review | It opens Search with that album |
| Picking an edition in the top bar could find nothing | Review | It searches for the album's title |
| The top bar's highlight could jump to another result while loading | Review | Loading clears it |
| Up to ten loosely related artists pushed the albums off the screen | Real-app check | Five are shown, with "Show all" |
| Every Plex user saw a red "Unavailable" badge, because only owners may read the health information. Older | Real-app check | The badge is hidden for them |
| The Soulseek tab always said "Status unknown", and a search could end without its last results. Older | Real-app check | Both work |

## Fixed afterwards

- **Albums with poor tags were downloaded again.** An album whose songs had no
  usable tags was added but never counted as in the library, so anyone who asked
  later stayed on "Requested" and the album was downloaded again. One song with a
  different title in its tags could do the same. Scans now also use what the
  import recorded: which album, and which song, each file is. Tags still win when
  they name a song on that album. If the files are deleted, the album can be asked
  for again. No music file is changed.
- **Songs could be saved under each other's names.** Files were named in the order
  the other person's computer listed them. They are now matched by the number and
  title in their file names, and that order is used only when the names say nothing.

In the real app with untagged songs, someone who asked after the album arrived saw
In library at once, after one search and one download. An album imported earlier is
put right by the next library scan, as long as its import record is still kept
(at least 90 days by default).

## Different from the plan

- Some words on the owner's phone menu are shorter and smaller, so that all seven
  items fit at 360 px.
- The last three faults in the table were not part of the plan.

## Checks

| Check | Result |
| --- | --- |
| Server tests | 6,514 pass |
| Client tests | 4,593 pass |
| Script tests | 758 pass |
| Lint, build and policy checks | Pass |
| Database tests | 746 of 749 pass, 1 skipped; see below |
| Browser tests | 253 of 254 pass; see below |
| Real-app check | Pass |

In the real-app check, two Plex users asked for the same album. The first saw
Requested, Downloading and In library. The second still saw "Request" while it
downloaded, joined it, and was told nothing about the first. A third person, who
never asked, saw In library afterwards. There was one search and one download.
The owner then searched Soulseek and searched MusicBrainz for a real album.

The check used a stand-in for slskd, and the album was loaded in advance.
**Live Soulseek was not used.** MusicBrainz was used for real, for that one search
in the app and for four searches against the server code.

The three tests that did not pass fail on Windows, as they did before this work:
creating a backup (one database test and one browser test) and
`postgres-startup-server`. The browser tests, and the 20 database files about
requests, were run again after the last fixes.

Not run: the tests that run inside the Docker image (`test/native`) and upgrading
a real installation.

## Known limits

- An album the owner adds by hand with too many or too few songs is still
  recognised only by its tags. Automatic downloads never add such an album.
- Songs that an earlier version saved under another song's name keep that name.
- An album that MusicBrainz could not identify when it was requested shows
  "Request" on its card after a reload, while My Requests says "Needs help".
- Labels are read when a page opens. If someone else's copy arrives meanwhile, the
  card keeps saying "Request" until a reload. Pressing it is harmless.
- On a phone, the five artists still take three rows before the albums.
- Search text over 200 characters gives an error that "Try again" cannot fix.
- Screen readers are not told when a search finishes, and "Try again" loses the
  keyboard position.
- A label can disappear when MusicBrainz merges two albums.
- Some covers in My Requests can stay empty.
- When there are no new releases, the page tells Plex users to monitor more
  artists, which they cannot do.
- Some of the owner's notifications about Soulseek users link to a page that does
  not exist. This is older.

## When upgrading

Nothing needs to be done. Old links to the menu pages keep working.
