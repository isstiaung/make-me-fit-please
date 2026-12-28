---
title: Use your own domain
description: Give your server a nicer address
audience: [owner]
order: 12
group: Extras
---

# Use your own domain

The domain must already use Cloudflare, in the same account as your server.

1. Add this line to `server.json` in the `worker` folder:

   ```json
   "domain": "fit.example.com",
   ```

2. Run `npm run deploy`. Cloudflare sets up the address and its certificate; it can take a few minutes.

The `workers.dev` address keeps working, so the app needs no change. The new name is public in certificate logs, but your data stays behind the app key.
