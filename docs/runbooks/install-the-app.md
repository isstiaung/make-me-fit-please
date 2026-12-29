---
title: Install the app and connect it
description: Get the app on your phone and point it at your server
audience: [owner]
order: 2
group: Start here
---

# Install the app and connect it

## What you need

- An Android phone on Android 8 or newer. There is no iPhone app to download, but you can [build one yourself](./build-for-iphone.md) on a Mac.
- The server address and app key from [setup](./set-up-your-server.md).

## Steps

1. On your phone, open the [latest release](https://github.com/isstiaung/make-me-fit-please/releases/latest) and download `make-me-fit-please.apk`.
2. Tap the download. Android asks whether your browser may install apps: allow it, then tap **Install**. Play Protect may say it does not know the developer; that is because the app is not on Google Play.
3. Open **Make Me Fit**. Type the **Server address** and the **App key**, and tap **Connect**. Pasting everything setup printed into either box fills in both. If your keyboard adds spaces to the address, leave them: the app ignores them.
4. Answer the questions. See [Your first day](./your-first-day.md) for what they mean.
5. Allow notifications when asked. Reminders are half of what the app does.

## Checking your download

Every release says the file's SHA-256 checksum and the certificate it is signed with. On a computer:

```bash
shasum -a 256 make-me-fit-please.apk        # Mac
sha256sum make-me-fit-please.apk            # Linux, or Git Bash on Windows
```

To check who signed it, you need `apksigner`, which comes with the Android SDK. The certificate's SHA-256 should be the one in the [README](../../README.md#checking-a-download), without the colons:

```bash
apksigner verify --print-certs make-me-fit-please.apk
```

## It did not work

1. *"That server answered, but the app key is not right."* Copy it again; it is easy to miss the last letter.
2. *"Could not reach a server at that address."* Open the address in your phone's browser. It should say `ok`. If it does not, check it for typos, or wait a few minutes if the server is new.
3. *"App not installed"*: is there an older copy signed by someone else, such as one you built yourself? Remove that one first. Your data is on your server, but [copy your progress photos out](./progress-photos.md) before you do.

## Updates

The app shows a line in **Settings, Server** when a newer version is out. For updates that install themselves, [Obtainium](https://github.com/ImranR98/Obtainium) can follow this repository's releases.
