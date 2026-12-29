# Contributing

Pull requests are welcome: fixes, more starter plans, more foods, support for more phones and
watches. For anything bigger than a fix, open an issue first and say what you want to change. It
saves you building something that doesn't fit.

There is no iPhone version to download. You can [build one yourself](docs/runbooks/build-for-iphone.md), without
reminders or watch data for now. Help with those parts is welcome.

## Getting it running

You need Node.js 22.12 or newer, and for the app a JDK 17 or newer and the Android SDK, with
`ANDROID_HOME` set to its folder.

In one terminal, a server on this computer:

```bash
cd worker && npm ci
echo 'APP_TOKEN=local-test-key' > .dev.vars
npm run db:local && npm run dev
```

In a second one, from the project's folder and with an emulator running, the app:

```bash
cd app && npm ci
npx expo prebuild -p android && (cd android && ./gradlew installDebug)
EXPO_PUBLIC_API_URL=http://10.0.2.2:8787 EXPO_PUBLIC_APP_TOKEN=local-test-key npx expo start
```

Then open **Make Me Fit** on the emulator. `10.0.2.2` is how the emulator reaches your computer.

## What a pull request needs

- **`npm run check` passes** in both `worker` and `app`. A change to a rule comes with a test.
- **Changes to screens were tried** on a phone or emulator. Say which, and add a screenshot.
- **Guides match.** If a button, message or command changed, its page in `docs/runbooks` does too.
- **Comments say why, not what.**

## Exercise pictures

[These exercises](docs/exercises-without-a-picture.md) still need a picture. To add one:

1. **Use only a picture you made, or one that is CC0** (free for anyone to use). Say in the pull request where it
   comes from. A picture found on the web or in another app is not fine, even if you redraw it closely.
2. **Make two WebP files of the same size,** `0.webp` for the start and `1.webp` for the end, on a black background
   and no more than 640 pixels on the longest side. A hold needs only `0.webp`.
3. **Put them in a new folder** in `worker/public/exercises`, named after the exercise, like `cable-crunch`.
4. **Point to them in `worker/src/library.json`:** set `picture` to the folder's name and `images` to 1 or 2.
5. **Bring the list up to date:** run `npx vitest run library -u` in `worker`.
6. **Add a line to [THIRD-PARTY.md](THIRD-PARTY.md)** if somebody else made the picture.

## Ground rules

- **One person per server.** No accounts, and no central service.
- **Nothing is sent anywhere** the owner did not set up: no analytics, no crash reports. Check what a new
  package brings with it: Google's ML Kit, for one, reports to Google.
- **Safe limits stay in code.** The calorie floor, the protein range and the pace limits are in
  `worker/src/targets.ts`, and no setting or coach can go past them.
- **The server decides, the app shows.** Day status, streak and fines are worked out in
  `worker/src/status.ts`, `streak.ts` and `stake.ts`, and nowhere else.
- **Works without an AI key.** Anything the coach does needs a plain way to do without it.

[Development](docs/development.md) has the layout of the code and the rules it keeps.

## Licence

By contributing, you agree your work is released under the [MIT licence](LICENSE), like the rest of
the project.
