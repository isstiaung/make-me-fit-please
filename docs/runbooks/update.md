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

## Going back to the copy

The copy made before an update is a `.sql` file of the whole database, for when something has gone badly wrong. It goes into a new, empty database:

1. `npx wrangler d1 create make-me-fit-2`. It prints the new database's id. If it offers to add the database to `wrangler.jsonc`, say no: a changed file there stops later updates.
2. `npx wrangler d1 execute make-me-fit-2 --remote --file backups/<the file>.sql`
3. In `server.json`, change `database_name` and `database_id` to the new ones.
4. `npm run deploy`.

The old database stays where it is until you delete it.

## It did not work

1. *"Some of the project's files have been changed here"*: you edited the code. To drop your changes, run `git checkout .` and update again. To keep them, commit them and see the next line.
2. *"This copy has commits of its own"*: bring the release into your version yourself with `git merge` and the release's name, such as `git merge v1.2.1`, then run `npm ci` and `npm run deploy`.
3. *"The update did not finish"*: your old version still works with your data. Run `npm run deploy` again, or go back with the three commands it prints.
