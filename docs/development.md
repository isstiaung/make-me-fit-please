# Development

How the code is laid out, and the rules it keeps. [Contributing](../CONTRIBUTING.md) has the commands to
run it.

```mermaid
flowchart LR
    APP[Android app] <-->|app key| WK[Your Cloudflare Worker]
    HC[Health Connect] --> APP
    WK <--> DB[(D1 database)]
    WK -->|weekly copy, if on| R2[(R2 storage)]
    WK -->|if a key is set| CL[The AI provider]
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
| `text.ts` | Every word the server says to a person |
| `config.ts` | Every setting and its default |
| `units.ts` | Kilograms or pounds in everything the server writes |
| `settings.ts` | Checking and saving settings, first-time setup |
| `status.ts`, `streak.ts`, `stake.ts` | Day status, closing, the streak, fines |
| `targets.ts` | Starting targets, and the limits nothing goes past |
| `starters.ts` | The plans to start from, and switching between them |
| `plan.ts`, `progression.ts`, `swaps.ts` | Which session is next, how it steps up, and stand-ins for missing equipment |
| `workouts.ts`, `workoutRoutes.ts` | Changing a workout while it is being done |
| `history.ts`, `records.ts`, `analytics.ts` | Past workouts, personal records, sets per muscle |
| `library.ts`, `library.json`, `exercise-names.json` | The exercise library, and matching names to it. A test writes the [list of exercises without a picture](exercises-without-a-picture.md) from it |
| `budget.ts`, `supplements.ts`, `fasting.ts`, `maintenance.ts` | What their names say |
| `coach.ts` | The one place that asks an AI: Claude through its own library, any other provider in OpenAI's chat format. Checks every answer |
| `food.ts`, `brief.ts`, `review.ts` | The AI coach's three jobs and their instructions |
| `summary.ts` | The weekly review without an AI key |
| `page.ts`, `pin.ts`, `access.ts` | The partner page and what protects it |
| `web.ts`, `esc.ts` | The top and base styles every web page shares, and making text safe to put in one |
| `hevy.ts`, `backup.ts` | Importing from Hevy; export and weekly copies |

`worker/scripts/server.mjs` is every command an owner runs. `wrangler.jsonc` is public and holds
nobody's ids; each owner's own values are in `server.json`, which Git ignores, and a deploy puts the
two together (`scripts/config.mjs`).

## The app

| File in `app/src` | What it does |
|---|---|
| `text.ts` | Every word the app shows |
| `units.ts` | Kilograms or pounds, for showing and for typing in |
| `Welcome.tsx`, `Scanner.tsx`, `connection.ts` | The first screens, reading the code setup draws, and which server this phone uses |
| `CodeCamera.tsx`, `modules/code-scanner` | The camera that reads that code on Android: our own small native module, so that Google's ML Kit stays out. `CodeCamera.ios.tsx` uses `expo-camera`, which `package.json` keeps out of the Android build |
| `day.ts`, `DayContext.tsx` | The day on screen, shared by every tab: what is stored, what is still being saved, what went wrong |
| `useLoad.ts`, `load.ts` | Loading everything else, with one way to wait, fail and try again |
| `screens.tsx`, `cards.tsx` | Home, Train and Eat, and the cards on them |
| `Player.tsx`, `workoutSync.ts`, `outbox.ts` | The workout screen, and keeping changes until they are sent |
| `timer.ts`, `rest.ts`, `clock.ts` | The set clock and the rest between sets, and clocks that redraw only themselves |
| `Progress.tsx`, `Profile.tsx`, `History.tsx`, `Analytics.tsx` | Progress and past training |
| `Settings.tsx`, `CoachSettings.tsx` | Settings, and the Away page |
| `notifications.ts`, `supplementReminders.ts`, `cadence.ts` | What rings, and when |
| `nav.ts`, `links.ts` | Moving between screens, and where a tapped reminder leads |
| `theme.ts`, `ui.tsx` | Colours, fonts and shared parts |
| `motion.ts` | How things move: speeds, curves, less motion, and the light buzz |

`app/android` is generated and not kept, so a change to it goes in `app/plugins` (the launch screen's colour
is one), and Android code of our own in `app/modules`.

## Rules worth knowing before you change something

- **The server decides and the app shows.** The app never works out a status, a streak or a target
  again.
- **Words live in one file on each side**, `app/src/text.ts` and `worker/src/text.ts`, and the code asks for
  them by name: `say.settings.saveTheOrder`. A sentence with a number in it is a small function there, so
  one and many can be worded apart. A test fails when a screen or an answer has words of its own. Not in
  them: plans, exercises, what the coach is told, and the setup commands.
- **Everything is stored in kilograms, centimetres and kilometres.** Turn it into words with `units.ts`,
  on both sides, and never write "kg" yourself.
- **A request has very little time.** Cloudflare's free plan allows 10 ms of work for each one, not
  counting waiting. So a route uses the settings already loaded for it (`c.get("cfg")`), sends its
  database statements in one `batch`, picks the fields it needs out of stored JSON in SQL, and leaves out
  years it does not show. What `Config.get` returns is shared: never change it.
- **Settings are versioned by date.** `Config.get(key, date)` gives what was in force that day, so the
  past is judged by the rules it had. Rules change on Mondays; foods and targets the next day.
- **Every route that changes a day** refuses a locked one (`isLocked`). If it changes what a closed day
  was closed on, it returns through `reopenIfUnearned`.
- **The night's work** (`nightly`) must be safe to run twice, and one job failing must not stop the
  others.
- **A new table** goes in `BACKUP_TABLES` or in the test's list of exceptions. A test fails otherwise.
- **Every session in the home plan** must be doable with no equipment. A test checks it.
- **Database changes only add** within a major version, so the last release still works with an updated
  database. One new file in `worker/migrations` per change.
- **Changes to a workout** go through `workoutSync.ts`, never straight to the API, so they keep their
  order and survive no signal.
- **A request that adds something** carries an id, and one that ticks something says what it should be, so
  sending it again after a lost answer changes nothing. The server still takes both without, from an older app.
- **Today** is `todayKey()` from `dates.ts`, never the phone's own date. Small files are saved through
  `savedFile.ts`, and leaving a server goes through `leave.ts`: anything new kept for a server is cleared there.
- **A new column that holds JSON** goes in `BACKUP_JSON`, so a damaged backup is refused.
- **Reminders** are rebuilt only through `syncReminders`. Android allows about 500 alarms an app, and a
  test adds up the schedule.
- **Names ending in `_inr`** are amounts in the owner's own currency. The name is older than the
  setting.
- **State with rules is a machine.** `day.ts`, `load.ts`, `timer.ts`, `outbox.ts`, `connection.ts` and
  `nav.ts` are plain functions from a state and an event to the next state, tested in `app/test`
  without a phone. When two `useState`s can disagree, make them one value with a `status`, there or in
  the component.
- **Nothing on screen moves by itself.** What arrives late has its space kept, or goes at the bottom
  (`Notice`, `RestBar`), so a button is never pushed from under a finger.
- **Movement** takes its speed and curve from `motion.ts`, changes only `transform` and `opacity`, and
  asks `useReducedMotion` first: with animations removed on the phone, things fade or change at once.
  Tabs and days switch without any, because that happens all day long.
- **`useLoad` with `keep`** shows a page's last version at once and refreshes behind it. Only for pages
  that are read, never for a form: it would save old values over new ones.
- **Tabs sleep under a page** (`Activity` in `App.tsx`): their state is kept and their effects stop, then
  run again. An effect in a tab must be safe to run twice.
- In the app: `Tap` for anything pressable (`flat` when it runs from edge to edge), `useAction` for a button that waits, `useLoad` for a screen
  that loads, and a font family from `theme.ts`, never `fontWeight`. Big text with letters in it uses
  `headline(size)`, which leaves room for the tails of g and y.

## Seeing how screens cope

With the local server running, `cd worker && npm run sample -- worst` replaces what is in it with the
longest names every field accepts, counts of 1 and of thousands, and three years of history.
`npm run sample -- empty` is a server nobody has set up. Both only ever touch this computer. Look at a
changed screen with each, and with Android's font size at its largest.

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
