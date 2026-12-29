---
title: Add the AI coach
description: Turn on the morning note, food estimates and the written review
audience: [owner]
order: 4
group: Extras
---

# Add the AI coach

Everything works without this. With a key from an AI provider you also get:

- a short note each morning after you weigh in,
- food logged from a sentence or a photo, with protein and calories estimated,
- a written Sunday review that adjusts next week's targets, inside fixed safe limits.

## Which provider

Any of these. The coach's instructions were written for Claude, so expect other models to sound different and to estimate food differently.

| Provider | Get a key | What to type when asked whose key it is | |
|---|---|---|---|
| Claude | [Claude Console](https://platform.claude.com) | Nothing, press Enter | Tested, in daily use |
| OpenAI | [API keys](https://platform.openai.com/api-keys) | `openai` | Should work |
| Google Gemini | [AI Studio](https://aistudio.google.com/apikey) | `gemini` | Should work |
| Grok | [xAI Console](https://console.x.ai) | `grok` | Should work |
| OpenRouter, for models from many companies | [Keys](https://openrouter.ai/settings/keys) | `openrouter` | Should work |
| Amazon Bedrock | [Bedrock API keys](https://docs.aws.amazon.com/bedrock/latest/userguide/api-keys.html). Make a long-term one | `https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1`, with your own region | Should work |
| Anyone else | Theirs | Their address for "OpenAI-compatible" chat, starting with `https://` | Should work |

"Should work" means it is built from the provider's own documents, but nobody has used it here with a real key yet. If you do, [tell us how it went](https://github.com/isstiaung/make-me-fit-please/issues).

To log food from a photo, pick a model that can see pictures.

## What it costs

The provider charges you for what you use, separately from any chat subscription you have. The app makes about one call a morning, one for each meal you describe, and one a week. Set a monthly spending limit with the provider so there are no surprises.

## Steps

1. Make a key with your provider, and add some credit if it needs it.
2. In the `worker` folder on your computer:

   ```bash
   npm run ai-key
   ```

3. Paste the key and press Enter. Nothing shows as you paste. It goes straight to your server and is not saved on your computer.
4. Say whose key it is, from the table above.
5. Say which model. For Claude, press Enter for the usual one. For anyone else, type the model's exact name from the provider's own list. That is tried once, there and then, and you are asked again if it does not work. A Claude key is not tried: if it is wrong, the app says so the first time the coach is needed.
6. Open the app. **Settings, Server** should say *The AI coach is on.*

To change the key, the provider or the model, run the same command again. The new answers replace the old ones.

To take it off, run it, press Enter for no key, and answer `y`.

## What the coach is told

What you wrote in **Settings, What the coach knows**, and your last days: weight, food, training, sleep and steps. Photos of food are sent to be estimated, and your server does not keep them. Progress photos are never sent.

All of that goes to the provider you chose. Read what they do with it before you pick one: some free plans use what you send to train their models.

**Settings, What the coach knows, Everything the coach is told** shows it word for word, apart from the numbers of the day.

## Change how it talks

It is blunt until you say otherwise. In **Settings, What the coach knows, How the coach talks**, write how you want it: gentler, funnier, shorter, in another language. **Put the usual voice back** undoes it.

This changes how it sounds, never the rules or the limits on your targets. For something that passes, such as "go easier on me this month", use **Right now** on the same page.

## It did not work

1. *"Your AI provider refused the key or the model"*: the key was mistyped or removed, or the model's name is wrong or not open to your key. Run `npm run ai-key` again.
2. *"Your AI provider says there is not enough credit"*: add credit with them, or raise your limit.
3. *"Your AI model could not use the photo"*: it probably cannot see pictures. Type what you ate, or choose another model.
4. *"The coach's answer made no sense"*: try again. If it keeps happening, the model is too small for the job. Nothing from a bad answer is saved.
5. *"coach request failed"*: the provider is having trouble. Try later, and look at their status page.
6. The app still says there is no AI key? Your server may be older than version 1.2, which only takes Claude keys. [Update it](./update.md).
