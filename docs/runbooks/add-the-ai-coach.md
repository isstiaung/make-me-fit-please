---
title: Add the AI coach
description: Turn on the morning note, food estimates and the written review
audience: [owner]
order: 4
group: Extras
---

# Add the AI coach

Everything works without this. With a Claude API key you also get:

- a short note each morning after you weigh in,
- food logged from a sentence or a photo, with protein and calories estimated,
- a written Sunday review that adjusts next week's targets, inside fixed safe limits.

## What it costs

Anthropic charges you for what you use, separately from any Claude subscription. The app makes about one call a morning, one for each meal you describe, and one a week. Set a monthly spending limit in the Console so there are no surprises.

## Steps

1. Sign in to the [Claude Console](https://platform.claude.com), add some credit, and create an API key. It starts with `sk-ant-`.
2. In the `worker` folder on your computer:

   ```bash
   npm run ai-key
   ```

3. Paste the key and press Enter. Nothing shows as you paste. It goes straight to your server and is not saved on your computer.
4. Open the app. **Settings, Server** should say *The AI coach is on.*

To take it off again, run the same command, press Enter for no key, and answer `y`.

## What the coach is told

What you wrote in **Settings, What the coach knows**, and your last days: weight, food, training, sleep and steps. Photos of food are sent to be estimated and are not kept. Progress photos are never sent.

To change how it talks to you, write that in **Right now** on the same page, such as "go easier on me this month".

## Good to know

- Other AI providers are not supported yet.
- To use a different Claude model, add `"vars": { "COACH_MODEL": "the-model-id" }` to `server.json` and run `npm run deploy`.

## It did not work

1. *"coach credentials rejected"*: the key was mistyped or removed. Run `npm run ai-key` again.
2. *"coach request failed"*: does the Console show credit left?
