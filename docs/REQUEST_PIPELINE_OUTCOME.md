# Requests that always work: outcome

Date: 2026-12-24. Step 1 of the [design](REQUEST_PIPELINE_DESIGN.md), built from
the [plan](superpowers/plans/2026-12-24-request-pipeline.md) on local `main`.
Step 2 (menu and album cards) has not been started.

## What works now

- Requesting an album that Harmoniarr does not know fetches its details from
  MusicBrainz, saves the request and starts the search. No admin is needed.
- A clear match downloads and is added to the library, including for artists
  nobody follows.
- Albums are matched by ID. Requests typed by hand match only an exact artist
  and title; otherwise they say "Needs review".
- One album means one download, whichever edition people ask for and whether
  they request it or follow the artist.
- Asking again shows the existing request, and repairs it if it was stuck.
- When one person cancels, the download continues for the others.

## Faults found while testing

The real-app check and two code reviews found faults that the first version, or
the code before it, had. These are fixed:

| Fault | Now |
| --- | --- |
| A finished download was not added if nobody followed the artist | A request's quality choice no longer blocks the automatic add |
| Albums waited for an admin when the person had no personal folder, which is the default | They are added to the shared library |
| With several albums requested together, only some finished | Every active download is checked, and library adds run one at a time |
| A match could be chosen but never start | The regular check starts the oldest waiting one, if it is still wanted |
| An automatic start that failed kept its album blocked | The match is released if nothing was sent |
| An album could be searched again while it was downloading | It is not searched until that download ends |
| Retries lost track of the match they belonged to | Each retry names its match |

The first two rows change checks the design said would stay the same. Without
them, the main goal could not be met.

## Checks

| Check | Result |
| --- | --- |
| Server tests | 6,496 pass |
| Client tests | 4,597 pass |
| Script tests | 758 pass |
| Lint, build and policy checks | Pass |
| Database tests | 737 of 744 pass, 1 skipped; see below |
| Browser tests | 244 of 245 pass; see below |
| Real-app check | Pass |

The real-app check requested three albums together, each by two people. All three
went from Queued to Fulfilled in about 20 seconds, with one search and one
transfer each. Nobody had a personal folder. It used a stand-in for slskd and
metadata loaded in advance.
**Live Soulseek and live MusicBrainz were not used.**

The tests that did not pass:

- Two need to create a backup, which Windows refuses here. They fail on the
  original code too.
- One startup test (`postgres-startup-server`) fails the same way on the original
  code.
- Four in `music-queue-automatic-library-add` failed after a timeout while
  everything ran at once. The file passes on its own, 8 of 8.

Not run: the tests that run inside the Docker image (`test/native`) and
`npm run validate:docker-controlled-provider-pipeline`.

## Known limits

**Notices and status**

- Someone who joins another person's request, or asks for an album a follower
  already wants, gets no completion notice. The status they see is correct.
- Their request page lists no download candidates.

**Where files go**

- Albums go to the shared library unless the person has a personal folder. An
  album followed by one person and requested by another always goes there.
- A personal folder set under Settings > Media storage still makes the finished
  download wait for an admin. One set on the user's own record does not.
- Harmoniarr records who asked for an album. It does not change who can see it
  in Plex; that depends on the libraries shared with each person in Plex.

**Waiting and retries**

- A rejected transfer is retried after 10 minutes. Other albums cannot start
  during that wait.
- If an admin starts a library add, or the server restarts, just as a download
  finishes, that download may need an admin to add it.
- Once an album's searches are used up, it stays in Missing Music for an admin,
  even if someone new asks for it.
- "Needs review" requests are not searched again by themselves.

## Decided next: one music folder

On 2026-12-24 the owner chose one shared music folder for everyone, with the
people who asked for an album linked to it. Only admins will see names. See the
[design](SINGLE_MUSIC_FOLDER_DESIGN.md) and its plan; it has not been built yet.

## When upgrading

- Older downloads stuck at "Downloading" resume.
- Automatic matches that never started begin at about one a minute, if they are
  still wanted and not already in the library.
- Matches whose start had already failed need an admin to start or reopen them.
