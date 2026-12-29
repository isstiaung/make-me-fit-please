<img src="app/assets/icon.png" width="96" alt="">

# Make Me Fit Please

A fitness app for Android with one rule: **never miss two days in a row.**

You weigh in, follow a plan, and eat enough protein. On a bad day you do a ten-minute version and it
still counts. On an impossible day, such as a long day of travel, you take a day off. The app keeps count,
reminds you, and closes the day by itself after midnight if you forget.

It runs in your own Cloudflare account. There is no sign-up and no tracking, and nobody else gets what
you weigh and eat unless you switch on the AI coach or a partner page.

<p>
  <img src="docs/images/home.webp" width="24%" alt="Home: 13 days in a row, and the next thing to do is weigh in.">
  <img src="docs/images/workout.webp" width="24%" alt="A workout: back squat, set 1 of 3, with a picture, weight and reps.">
  <img src="docs/images/eat.webp" width="24%" alt="Eat: 38 of 160 grams of protein, with eggs and yoghurt ticked.">
  <img src="docs/images/progress.webp" width="24%" alt="Progress: the 7-day average weight, waist and estimated body fat.">
</p>

<sub>An invented person's numbers.</sub>

One week in 45 seconds. It has captions and no sound, and the week is invented too.

https://github.com/user-attachments/assets/b55c21f8-714b-4b10-a050-b1171f1e97e0

**You need** an Android phone (Android 8 or newer), a computer to set it up once, and a Cloudflare
account on the $5-a-month Workers plan. You type a few commands; the guides give you each one. An AI key is optional. There is no iPhone version to
download, but you can [build one yourself](docs/runbooks/build-for-iphone.md), without reminders.

> This is a personal tool, not medical advice. Talk to a doctor before changing how you eat or train
> if you are pregnant, have a medical condition, or have had an eating disorder. It is for adults.

## What it does

- **A plan that fits what you have.** Start with one for home, for no equipment, for the gym or for
  running, or build your own. They start gently and add a little as you go. Going away without your
  weights? Say so, and the sessions change until you are back.
- **Four kinds of day.** Full, light, an emergency floor for bad days, and a day off for travel. See
  [how it works](docs/how-it-works.md).
- **Workouts, set by set,** with pictures, rest timers, records and charts. About 1,100 exercises. Sets
  you tick without signal are kept and sent later.
- **Food in one tap.** Your usual protein foods are a list to tick. Anything else is typed in.
- **Reminders that stop when you have done the thing,** and a wake-up alarm that rings until you
  weigh in.
- **Progress:** weight trend, waist and body-fat estimate, strength tests, photos that stay on your
  phone, and a review every Sunday.

### If you want them

All off until you switch them on.

- **An AI coach,** with your own key from Claude, OpenAI, Gemini, Grok, OpenRouter, Amazon Bedrock or
  another provider: a note each morning, food estimated from a
  sentence or a photo, and a written weekly review that adjusts your targets inside safe limits. It is
  blunt until you tell it how to talk, and the app shows you what it is told.
- **A page for a partner** who holds you to it: your streak, weight and last two weeks,
  behind a private link and a PIN.
- **Fines** for the second miss in a row, if money motivates you. The app only counts; it never moves
  money.
- **Steps, sleep and runs from your watch,** through Health Connect.
- **Weekly backups, a fasting timer, supplements, daily habits, and importing from Hevy.**

## Getting started

1. **[Set up your server](docs/runbooks/set-up-your-server.md).** One command. About ten minutes.
2. **[Install the app](docs/runbooks/install-the-app.md)** from the
   [latest release](https://github.com/isstiaung/make-me-fit-please/releases/latest) and scan the code
   setup drew.
3. **[Your first day](docs/runbooks/your-first-day.md).**

[All the guides](docs/runbooks/README.md) cover the AI coach, partner page, backups, updates, a lost
phone, and taking it all down again.

### Checking a download

Every release is signed with the same key.
[Install the app](docs/runbooks/install-the-app.md#checking-your-download) says how to check yours. The
certificate's SHA-256 is

```
67:8C:07:04:30:05:0B:92:3A:22:E6:D7:5C:01:07:53:F4:8C:FC:89:67:E6:5A:EE:10:68:88:B4:E1:18:4B:BA
```

## What it costs

| | |
|---|---|
| Cloudflare Workers Paid | $5 a month. The server is made small enough for the free plan, but that has not been tried on a free account yet |
| The app | Free |
| AI coach, if you want it | What your AI provider charges for your use. Set a limit with them |

## Units

Kilograms and centimetres, or pounds and inches. Choose when you set up, and change it whenever you like.

## Building it yourself

[Contributing](CONTRIBUTING.md) has the commands, and [Development](docs/development.md) explains the code.

## Credits

The exercise pictures are from
[Open Exercise Illustrations](https://github.com/hitmanrepo/open-exercise-illustrations), in the public
domain. They were made with AI. The instructions were written for this app, also with AI, and no coach
has checked them. The rest is in [third-party notices](THIRD-PARTY.md), and each release carries a
file with the licences of the code in the app.

## Licence

[MIT](LICENSE)
