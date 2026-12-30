# How it works

The rules the app keeps, in one place. The code that decides them is named in
[Development](development.md).

## A day

| Kind of day | Needs | Counts as |
|---|---|---|
| Full day | A weigh-in, 80% of the protein target, and 80% of the plan's sets | Kept |
| Light day | A weigh-in and 80% of the protein target. The light exercises are on your word | Kept |
| Emergency floor | A weigh-in and 3 foods ticked on the protein list. A 10-minute circuit is on your word. At most 2 a week | Kept |
| Day off | Nothing. At most 4 a month, marked from a week back to 3 weeks ahead | Neither kept nor missed |
| Miss | Anything less | Missed |

- A day can be closed or changed until the end of the next day. Then it is locked, for good.
  One thing can still change for a week: a day you missed can be marked as a day off, and a day off
  can be undone. A day you kept stays kept.
- Days start and end at midnight in the time zone in **Settings, About you**, wherever your phone is.
  Reminders ring by the phone's clock. On a long trip, change the time zone there so the two agree.
- Just after midnight an open day closes itself as the best it qualifies for. To become a light day by
  itself it needs something that shows you moved: a ticked set, a watch session or 5,000 steps.
- If you remove what a day was closed on, it drops to the best it still earns, or opens again.
- Days before counting starts are practice and never count.

The percentages, the steps, and the numbers of floors and days off are in **Settings, Rules and
stake**. A change starts the following Monday, so a rule cannot be loosened on the day it would bite.

## The streak and fines

A run of kept days. A day off neither adds to it nor breaks it.

Fines are off until you set an amount. The first miss is free. The second in a row costs the amount you
set, and each one after that doubles, up to a weekly limit. A kept day starts the ladder again. A day
off leaves it where it was. If you mark a day you missed as a day off afterwards, the miss and its fine
go, and your streak joins up again.

## The plan

Sessions in a fixed order, laid onto your training days. Other days are a walk. You pick one to start
from, and can switch later in **Settings, Training plan, Other plans**:

| Plan | What it is | Days a week |
|---|---|---|
| Home with dumbbells | Strength at home, with easy runs between | 4 |
| No equipment | The same, using your bodyweight | 4 |
| Gym | Barbell strength: squat, bench, row, deadlift, press | 3 |
| Running first | From one minute at a time to half an hour in one go, over ten weeks, with one strength day | 4 |
| Start empty | Build your own, or bring routines from Hevy | You choose |

- A session you do not do moves to the next training day.
- Training on a rest day pulls the rest forward.
- Each time through the order, main exercises gain sets and runs get longer.
- When every set of a lift reaches the top of its range, the app suggests a little more weight.
- Switching plans keeps every routine you have, with your changes. Only the order is new.
- You can change the days and the order yourself, and put your own routines in it.

At setup, anything you lack the equipment for is replaced for good. While you are **away**, the same
swaps are made until the date you give.

## Kilograms or pounds

Your choice, in **Settings, About you**. It covers your weight, your lifts, your measurements and your
runs, on your phone, on the partner page and in what the coach writes. Everything is stored in
kilograms and centimetres, so switching changes nothing you have recorded and can be undone.

In pounds, a barbell goes up 5 lb at a time and dumbbells 2.5 lb.

## Food

Calories are counted by the week, Monday to Sunday: one big meal is spread over the days that are left,
so it is never a failure by itself. Coming in under only counts on a day that looks fully logged.

## Where the numbers come from

| Number | How |
|---|---|
| Calories | Mifflin-St Jeor from weight, height, age and sex, × 1.5, less what your pace needs (7,700 calories a kilogram). Without a height and birth year, 30 a kilogram |
| Protein | 1.8 g a kilogram, counting at most 110 kg |
| Pace | 0.3%, 0.6% or 0.9% of your weight a week, and never more than 1 kg |
| Body fat | The US Navy estimate from waist, neck and height, and hips for women. No sex set, no estimate |

**Limits nothing can go past**, whatever you or the coach ask for: calories never below 1,500 (1,200
when the sex is set to female) or above 5,000, protein between about 1.6 and 2.1 g a kilogram (counting at most 110 kg), and changes to
calories by the weekly review of at most 200 at a time. The one bigger step is into or out of a week
at maintenance. A goal weight below a healthy one for your height is refused, and so is aiming to lose
more than 1% of your weight a week.

## The Sunday review

Ask for it, or it writes itself late on Sunday. On a Monday it is still for the week that just ended, and
asking again replaces it. With an AI key the coach writes it and sets next week's
targets. Without one it is a plain summary and your targets stay as you set them.

## Holding your weight

When your 7-day average reaches your goal, the app offers to switch to holding: calories rise and the
aim becomes staying within 1 kg either side. Nothing else changes.

## Reminders

Each rings once. What is still open after that is gathered into one nudge every two hours, until
23:00. Everything that reminds can be answered by doing it or skipping it, except the weigh-in and
closing the day. The wake-up is the exception: it rings as an alarm, every half hour for four hours,
until you weigh in.
