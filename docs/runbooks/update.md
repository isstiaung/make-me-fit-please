---
title: Update to a new version
description: Get the latest release on your server and phone
audience: [owner]
order: 8
group: Looking after it
---

# Update to a new version

Update the server first, then the app.

## The server

In the `worker` folder:

```bash
npm run update
```

It looks for a newer release, saves a copy of your data in `worker/backups`, installs the new version, updates the database and deploys. It stops at the first problem and says what was and was not done.

## The app

Download the new `make-me-fit-please.apk` from the [latest release](https://github.com/isstiaung/make-me-fit-please/releases/latest) and install it over the old one. Nothing is lost.

## It did not work

1. *"Some of the project's files have been changed here"*: you edited the code. Commit or undo your changes first. If you keep your own version, merge the release yourself and run `npm run deploy`.
2. *"The update did not finish"*: your old version still works with your data. Run `npm run deploy` again, or go back with the two commands it prints.
