---
title: Import from Hevy
description: Bring in past workouts and routines
audience: [owner]
order: 11
group: Extras
---

# Import from Hevy

For people with **Hevy Pro**, which includes API access.

1. On the Hevy website, open **Settings, Developer** and create an API key.
2. In the `worker` folder:

   ```bash
   npm run hevy
   ```

3. Paste the Hevy key, then your app key. Your past workouts are copied in, a few hundred at a time. It can be run again safely.
4. For your routines: in the app, **Train, Routines, From Hevy**.

Imported workouts show in your history, records and charts. They never count towards closing a day.
