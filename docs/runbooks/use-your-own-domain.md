---
title: Use your own domain
description: Give your server a nicer address
audience: [owner]
order: 12
group: Extras
---

# Use your own domain

The domain must already use Cloudflare, in the same account as your server.

1. Open `server.json` in the `worker` folder and add a `domain` line under the first `{`. Leave the other lines as they are:

   ```
   {
     "domain": "fit.example.com",
     "account_id": "...",
   ```

2. Run `npm run deploy`. Cloudflare sets up the address and its certificate; it can take a few minutes.

The `workers.dev` address keeps working, so the app needs no change. The new name is public in certificate logs, but your data stays behind the app key.

## Turn the workers.dev address off

Do this only if you want your domain to be the one way in.

1. In the app, open Settings, then Server, then **Connect to a different server**. Enter your own domain and your app key. Do this with a signal, and after any workout is saved: the phone drops changes it has not sent yet, and says how many before you agree. Do this step first: an app still on the old address stops working at step 3.
2. Add a `workers_dev` line to `server.json` in the same way:

   ```
   {
     "workers_dev": false,
     "domain": "fit.example.com",
   ```

3. Run `npm run deploy`.

To turn it back on, take the line out and deploy again.
