# Menu, search and album labels: design

Date: 2026-12-25. Status: **approved 2026-12-25 and built**. This is step 2 of the
[request design](REQUEST_PIPELINE_DESIGN.md). See the
[build plan](superpowers/plans/2026-12-25-request-screens.md) and the
[outcome](REQUEST_SCREENS_OUTCOME.md).

## Why

Requests now search and download by themselves, but the screens do not show it.
Plex users should be able to find an album, ask for it, and see what is
happening. Today they cannot rely on any of the three.

## What is wrong today

| Problem | How we know |
| --- | --- |
| Search finds an album by its title only if the artist has the same name. Artist names work. | Ran the same search on MusicBrainz: "The Bends" gives 0 results |
| "Requested" disappears when the page reloads, and cards never show "In library" | Code |
| My Requests says "Searching" while an album downloads and after it has arrived | Code |
| My Requests looks up covers with the wrong ID, so matched albums show no cover | Code |
| Plex users are offered a Soulseek search that only admins may use | Code |
| "See all" on new releases, and the jobs counter in the top bar, send Plex users back to Home | Code |
| The owner has no menu link to Search | Code |

## What will change

**1. Search that works.** One box finds artists and albums. Each album appears
once, not once per edition. Words can be the title, the artist or both, so
"the bends", "radiohead bends" and "the bends by radiohead" all work. When many
albums share a title, the ones with the most editions come first, because famous
albums are reissued often.

The search box in the top bar only knows albums Harmoniarr has already seen. It
gets a "Search all music" choice that opens the Search page with the same words.

**2. One set of labels** on Search, artist pages, Home and new releases:

```
[cover]        [cover]        [cover]          [cover]
The Bends      Kid A          OK Computer      Amnesiac
[ Request ]    Requested      Downloading      In library
```

| Label | Meaning |
| --- | --- |
| Request | You can ask for it |
| Requested | You asked, and the search is still going or waiting |
| Downloading | Your album is downloading or being added |
| In library | A complete edition is in the library |

My Requests uses the same labels, plus **Needs help** when an album is stuck and
**Cancelled**. An album that needs help still says "Requested" on other pages,
because pressing Request again would not move it.

If someone else asked for an album, you still see "Request", and pressing it
joins their download. The page never reveals that someone else asked.

**3. A shorter menu for Plex users:** Home, Search and My Requests. Discover
stays as a button on Home. "See all" opens a new-releases page they can use.
The jobs counter is hidden for them.

**4. The owner's side.** Search joins the menu, with the Soulseek search as a
second tab for admins only. Missing Music opens with the list, and its summaries
are folded away below it.

## Approaches considered

**Labels**

1. **The page asks the server about the albums on screen (chosen).** One small
   lookup, always right after a reload, and the server only ever answers for the
   person asking.
2. **Remember requests in the browser.** Simpler, but it cannot know what is in
   the library and is wrong on a second device.
3. **Add the label to every existing list.** Fewer lookups, but five separate
   places to change and keep in step.

**Album search**

1. **Ask MusicBrainz for albums, then sort by exact match and number of editions
   (chosen).** Tried on nine real searches, including "the bends by radiohead" and
   "ac/dc back in black". The expected album came first every time but one: Daft
   Punk's Discovery came third, behind two other well-known albums with that
   title.
2. **Only fix the title search.** Daft Punk's Discovery was not in the first 100
   results.
3. **Group editions in the browser.** Popular albums fill the whole page with
   their own editions.

## Limits we accept

- Spelling has to be right. MusicBrainz does not guess.
- MusicBrainz is sometimes busy. The page then says so and offers another try.
- If an album's files are deleted after Harmoniarr downloaded it, the person who
  asked still sees "In library".
- An album that is only partly in the library shows "Request".
- "Needs help" can appear for a few seconds while results are being judged.

## Not included

Quotas, approvals, a new Home page, changes to following artists, a Library menu,
opening an album by its cover on Home, and new wording inside the request details
page beyond its main label. Old links to Missing Music keep working for Plex
users; it is only removed from their menu.

## How we will know it works

1. Searching "the bends" shows Radiohead's album first, once.
2. Asking for it changes the card to "Requested", and it stays after a reload.
3. While it downloads the card says "Downloading", then "In library", on every
   page and in My Requests.
4. A second person sees "Request" for that album while it downloads.
5. A Plex user sees three menu items and never lands on a page that sends them
   back to Home.
6. The owner reaches Search from the menu, and Missing Music starts with the list.

Automated tests cover each case. The full path is then checked once in the real
app against the controlled test provider, not live Soulseek, plus a few real
MusicBrainz searches.
