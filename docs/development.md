# Development

How the code is laid out, and the rules it keeps. [Contributing](../CONTRIBUTING.md) has the commands to
run it.

```mermaid
flowchart LR
    APP[Android app] <-->|app key| WK[Your Cloudflare Worker]
    HC[Health Connect] --> APP
    WK <--> DB[(D1 database)]
    WK -->|weekly copy, if on| R2[(R2 storage)]
    WK -->|if a key is set| CL[Claude API]
    PARTNER[Partner's browser] -->|link and PIN| WK
    CRON[Every half hour] --> WK
```

- `worker/` is the server: a Cloudflare Worker in TypeScript, with [Hono](https://hono.dev), a D1
  database and tests in Vitest.
- `app/` is the Android app: Expo and React Native. `app/android/` is generated and not in Git; native
  settings belong in `app/app.json`.

## The server

| File in `worker/src` | What it decides |
|---|---|
| `index.ts` | The routes for a day, the partner page, and the night's work |
| `clock.ts` | What day it is, in the person's time zone |
| `config.ts` | Every setting and its default |
| `settings.ts` | Checking and saving settings, first-time setup |
| `status.ts`, `streak.ts`, `stake.ts` | Day status, closing, the streak, fines |
| `targets.ts` | Starting targets, and the limits nothing goes past |
| `plan.ts`, `progression.ts`, `swaps.ts` | Which session is next, how it steps up, and stand-ins for missing equipment |
| `workouts.ts`, `workoutRoutes.ts` | Changing a workout while it is being done |
| `history.ts`, `records.ts`, `analytics.ts` | Past workouts, personal records, sets per muscle |
| `library.ts`, `library.json`, `exercise-names.json` | The exercise library, and matching names to it |
| `budget.ts`, `supplements.ts`, `fasting.ts`, `maintenance.ts` | What their names say |
| `claude.ts`, `brief.ts`, `review.ts` | The AI coach's three jobs and their instructions |
| `summary.ts` | The weekly review without an AI key |
| `page.ts`, `pin.ts`, `access.ts` | The partner page and what protects it |
| `hevy.ts`, `backup.ts` | Importing from Hevy; export and weekly copies |

`worker/scripts/server.mjs` is every command an owner runs. `wrangler.jsonc` is public and holds
nobody's ids; each owner's own values are in `server.json`, which Git ignores, and a deploy puts the
two together (`scripts/config.mjs`).

## The app

| File in `app/src` | What it does |
|---|---|
| `Welcome.tsx`, `connection.ts` | The first screens, and which server this phone uses |
| `DayContext.tsx` | The day on screen, shared by every tab |
| `screens.tsx`, `cards.tsx` | Home, Train and Eat, and the cards on them |
| `Player.tsx`, `workoutSync.ts`, `outbox.ts` | The workout screen, and keeping changes until they are sent |
| `Progress.tsx`, `Profile.tsx`, `History.tsx`, `Analytics.tsx` | Progress and past training |
| `Settings.tsx` | Settings, and the Away page |
| `notifications.ts`, `supplementReminders.ts`, `cadence.ts` | What rings, and when |
| `nav.ts`, `links.ts` | Moving between screens, and where a tapped reminder leads |
| `theme.ts`, `ui.tsx` | Colours, fonts and shared parts |

## Rules worth knowing before you change something

- **The server decides and the app shows.** The app never works out a status, a streak or a target
  again.
- **Settings are versioned by date.** `Config.get(key, date)` gives what was in force that day, so the
  past is judged by the rules it had. Rules change on Mondays; foods and targets the next day.
- **Every route that changes a day** refuses a locked one (`isLocked`). If it changes what a closed day
  was closed on, it returns through `reopenIfUnearned`.
- **The night's work** (`nightly`) must be safe to run twice, and one job failing must not stop the
  others.
- **A new table** goes in `BACKUP_TABLES` or in the test's list of exceptions. A test fails otherwise.
- **Every session in the starter plan** must be doable with no equipment. A test checks it.
- **Database changes only add** within a major version, so the last release still works with an updated
  database. One new file in `worker/migrations` per change.
- **Changes to a workout** go through `workoutSync.ts`, never straight to the API, so they keep their
  order and survive no signal.
- **Reminders** are rebuilt only through `syncReminders`. Android allows about 500 alarms an app, and a
  test adds up the schedule.
- **Names ending in `_inr`** are amounts in the owner's own currency. The name is older than the
  setting.
- In the app: `Tap` for anything pressable, `useAction` for a button that waits, `useLoad` for a screen
  that loads, and a font family from `theme.ts`, never `fontWeight`.

## Releasing

For the maintainer. Releases are signed with a key kept outside the repository, and nothing on GitHub
can sign or deploy.

The build reads the file named by `MAKE_ME_FIT_SIGNING`, or
`~/.config/make-me-fit-please/keystore.properties`, with `storeFile`, `storePassword`, `keyAlias` and
`keyPassword`.

1. In a pull request, raise `version` and `versionCode` in `app/app.json`.
2. `cd app && npm run release`. It runs the checks, builds with no server address in it, signs the
   file, and prints its checksum and certificate.
3. Tag the merge commit `vX.Y` and publish `make-me-fit-please.apk` under that same name, so the
   latest-release link always works.
   Attach `make-me-fit-please-licences.txt` too: it holds the licence texts of the code in the app.
4. In the notes, say whether the server must be updated and whether the database changes.
