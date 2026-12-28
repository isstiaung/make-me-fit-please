# Working in this repository

Make Me Fit Please: a self-hosted fitness app. `worker/` is a Cloudflare Worker with a D1 database, `app/` is an Expo Android app. One person per server.

Read [docs/development.md](docs/development.md) first: the layout of the code and the rules it keeps. [docs/how-it-works.md](docs/how-it-works.md) is what the app promises its owner.

- Run `npm run check` in `worker` and in `app` before calling anything done.
- Work against a local server (`npm run dev`), never someone's live one. Never run a bare `wrangler deploy`: it would create a second, empty server. `npm run deploy` is the only way.
- Never commit or print `worker/server.json`, `worker/.dev.vars`, `app/.env`, a key, a PIN or a partner link.
- When a button, message, command or rule changes, change its page in `docs/` in the same pull request.
- Write to the owner as "you", and about them as "the person" or "they". Plain words, short sentences.
- Nothing personal in code, tests or documents: no real names, addresses, weights or ids.
