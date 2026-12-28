---
title: Back up and restore
description: Weekly copies, copies by hand, and putting one back
audience: [owner]
order: 6
group: Looking after it
---

# Back up and restore

## A copy by hand

**Settings, Backup, Export my data** saves everything as one file, which you can send anywhere. It works without any setup.

## A copy every week

```bash
npm run backups
```

Every Monday just after midnight a full copy goes to Cloudflare's file storage, R2, in your own account. R2's free allowance is far more than this uses, but Cloudflare asks for a payment card to switch it on. **Settings, Backup** in the app shows the newest copy and says when one was missed.

These copies are in the same Cloudflare account as your server. Export one by hand now and then, in case you ever lose the account.

To fetch one:

```bash
npx wrangler r2 object get <your-server>-backups/weekly/fit-<date>.json --remote --file backup.json
```

## Putting one back

This **replaces everything** on your server with what is in the file. From the `worker` folder:

```bash
node scripts/restore.mjs backup.json https://your-server-address your-app-key
```

That only lists what is in the file. Add `--yes` to go ahead. It first saves what is on your server now, next to the backup, so a restore can be undone. If any part of the file is not right, nothing changes.

## What is not in a backup

**Progress photos.** They are only on your phone. See [Progress photos](./progress-photos.md).
