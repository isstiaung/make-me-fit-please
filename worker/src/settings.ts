import { Hono } from "hono";
import { addDays } from "./streak";
import {
  Config,
  CONFIG_KEYS,
  DEFAULTS,
  nextMonday,
  type ChecklistItem,
  type ConfigKey,
  type Goal,
  type Profile,
  type Program,
  type Reminders,
  type Rules,
} from "./config";

type Env = { DB: D1Database };
type Deps = { todayKey: () => string };

import { validDate } from "./status";
const between = (v: unknown, min: number, max: number): v is number => typeof v === "number" && v >= min && v <= max;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Returns a cleaned value, or a sentence saying what is wrong. */
const VALIDATE: { [K in ConfigKey]: (v: any, today: string, current: (typeof DEFAULTS)[K]) => (typeof DEFAULTS)[K] | string } = {
  rules: (v: Rules) =>
    between(v?.protein_share, 0.5, 1) &&
    between(v?.set_share, 0.5, 1) &&
    between(v?.floor_ticks, 1, 6) &&
    between(v?.max_floors_per_week, 0, 4) &&
    between(v?.stake_second_miss_inr, 0, 10000) &&
    between(v?.stake_weekly_cap_inr, v.stake_second_miss_inr, 50000)
      ? {
          protein_share: v.protein_share,
          set_share: v.set_share,
          floor_ticks: Math.round(v.floor_ticks),
          max_floors_per_week: Math.round(v.max_floors_per_week),
          stake_second_miss_inr: Math.round(v.stake_second_miss_inr),
          stake_weekly_cap_inr: Math.round(v.stake_weekly_cap_inr),
        }
      : "Shares must be between 50% and 100%, floor ticks 1 to 6, floors a week 0 to 4, and the weekly cap at least the cost of one miss.",
  checklist: (v: ChecklistItem[]) =>
    Array.isArray(v) &&
    v.length >= 1 &&
    v.length <= 10 &&
    v.every((i) => text(i?.label, 40) && i.label.trim() && text(i?.quantity ?? "", 40) && between(i?.protein_g, 0, 100) && between(i?.kcal, 0, 1500))
      ? v.map((i, n) => ({
          // Keys stay stable so a tick made before an edit still matches its item.
          key: text(i.key, 40) && i.key ? i.key : `item_${Date.now().toString(36)}_${n}`,
          label: i.label.trim(),
          quantity: (i.quantity ?? "").trim(),
          protein_g: i.protein_g,
          kcal: Math.round(i.kcal),
        }))
      : "The checklist needs 1 to 10 items, each with a name, protein from 0 to 100g and calories from 0 to 1,500.",
  habits: (v: { key: string; label: string; detail: string }[]) =>
    Array.isArray(v) && v.length <= 12 && v.every((h) => text(h?.label, 40) && h.label.trim() && text(h?.detail ?? "", 80))
      ? v.map((h, n) => ({
          key: text(h.key, 40) && h.key ? h.key : `habit_${Date.now().toString(36)}_${n}`,
          label: h.label.trim(),
          detail: (h.detail ?? "").trim(),
        }))
      : "Up to 12 habits, each with a name.",
  goal: (v: Goal, today) =>
    between(v?.weight_kg, 40, 150) && between(v?.body_fat_pct, 5, 35) && between(v?.weekly_loss_kg, 0, 1) && validDate(v?.date) && v.date > today
      ? { weight_kg: v.weight_kg, body_fat_pct: v.body_fat_pct, date: v.date, weekly_loss_kg: v.weekly_loss_kg }
      : "Goal weight must be 40 to 150kg, body fat 5 to 35%, weekly loss 0 to 1kg, and the date in the future.",
  profile: (v: Profile) =>
    text(v?.about, 600) && text(v?.equipment, 800) && text(v?.diet, 600) && text(v?.schedule, 600) && text(v?.notes, 600)
      ? { about: v.about, equipment: v.equipment, diet: v.diet, schedule: v.schedule, notes: v.notes }
      : "Each section can be up to about 600 characters.",
  reminders: (v: Reminders) => {
    const ids = Object.keys(DEFAULTS.reminders) as (keyof Reminders)[];
    const ok = ids.every((id) => typeof v?.[id]?.enabled === "boolean" && between(v[id].hour, 0, 23) && between(v[id].minute, 0, 59));
    if (!ok) return "Each reminder needs an on or off setting and a valid time.";
    return Object.fromEntries(ids.map((id) => [id, { enabled: v[id].enabled, hour: Math.round(v[id].hour), minute: Math.round(v[id].minute) }])) as Reminders;
  },
  program: (v: Program, today, current) => {
    if (today >= current.start) return "The program has started, so its start date can no longer be moved.";
    return validDate(v?.start) && v.start >= today ? { start: v.start } : "The start date must be a real date, today or later.";
  },
};

