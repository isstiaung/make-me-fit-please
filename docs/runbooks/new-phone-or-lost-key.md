---
title: New phone, lost phone or lost key
description: Make a new app key and shut the old one out
audience: [owner]
order: 9
group: Looking after it
---

# New phone, lost phone or lost key

```bash
npm run new-key
```

This makes a new app key and shows it with your server address, as a code to scan and as text. Don't take a picture of the code: the key is in it. **Every phone using the old key stops working at once**, so this is also what to do when a phone is lost or stolen.

For a minute or two the new key may be refused now and then while Cloudflare passes it around. If the app says it is not right, wait a moment and try again.

On a phone that was already connected, open **Settings, Server, Enter a new key**, then **Scan the code** or type it in. That page opens even while the old key is refused, and workout changes still waiting on the phone are kept and sent.

On a new phone, tap **Scan the code** on the first screen, or type the server address and the new key.

**Connect to a different server** is for moving to another server. The phone then forgets everything it kept for the old one: the key, the reminders, and any workout changes that had not been sent. It says how many there are before you agree. Nothing on the server changes, and progress photos stay.

## Before you change phones

[Copy your progress photos out](./progress-photos.md). They are the only thing not on your server.
