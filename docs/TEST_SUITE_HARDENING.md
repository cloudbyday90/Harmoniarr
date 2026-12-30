# Test suite hardening

December 26, 2026. Baseline main: `01ab833`. This records why the database and
browser tests failed at random, what changed, and what was measured.

## Running every database and browser test

`npm run test:database` builds the client and runs all of them, three files at a
time. After a first build, `node scripts/run-database-tests.js` skips that step.

| Option | Use |
| --- | --- |
| `--concurrency=2` | Run fewer files at once |
| `--match=worker-lifetime` | Run only files whose name contains this text |
| `--show-failures` | Also print the output of each file that failed or was unstable |

Set `HARMONIARR_INTEGRATION_MEDIA_IMAGE` to a Harmoniarr image when ffmpeg and
ffprobe are not installed; otherwise the tests that need them are skipped, and
listed as skipped. Every file's output is kept in `.tmp/database-tests/`.

A file that fails runs again on its own, after the others. If it then passes it
is reported as **unstable**, both outputs are kept, and the command still fails.
A second try never turns a failure into a success.

`npm run validate` and the serial and coordinated commands are unchanged. The
`Validate Repository` job on GitHub uses this command for its integration tests,
one file at a time.

## Why tests failed at random

**Docker Desktop loses new connections.** On Windows it sometimes accepts a new
connection to a container and never passes it on. The database stays healthy and
the client waits until its own time limit. About 5 in 10,500 new connections
were lost while measuring, and more in bursts while other projects started
containers. A longer limit does not help: a lost connection never recovers.
This is the likely cause of the `startup_dispatched` failures that the
[reset investigation](POSTGRES_FIXTURE_RESET_DESIGN.md) left open.

**One timeout failed the tests after it.** A test that reaches its limit fails
at once, but its scenario keeps running. The next scenario then shared its
environment and database pool, or was refused.

**Some limits were close to normal running time.** One test held nine cases and
took 80 of its 90 seconds in a full run.

**The real error was often hidden.** 267 checks in 52 files compare only a
status, so a failure said `500 !== 202` and nothing else.

## What changed

- **Connections stay open.** The test pool keeps a connection for 60 seconds
  instead of 1, and for 7,500 uses instead of 25. One file went from 117 new
  connections to 12. This replaces the values in the reset design.
- **One server for a full run.** Files copy one prepared database instead of
  each starting a server. Each scenario still gets its own database and pool.
- **A relay checks each connection first.** It asks PostgreSQL the one-byte
  question a client may ask before anything else. If no answer comes within half
  a second it opens another connection. It acts only before a test has sent
  anything, never repeats a query, and the summary says how often it was needed.
- **A server that cannot be prepared is replaced once.** This happens before any
  test has run, and the run says so. A second failure stops the run.
- **Scenarios take turns.** The next one waits for the one still running and says
  so. After 45 seconds it fails, naming the scenario in its way.
- **Slow tests have room.** The nine cases are nine tests. The delivery tests
  check sound files in one open container instead of starting one for each
  check. A full run allows 180 seconds for each test unless
  `HARMONIARR_INTEGRATION_SCENARIO_TIMEOUT_MS` is set. This limit stops a test
  that hangs; the connection limit stays at 10 seconds.
- **Failures show their cause.** A failed scenario lists the last five error
  answers from its server: method, path, status, public code and message. It
  never prints other parts of a body, or a query.

## What still uses its own server or an empty database

Nine files check the server, its driver, or how a server fails, and keep their
own. Ten files start from an empty database, so a real first installation stays
covered.

## Choices not taken

- **A prepared database for each file.** It saved about 1.5 seconds a test but
  cost 3 to 5 seconds a file.
- **Repeating a failed query or test silently.** It would hide real faults.
- **Running the tests in a container.** It avoids Docker Desktop's connections,
  but many tests start containers of their own and check Windows paths.

## Results

All three runs used one Windows machine with other projects running. Their load
differed, so the times show the scale of the change, not an exact speedup.

| Run | Files | Time | Failed only on the first try | Failed twice |
| --- | ---: | ---: | --- | --- |
| Before | Not recorded | about 158 min | Not recorded | Not comparable |
| One server, no relay | 286 | 32 min | 2 files | 5 files |
| Everything above, on a busier machine | 286 | 41 min | None | 3 files |

The last run passed 1,049 of 1,054 tests and skipped 1, `media-linux-socket`. The
run before it had 1,046 tests; the difference is the nine cases that were one
test. The relay replaced 8 of about 3,600 new connections, and none failed.

The three files that failed twice:

- `postgres-startup-server` expected the application pool to have no wrapper. The
  pool has had one since its checkout limit was added on October 27. The check is
  corrected, and all four tests then passed in two runs at once. In the second
  try of the full run another test in this file also failed, when a diagnostic
  command passed its deliberate two-second limit on the busy machine. That limit
  is unchanged, so this can happen again.
- `auth-settings-recovery` and `operator-ui-smoke` each create a backup. The
  application flushes the backup folder to disk, and Windows refuses that for a
  folder (`EPERM`). The [backup design](BACKUP_DIRECTORY_SYNC_DESIGN.md) rejects
  ignoring this, so both still fail on Windows and a full run there is not clean.

## Known limits

- The nine files with their own server do not use the relay, so a lost
  connection can still fail one of them.
- The relay belongs to the full-run command. A file run directly with
  `node --test` connects through Docker Desktop as before.
- The application does not record the cause of an unexpected error, so the listed
  answer for a status 500 is only `internal_error`.
