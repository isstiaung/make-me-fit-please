---
title: Set up your server
description: Make your own server on Cloudflare with one command
audience: [owner]
order: 1
group: Start here
---

# Set up your server

The app talks to a server that only you use. This makes it.

## What you need

- A computer with [Node.js](https://nodejs.org) 22.12 or newer and [Git](https://git-scm.com). Setup has been tried on a Mac. Linux should be the same. On Windows, which nobody has tried, type the commands in Git Bash.
- A [Cloudflare](https://dash.cloudflare.com/sign-up) account.
- The **Workers Paid** plan, $5 a month. Buy it before you start: at [dash.cloudflare.com](https://dash.cloudflare.com), open **Workers & Pages**, then **Plans**. Setup does not check. The server is made to stay inside what the free plan allows, but nobody has tried it on a free account yet. If you do, and Cloudflare starts refusing requests, this is what fixes it.
- About ten minutes. Most of it is the first upload.

An AI key is optional. See [Add the AI coach](./add-the-ai-coach.md).

## Steps

1. Get the code and its parts:

   ```bash
   git clone https://github.com/isstiaung/make-me-fit-please.git
   cd make-me-fit-please/worker
   git checkout $(git tag --list 'v*' --sort=-v:refname | head -1)
   npm ci
   ```

   The third line picks the latest release. If your terminal does not understand it, type `git checkout` and the newest version from the [releases page](https://github.com/isstiaung/make-me-fit-please/releases), such as `git checkout v1.2.1`. Git prints a note about a "detached HEAD"; that is expected.

2. Run setup:

   ```bash
   npm run setup
   ```

3. Answer what it asks. It signs you in to Cloudflare in your browser, asks for a name for your server, and asks for an [AI key](./add-the-ai-coach.md). Press Enter to go without one.

4. If Cloudflare asks you to pick a `workers.dev` address, any free name will do. This happens once per account.

5. At the end it draws a **code**, with a **server address** and an **app key** under it. Keep the window open and go on to [Install the app](./install-the-app.md), which scans the code.

**Don't take a picture of the code or share your screen while it shows.** The key is in it, and the key opens all of your data.

No code? The window may be too narrow: make it wider and run `npm run new-key`. Or copy the two values to your phone with something only you can read, such as a password manager. The key is long and capital letters matter, so don't type it from sight.

## Good to know

- **The app key is shown once and saved nowhere.** Lost it? [Make a new one](./new-phone-or-lost-key.md).
- **Setup can be run again.** It finds what it made before, keeps your data and leaves your key alone.
- It writes `server.json` in the `worker` folder: your server's name and address, its database id and your Cloudflare account id. Git ignores it. It holds no passwords, but don't paste it into a public issue. Keep it, because every other command needs it. If it is lost, see below.
- **Never run `wrangler deploy` yourself.** It would make a second server with an empty database. Use `npm run deploy`.

## If server.json is lost

Run `npm run setup` again and give the same name as before. It finds your server, asks which database is yours and whether to keep your weekly backups, and leaves your key alone. The database has the same name as your server, unless you once went [back to a saved copy](./update.md): then it is the one you made for that.

It cannot find what was only written in that file: your own domain, the `workers.dev` address switched off, and anything under `vars`. If you had any of those, put them in a new `server.json` before you run setup, for example:

```
{
  "domain": "fit.example.com"
}
```

## It did not work

1. *"Run `npm install` in this folder first."* Are you in the `worker` folder, and did step 1 finish?
2. *"There is already something called ..."* You have another Worker with that name. Answer `n`, run it again and pick a different name.
3. It says it has not answered yet? A brand-new address can take a few minutes. Try connecting the app a little later.
4. *"The connection to Cloudflare dropped. Trying again"* is normal on a slow connection. If it gives up after five tries, run setup again: it carries on from where it stopped.
5. Anything else: what went wrong is printed just above the last line. Nothing after that point was done, so it is safe to run again.
