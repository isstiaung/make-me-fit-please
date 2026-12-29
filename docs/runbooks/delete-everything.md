---
title: Delete everything
description: Take your server and data down for good
audience: [owner]
order: 13
group: Looking after it
---

# Delete everything

There is no command for this, on purpose.

1. If you might want your data later: **Settings, Backup, Export my data**.
2. At [dash.cloudflare.com](https://dash.cloudflare.com), under **Workers**, open your server and delete it.
3. Under **D1**, delete the database with the same name. **This is your data. It cannot be brought back.**
4. If you switched on weekly backups, delete the storage under **R2** too.
5. If this was all you used it for, cancel **Workers Paid** in the same dashboard, or the $5 a month goes on.
6. If you added a Claude or Hevy key, delete it on that service's own website.
7. Delete the project's folder from your computer. `worker/backups` in it may hold copies of your data.
8. [Copy your progress photos out](./progress-photos.md) if you want them, then uninstall the app. **Uninstalling deletes them.**
