import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { trainingAnalytics } from "../src/analytics";
import { DEFAULT_KIT, DEFAULT_TRAINING } from "../src/config";
import type { HistoryWorkout } from "../src/history";
import { kitFlags } from "../src/settings";
import { exerciseById, kindFor, LIBRARY_EXERCISES, resolveId } from "../src/library";
import NAMES from "../src/exercise-names.json";
import { recordEvents } from "../src/records";

describe("the exercise library", () => {
  it("has unique ids and muscles from the list", () => {
    expect(new Set(LIBRARY_EXERCISES.map((e) => e.id)).size).toBe(LIBRARY_EXERCISES.length);
    expect(LIBRARY_EXERCISES.length).toBeGreaterThan(800);
  });

  it("says how to do every exercise, in three to five steps and one mistake to avoid", () => {
    for (const e of LIBRARY_EXERCISES) {
      expect(e.instructions.length, e.name).toBeGreaterThanOrEqual(3);
      expect(e.instructions.length, e.name).toBeLessThanOrEqual(5);
      expect(e.tip, e.name).toBeTruthy();
    }
  });

  it("names a picture that is there, and carries none that nothing uses", () => {
    const folder = join(__dirname, "../public/exercises");
    const used = new Set(LIBRARY_EXERCISES.flatMap((e) => e.picture ?? []));
    expect(readdirSync(folder).sort()).toEqual([...used].sort());
    for (const e of LIBRARY_EXERCISES) {
      expect(e.images, e.name).toBe(e.picture ? readdirSync(join(folder, e.picture)).length : 0);
      if (e.shown) expect(e.picture, e.name).toBeTruthy();
    }
  });

  /** docs/exercises-without-a-picture.md is written from the library: `npx vitest run library -u` in `worker` brings it up to date. */
  it("lists the exercises that still need a picture", async () => {
    const missing = LIBRARY_EXERCISES.filter((e) => !e.picture);
    const groups = [...new Set(missing.map((e) => e.category))].sort();
    const section = (g: string) => {
      const names = missing.filter((e) => e.category === g).map((e) => e.name);
      return `## ${g[0].toUpperCase()}${g.slice(1)} (${names.length})\n\n${names.map((name) => `- ${name}`).join("\n")}\n`;
    };
    const page = `# Exercises without a picture

${missing.length} of ${LIBRARY_EXERCISES.length.toLocaleString("en-GB")} exercises have no picture yet. The app shows their muscles on a body map instead.

Want to help? [CONTRIBUTING.md](../CONTRIBUTING.md#exercise-pictures) says which pictures can be used and how to add
one. Do not edit this list by hand: a test writes it from the library.

${groups.map(section).join("\n")}`;
    await expect(page).toMatchFileSnapshot("../../docs/exercises-without-a-picture.md");
  });

  /** The app says what a place lacks from this list, so an exercise must ask for what its own name says. */
  it("lists the equipment an exercise's name mentions", () => {
    const named: [RegExp, string][] = [
      [/\bbands?\b/i, "band"],
      [/\bdumbbells?\b/i, "dumbbell"],
      [/\bkettlebells?\b/i, "kettlebell"],
      [/\bbarbell\b/i, "barbell"],
      [/\bcable\b/i, "cable"],
      [/\bsmith\b/i, "machine"],
      [/\bball\b/i, "ball"],
      [/\bchains?\b/i, "other"],
    ];
    // The IT band is part of the leg.
    const wrong = LIBRARY_EXERCISES.filter((e) => !e.name.startsWith("IT Band")).flatMap((e) =>
      named.filter(([word, kit]) => word.test(e.name) && !(e.equipment as string[]).includes(kit)).map(([, kit]) => `${e.name}: ${kit}`),
    );
    expect(wrong).toEqual([]);
  });

  it("knows every exercise the name list points at", () => {
    for (const [name, id] of Object.entries(NAMES)) expect(exerciseById(id), name).not.toBeNull();
  });

  it("knows every exercise in the default plan", () => {
    for (const s of DEFAULT_TRAINING.sessions) for (const e of s.exercises) expect(resolveId(e.name, e.id), `${s.title}: ${e.name}`).not.toBeNull();
  });

  it("asks for nothing the home kit lacks: no bench, no pull-up bar", () => {
    expect(kitFlags(DEFAULT_TRAINING, DEFAULT_KIT, new Map())).toEqual({});
  });

  it("logs push-ups as bodyweight reps and a plank as a hold", () => {
    expect(kindFor({ name: "Push-ups", target: "8-12 reps" })).toBe("reps");
    expect(kindFor({ name: "Plank", target: "30-45 sec" })).toBe("duration");
    expect(kindFor({ name: "Goblet squat", target: "10-15 reps" })).toBe("weight_reps");
    expect(kindFor({ name: "Easy run", target: "20 min" })).toBe("cardio");
  });

  it("treats Hevy's names and the plan's as the same exercise", () => {
    expect(resolveId("Push Up")).toBe(resolveId("Push-ups"));
    expect(exerciseById(resolveId("Bench Press (Barbell)"))?.equipment).toContain("barbell");
  });
});

const w = (id: string, date: string, exercises: HistoryWorkout["exercises"], source: HistoryWorkout["source"] = "app"): HistoryWorkout => ({ id, date, title: "", source, exercises });
const reps = (n: number, set_type?: "warmup") => ({ weight_kg: null, reps: n, seconds: null, ...(set_type ? { set_type } : {}) });

describe("training analytics", () => {
  it("counts working sets per muscle, secondary muscles as half", () => {
    const pushups = exerciseById(resolveId("Push-ups"))!;
    const a = trainingAnalytics([w("app:1", "2026-12-14", [{ name: "Push-ups", sets: [reps(10), reps(10), reps(5, "warmup")] }])], "2026-12-15", 2);
    expect(a.weeks).toHaveLength(2);
    expect(a.weeks[1]).toMatchObject({ week_start: "2026-12-14", workouts: 1, sets: 2 });
    for (const m of pushups.primary) expect(a.last_7_days[m]).toBe(2);
    for (const m of pushups.secondary.filter((m) => !pushups.primary.includes(m))) expect(a.last_7_days[m]).toBe(1);
  });

  it("finds a record across Hevy's name and this app's, and ignores warm-ups", () => {
    const events = recordEvents([
      w("hevy:1", "2026-07-01", [{ name: "Push Up", sets: [reps(12)] }], "hevy"),
      w("app:2026-12-14", "2026-12-14", [{ name: "Push-ups", sets: [reps(30, "warmup"), reps(13)] }]),
    ]);
    expect(events).toHaveLength(1);
    expect(events[0].set.reps).toBe(13);
  });

  it("never makes a record of a timed warm-up", () => {
    const timed = (seconds: number) => ({ weight_kg: null, reps: null, seconds, distance_m: null });
    const events = recordEvents([
      w("app:2026-12-14", "2026-12-14", [{ name: "Warm-up", sets: [timed(300)] }]),
      w("app:2026-12-16", "2026-12-16", [{ name: "Warm-up", sets: [timed(320)] }]),
    ]);
    expect(events).toHaveLength(0);
  });
});
