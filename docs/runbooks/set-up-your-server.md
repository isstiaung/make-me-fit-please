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

- A computer with [Node.js](https://nodejs.org) 22 or newer and [Git](https://git-scm.com).
- A [Cloudflare](https://dash.cloudflare.com/sign-up) account.
- The **Workers Paid** plan, $5 a month. The server does a little more work per request than the free plan allows. It may run on the free plan for a while, but nobody has tested that, and Cloudflare can start refusing its requests.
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

   The third line picks the latest release. It prints a note about a "detached HEAD"; that is expected.

2. Run setup:

   ```bash
   npm run setup
   ```

3. Answer what it asks. It signs you in to Cloudflare in your browser, asks for a name for your server, and asks for a Claude API key. Press Enter to go without one.

4. If Cloudflare asks you to pick a `workers.dev` address, any free name will do. This happens once per account.

5. At the end it prints a **server address** and an **app key**. Keep the window open and go on to [Install the app](./install-the-app.md).

## Good to know

- **The app key is shown once and saved nowhere.** Lost it? [Make a new one](./new-phone-or-lost-key.md).
- **Setup can be run again.** It finds what it made before, keeps your data and leaves your key alone.
- It writes `server.json` in the `worker` folder: your server's name and database id. Git ignores it. It holds no passwords, but keep it, because every other command needs it. If it is lost, running setup again writes it back.
- **Never run `wrangler deploy` yourself.** It would make a second server with an empty database. Use `npm run deploy`.

## It did not work

1. *"Run `npm install` in this folder first."* Are you in the `worker` folder, and did step 1 finish?
2. *"There is already something called ..."* You have another Worker with that name. Answer `n`, run it again and pick a different name.
3. It says it has not answered yet? A brand-new address can take a few minutes. Try connecting the app a little later.
4. *"The connection to Cloudflare dropped. Trying again"* is normal on a slow connection. If it gives up after five tries, run setup again: it carries on from where it stopped.
5. Anything else: what went wrong is printed just above the last line. Nothing after that point was done, so it is safe to run again.