async function snapshot(db: D1Database, today: string) {
  const cfg = await Config.load(db);
  const targets = await db
    .prepare("SELECT effective_from, kcal, protein_g, steps, reason FROM target_set WHERE effective_from <= ? ORDER BY effective_from DESC LIMIT 1")
    .bind(today)
    .first<{ effective_from: string; kcal: number; protein_g: number; steps: number; reason: string | null }>();
  // The next change already scheduled: one made here, or the coach's targets for next week.
  const targetsPending = await db
    .prepare("SELECT effective_from, kcal, protein_g, steps, reason FROM target_set WHERE effective_from > ? ORDER BY effective_from LIMIT 1")
    .bind(today)
    .first<{ effective_from: string; kcal: number; protein_g: number; steps: number; reason: string | null }>();
  const pendingRules = cfg.pending("rules", today);
  const pendingChecklist = cfg.pending("checklist", today);
  return {
    today,
    targets: targets ?? { effective_from: today, kcal: 2000, protein_g: 120, steps: 8000, reason: null },
    targets_pending: targetsPending ?? null,
    checklist_pending: pendingChecklist ? { from: pendingChecklist.from, checklist: pendingChecklist.value } : null,
    // Targets and the checklist decide whether today can be closed, so an edit starts tomorrow.
    next_day: addDays(today, 1),
    goal: cfg.get("goal", today),
    profile: cfg.get("profile", today),
    checklist: cfg.get("checklist", today),
    habits: cfg.get("habits", today),
    reminders: cfg.get("reminders", today),
    program: cfg.get("program", today),
    program_started: today >= cfg.get("program", today).start,
    rules: cfg.get("rules", today),
    // A rule change waits for the next Monday, so a rule cannot be loosened on the day it would bite.
    rules_pending: pendingRules ? { from: pendingRules.from, rules: pendingRules.value } : null,
    rules_change_from: nextMonday(today),
  };
}

export function settingsRoutes(deps: Deps) {
  const app = new Hono<{ Bindings: Env }>();

  app.get("/settings", async (c) => c.json(await snapshot(c.env.DB, deps.todayKey())));

  app.put("/settings/targets", async (c) => {
    const v = await c.req.json<{ kcal: number; protein_g: number; steps: number }>();
    if (!between(v?.kcal, 1500, 3500) || !between(v?.protein_g, 100, 220) || !between(v?.steps, 2000, 30000)) {
      return c.json({ error: "Calories must be 1,500 to 3,500, protein 100 to 220g and steps 2,000 to 30,000." }, 400);
    }
    const today = deps.todayKey();
    // Today's day is judged against today's targets; a change cannot lower the bar it is about to be measured by.
    await c.env.DB.prepare(
      `INSERT INTO target_set (effective_from, kcal, protein_g, steps, reason) VALUES (?, ?, ?, ?, 'Set by hand in Settings')
       ON CONFLICT (effective_from) DO UPDATE SET kcal = excluded.kcal, protein_g = excluded.protein_g, steps = excluded.steps, reason = excluded.reason`,
    )
      .bind(addDays(today, 1), Math.round(v.kcal), Math.round(v.protein_g), Math.round(v.steps))
      .run();
    // A target set by hand holds until the next Sunday review changes it, so rows already
    // dated later (the seeded start, or the coach's next Monday) take the same numbers.
    await c.env.DB.prepare(
      "UPDATE target_set SET kcal = ?, protein_g = ?, steps = ?, reason = 'Set by hand in Settings' WHERE effective_from > ?",
    )
      .bind(Math.round(v.kcal), Math.round(v.protein_g), Math.round(v.steps), addDays(today, 1))
      .run();
    return c.json(await snapshot(c.env.DB, today));
  });

  // Removes a rule change that has been scheduled but has not started.
  app.delete("/settings/rules/pending", async (c) => {
    const today = deps.todayKey();
    await c.env.DB.prepare("DELETE FROM config WHERE key = 'rules' AND effective_from > ?").bind(today).run();
    return c.json(await snapshot(c.env.DB, today));
  });

  app.put("/settings/:key", async (c) => {
    const key = c.req.param("key") as ConfigKey;
    if (!CONFIG_KEYS.includes(key)) return c.json({ error: "unknown setting" }, 404);
    const today = deps.todayKey();
    const cfg = await Config.load(c.env.DB);
    const cleaned = (VALIDATE[key] as (v: unknown, today: string, current: unknown) => unknown)(
      await c.req.json().catch(() => null),
      today,
      cfg.get(key, today),
    );
    if (typeof cleaned === "string") return c.json({ error: cleaned }, 400);
    // Rules start next Monday and the checklist tomorrow, because both decide whether a day
    // can be closed. Everything else applies from today.
    const from = key === "rules" ? nextMonday(today) : key === "checklist" ? addDays(today, 1) : today;
    await c.env.DB.prepare(
      "INSERT INTO config (key, effective_from, body) VALUES (?, ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')",
    )
      .bind(key, from, JSON.stringify(cleaned))
      .run();
    return c.json(await snapshot(c.env.DB, today));
  });

  return app;
}
