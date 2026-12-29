---
title: Build it for an iPhone
description: Make your own iPhone version from the code, and what will not work in it
audience: [owner]
order: 14
group: Extras
---

# Build it for an iPhone

There is no iPhone app to download. The code can be built for one, on your own Mac, for your own phone.

**Nobody has run this on an iPhone yet.** The project builds as far as Xcode, and the app's own code
bundles for iPhone. If you try it, please [open an issue](https://github.com/isstiaung/make-me-fit-please/issues)
and say what happened.

## What works, and what does not

| Should work | Does not work without new code |
|---|---|
| Weighing in, food, supplements and closing the day | Every reminder, and the wake-up alarm |
| Workouts, routines, records and the exercise library | The sound when a rest ends |
| Progress, photos and settings | Steps, sleep and runs from a watch |
| The coach, if your server has an AI key | The home screen widget |

Reminders are half of what the app does. Without them, set your own in the Clock or Reminders app. The
switches for them still show in Settings, and do nothing.

## What you need

- A Mac with Xcode 26.4 or newer, and an iPhone on iOS 16.4 or newer.
- Node.js 22.12 or newer, and [CocoaPods](https://cocoapods.org).
- An Apple Account. A free one works, but the app stops opening after 7 days and has to be built again.
  With a paid Apple Developer membership it lasts a year.
- Your server's address and app key from [setup](./set-up-your-server.md).

## Steps

1. Get the code and its packages:

   ```bash
   git clone https://github.com/isstiaung/make-me-fit-please.git
   cd make-me-fit-please/app
   npm ci
   ```

2. Open `app.json` and change `bundleIdentifier`, under `ios`, to a name of your own, such as
   `com.yourname.makemefit`. Apple lets only one account use each name.
3. Make the Xcode project:

   ```bash
   npx expo prebuild -p ios
   open ios/*.xcworkspace
   ```

4. In Xcode, open **Settings**, then **Accounts**, and sign in with your Apple Account. Then pick
   **MakeMeFit** in the list on the left, open **Signing & Capabilities**, and choose your name under
   **Team**.
5. Connect the iPhone with a cable and tap **Trust** on it. Turn on **Developer Mode** in the iPhone's
   **Settings**, under **Privacy & Security**. It restarts.
6. Build the app and put it on the phone:

   ```bash
   npx expo run:ios --device --configuration Release
   ```

7. The first time, the iPhone refuses to open it. In **Settings**, open **General**, then
   **VPN & Device Management**, and trust your own account.
8. Open the app and tap **Scan the code**, or type the server address and the app key and tap **Connect**.

## Updating it

Fetch the new code with `git pull`, then do steps 1 (only `npm ci`), 3 and 6 again. `prebuild` can write over
what you chose in Xcode, so check the **Team** each time.

With a free account, do step 6 again every 7 days. Installing over the old app keeps what is on the phone. **Do
not delete the app first**: that deletes the progress photos, which are only on the phone. Everything
else is on your server.

## It did not work

- **"pod: command not found"?** CocoaPods is not installed.
- **"No profiles for … were found", or the name is not available?** Choose another `bundleIdentifier`,
  run step 3 again, and check that a **Team** is chosen.
- **The iPhone is not in the list?** Unlock it, use a cable, and check that **Developer Mode** is on.
- **It opens and closes at once, after some days?** The 7 days are over. Do step 6 again.
- **Something Android-only broke the app?** Every such part should be behind a check of `Platform.OS`.
  [Development](../development.md) says where things are. A fix is welcome.
