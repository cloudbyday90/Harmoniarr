# One shared music folder: design

Date: 2026-12-24. Status: **approved 2026-12-24**. See the
[build plan](superpowers/plans/2026-12-24-single-music-folder.md) and the
[outcome](SINGLE_MUSIC_FOLDER_OUTCOME.md).

## Why

Harmoniarr keeps one download per album, shared by everyone who asked for it.
Personal folders work against that: a shared album can only sit in one person's
folder. Most people never had a personal folder anyway, because Plex imports do
not create one.

## What will change

1. **Every new album goes to the shared music folder**, even for someone who has
   a personal folder set today.
2. **Personal folders disappear from Settings**, under both Users and Media
   storage.
3. **An album shows who asked for it.** Each person sees "You requested this" on
   albums they asked for. Admins also see "Requested by alice, bob".
4. **Two people sharing a download of single tracks** both get their track in the
   shared folder instead of in separate ones.

Following an artist creates requests too, so followers count as having asked.
This matches the request pages.

## What will not change

- **No files are moved.** Personal folders are inside the music folder, so their
  albums are still scanned and still count as in the library.
- **Plex decides who can play what.** The link is a record of who asked, not a
  permission.
- Only admins receive other people's names. The server leaves them out for
  everyone else, so hiding them does not depend on the page.

## Approaches considered

1. **Send everything to the shared folder where the folder is chosen (chosen).**
   Only two places in the server decide the folder. Saved folder names stay in
   the database, unused, so nothing is lost and old backups still restore.
2. **Also delete the saved folder names.** Tidier, but it cannot be undone and
   needs a database change that touches the library locking rules.
3. **Only hide the settings.** Smallest, but people who already have a folder
   would keep getting albums there.

## Limits we accept

- If the upgrade happens while a shared single-track download is half copied, it
  starts again in the shared folder and the old copy stays. (Changed while
  building: the first version left this to an admin, who had no way to do it.)
- After an admin requests an album for someone, the new name appears the next
  time the album is opened.

## Not included

Moving old files, a "my albums" filter, the Request button's wording, and album
card states. The last two belong to step 2.

## How we will know it works

1. Someone with a personal folder requests an album. It lands in the shared
   folder and nothing already in their folder moves.
2. An album in an old personal folder is still "In library" when requested.
3. Two people each want a different track. Both tracks land in the same album
   folder, and each request is fulfilled.
4. Two people ask for one album. Each sees "You requested this", and an admin
   sees both names.
5. Someone who is not an admin gets no names from the server.
