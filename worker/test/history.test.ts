import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Config } from "../src/config";
import { lastDone, loadWorkouts } from "../src/history";
import { addDays, weekStart } from "../src/streak";
import { startBackend } from "./backend";

let backend: Awaited<ReturnType<typeof startBackend>>;
beforeAll(async () => void (backend = await startBackend()));
afterAll(() => backend.stop());
beforeEach(() => backend.reset());

const tick = (date: string, exercise: number, set: number, name: string, reps: number | null, kg: number | null = null, type = "normal") =>
  backend.run("INSERT INTO session_set (date, exercise_idx, set_idx, exercise_name, reps, weight_kg, set_type) VALUES (?, ?, ?, ?, ?, ?, ?)", date, exercise, set, name, reps, kg, type);

describe("past workouts", () => {
  it("come back with every set in its place, however they were saved", async () => {
    await tick("2026-12-20", 1, 0, "Plank", null);
    await tick("2026-12-20", 0, 1, "Goblet squat", 8, 22.5);
    await tick("2026-12-20", 0, 0, "Goblet squat", 10, 12.25, "warmup");
    await backend.run("INSERT INTO extra_workout (id, date, title, place, exercises) VALUES ('x1', '2026-12-21', 'More', 'home', '[]')");
    await backend.run("INSERT INTO extra_set (workout_id, exercise_idx, set_idx, exercise_name, reps) VALUES ('x1', 0, 0, 'Push-ups', 15)");
    const all = await loadWorkouts(backend.DB);
    expect(all.map((w) => [w.id, w.exercises.map((e) => [e.name, e.sets.map((s) => [s.set_type, s.reps, s.weight_kg])])])).toEqual([
      ["app:2026-12-20", [["Goblet squat", [["warmup", 10, 12.25], ["normal", 8, 22.5]]], ["Plank", [["normal", null, null]]]]],
      ["extra:x1", [["Push-ups", [["normal", 15, null]]]]],
    ]);
    expect((await loadWorkouts(backend.DB, "2026-12-21")).map((w) => w.id)).toEqual(["extra:x1"]);
  });

  it("the last time is found in recent months, and further back when it was longer ago", async () => {
    await tick("2026-01-10", 0, 0, "Push-ups", 5);
    await tick("2026-01-10", 1, 0, "Goblet squat", 6, 10);
    await tick("2026-12-10", 0, 0, "Goblet squat", 9, 20);
    const last = await lastDone(backend.DB, [{ name: "Goblet squat" }, { name: "Push-ups" }, { name: "Plank" }], "2026-12-20", "app:2026-12-20");
    expect(last.map((x) => x?.date ?? null)).toEqual(["2026-12-10", "2026-01-10", null]);
    expect((await lastDone(backend.DB, [{ name: "Goblet squat" }], "2026-12-20", "app:2026-12-20"))[0]?.sets[0].reps).toBe(9);
  });
});

describe("sums done on every request", () => {
  it("days and weeks are right across years, leap days and before 1970", () => {
    const plain = (date: string, n: number) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    for (const from of ["1969-12-20", "2024-02-20", "2026-12-20"]) {
      for (let i = 0; i < 40; i++) {
        const day = plain(from, i);
        expect(addDays(from, i)).toBe(day);
        const monday = weekStart(day);
        expect(new Date(`${monday}T00:00:00Z`).getUTCDay()).toBe(1);
        expect(monday <= day && day < addDays(monday, 7)).toBe(true);
      }
    }
  });

  it("a setting answers with what was in force on each day", async () => {
    await backend.run("INSERT INTO config (key, effective_from, body) VALUES ('habits', '2026-12-10', ?), ('habits', '2026-12-20', ?)", JSON.stringify([{ key: "a", name: "A" }]), JSON.stringify([{ key: "b", name: "B" }]));
    const cfg = await Config.load(backend.DB);
    const on = (date: string) => cfg.get("habits", date).map((h) => h.key);
    expect([on("2026-12-15"), on("2026-12-20"), on("2026-12-19"), on("2027-01-01")]).toEqual([["a"], ["b"], ["a"], ["b"]]);
  });
});
