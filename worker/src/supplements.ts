// Supplements: what the person takes, at which moments of the day and on which days, and what has
// been taken. The list is a setting (config key `supplements`); doses taken are rows in
// `supplement_dose`. The functions here are pure and tested; the routes are at the bottom.
import { Hono } from "hono";
import { Config, type Supplements } from "./config";
import { addDays } from "./streak";

type Env = { DB: D1Database };
type DoseRow = { date: string; moment: string; supplement: string };

/** The day supplements got their own list. Earlier days had nothing due, so they are never reported as doses missed. */
export const SUPPLEMENTS_SINCE = "2026-12-10";

/** 0 for Sunday, as in the `days` of a supplement. */
const weekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay();

/**
 * What is due on a date, moment by moment, with what has been taken. A moment with nothing
 * due that day is left out. `taken` on a moment is true once everything in it is.
 */
export function daySupplements(config: Supplements, date: string, doses: { moment: string; supplement: string }[]) {
  const weekday = weekdayOf(date);
  const done = new Set(doses.map((d) => `${d.moment}/${d.supplement}`));
  const moments = [...config.moments]
    .sort((a, b) => a.hour * 60 + a.minute - (b.hour * 60 + b.minute))
    .map((m) => {
      const items = config.items
        .filter((i) => i.moments.includes(m.key) && (i.days.length === 0 || i.days.includes(weekday)))
        .map((i) => ({ key: i.key, name: i.name, dose: i.dose, taken: done.has(`${m.key}/${i.key}`) }));
      return { key: m.key, label: m.label, hour: m.hour, minute: m.minute, items, taken: items.length > 0 && items.every((i) => i.taken) };
    })
    .filter((m) => m.items.length > 0);
  const all = moments.flatMap((m) => m.items);
  return { moments, due: all.length, taken: all.filter((i) => i.taken).length };
}
export type DaySupplements = ReturnType<typeof daySupplements>;

const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const whole = (v: unknown, min: number, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const slug = (prefix: string, n: number) => `${prefix}_${Date.now().toString(36)}_${n}`;

/** Checks a list sent from Settings. Returns it cleaned, or a sentence saying what is wrong. */
export function cleanSupplements(v: any): Supplements | string {
  if (!v || !Array.isArray(v.moments) || !Array.isArray(v.items)) return "Send the moments and the supplements.";
  if (v.moments.length < 1 || v.moments.length > 8) return "Between 1 and 8 moments.";
  if (v.items.length > 30) return "Up to 30 supplements.";
  const moments = [];
  for (const [n, m] of v.moments.entries()) {
    if (!text(m?.label, 40) || !m.label.trim() || !whole(m.hour, 0, 23) || !whole(m.minute, 0, 59)) return "Each moment needs a name and a valid time.";
    // Keys stay stable so doses already recorded still match after a rename.
    moments.push({ key: text(m.key, 40) && m.key ? m.key : slug("moment", n), label: m.label.trim(), hour: m.hour, minute: m.minute });
  }
  if (new Set(moments.map((m) => m.key)).size !== moments.length) return "Two moments have the same key.";
  const known = new Set(moments.map((m) => m.key));
  const items = [];
  for (const [n, i] of v.items.entries()) {
    if (!text(i?.name, 40) || !i.name.trim() || !text(i.dose ?? "", 40)) return "Each supplement needs a name of up to 40 characters.";
    if (!Array.isArray(i.moments) || i.moments.length < 1 || !i.moments.every((k: unknown) => typeof k === "string" && known.has(k))) {
      return `Pick at least one moment for ${i.name.trim()}.`;
    }
    const days = Array.isArray(i.days) ? [...new Set(i.days as unknown[])] : [];
    if (!days.every((d) => whole(d, 0, 6))) return "Days are numbers from 0 (Sunday) to 6.";
    items.push({
      key: text(i.key, 40) && i.key ? i.key : slug("supp", n),
      name: i.name.trim(),
      dose: (i.dose ?? "").trim(),
      moments: [...new Set(i.moments as string[])],
      // All seven days is the same as no restriction.
      days: days.length === 7 ? [] : (days as number[]).sort(),
    });
  }
  if (new Set(items.map((i) => i.key)).size !== items.length) return "Two supplements have the same key.";
  return { moments, items };
}

/** Per supplement, how many doses were due and taken over a run of days, and each day's share. */
export function supplementHistory(configOn: (date: string) => Supplements, from: string, to: string, doses: DoseRow[]) {
  const byDate = new Map<string, DoseRow[]>();
  for (const d of doses) byDate.set(d.date, [...(byDate.get(d.date) ?? []), d]);
  const items = new Map<string, { key: string; name: string; due: number; taken: number; days: { date: string; due: number; taken: number }[] }>();
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const day = daySupplements(configOn(date), date, byDate.get(date) ?? []);
    const perItem = new Map<string, { name: string; due: number; taken: number }>();
    for (const m of day.moments) {
      for (const i of m.items) {
        const entry = perItem.get(i.key) ?? { name: i.name, due: 0, taken: 0 };
        entry.due++;
        if (i.taken) entry.taken++;
        perItem.set(i.key, entry);
      }
    }
    for (const [key, e] of perItem) {
      const item = items.get(key) ?? { key, name: e.name, due: 0, taken: 0, days: [] };
      item.name = e.name;
      item.due += e.due;
      item.taken += e.taken;
      item.days.push({ date, due: e.due, taken: e.taken });
      items.set(key, item);
    }
  }
  return [...items.values()];
}

export function supplementRoutes(deps: { todayKey: () => string }) {
  const app = new Hono<{ Bindings: Env }>();

  // The last few weeks, per supplement. Days before the list existed have nothing due.
  app.get("/supplements/history", async (c) => {
    const days = Math.max(7, Math.min(Math.floor(Number(c.req.query("days") ?? 28)) || 28, 90));
    const today = deps.todayKey();
    const from = addDays(today, -(days - 1));
    const cfg = await Config.load(c.env.DB);
    const first = await c.env.DB.prepare("SELECT MIN(date) AS date FROM supplement_dose").first<{ date: string | null }>();
    // Counting starts at the first dose ever recorded, so the weeks before the person used this are not shown as missed.
    const began = first?.date && first.date > from ? first.date : first?.date ? from : today;
    const start = began < SUPPLEMENTS_SINCE ? SUPPLEMENTS_SINCE : began;
    const doses = await c.env.DB.prepare("SELECT date, moment, supplement FROM supplement_dose WHERE date >= ? AND date <= ?").bind(start, today).all<DoseRow>();
    return c.json({ from: start, to: today, items: supplementHistory((d) => cfg.get("supplements", d), start, today, doses.results) });
  });

  return app;
}
