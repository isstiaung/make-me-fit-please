---
title: Share your progress with a partner
description: A private, read-only page for one person who holds you to it
audience: [owner]
order: 5
group: Extras
---

# Share your progress with a partner

Your partner gets a web page with your streak, weight and last two weeks. They cannot change anything, and they need no account or app.

## Steps

1. In the `worker` folder on your computer:

   ```bash
   npm run partner
   ```

2. It prints a **link** and a six-digit **PIN**. Send them separately, such as the link in a chat and the PIN in person.
3. In the app, open **Settings, About you**, put their name under **Partner**, and save. **Send today to ...** then appears when you close a day, and the weekly review comes with a message for them.

## What they see

For each of the last 14 days: how it was closed, your weight, protein, sets and how many habits you ticked. Also your 7-day average weight and, if you use fines, what you owe. **They see your weight**, so be sure you want that.

## Changing or removing it

- Running `npm run partner` again makes a new link and PIN. The old ones stop working.
- To remove the page: `npx wrangler secret delete VIEW_TOKEN -c wrangler.deploy.json`.

## Good to know

- Five wrong PINs lock the page for 15 minutes for anyone new.
- A phone that entered the PIN is remembered for 30 days.
- The page does not exist until both the link and the PIN are set.

## Fines

Optional, and off. In **Settings, Rules and stake** you can set what the second miss in a row costs; the first is always free, and each further one doubles, up to a weekly limit. The app only counts. It never moves money.

## Using Cloudflare Access in place of the PIN

If you already use Cloudflare Zero Trust and [your own domain](./use-your-own-domain.md), create a self-hosted Access application for `your-domain/r/*`, then add to `server.json` and deploy:

```json
"vars": {
  "PAGES_HOST": "your-domain",
  "ACCESS_ISSUER": "https://your-team.cloudflareaccess.com",
  "ACCESS_AUD_PARTNER": "the application's audience tag"
}
```

The page then asks for the Access sign-in and no PIN, and is served only on that domain.
