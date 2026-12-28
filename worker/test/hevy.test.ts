import { describe, expect, it } from "vitest";
import { routineFromHevy, type HevyRoutine } from "../src/hevy";
import { trainingProblem } from "../src/plan";
import { DEFAULT_TRAINING } from "../src/config";

const routine = (over: Partial<HevyRoutine> = {}): HevyRoutine => ({
  id: "a1b2c3d4-e5f6-4a1b-8c2d-3e4f5a6b7c8d",
  title: "Upper Body",
  folder_id: null,
  exercises: [
    {
      title: "Bench Press (Barbell)",
      rest_seconds: 120,
      notes: "Pause on the chest",
      sets: [
        { type: "warmup", weight_kg: 40, reps: 10 },
        { type: "normal", weight_kg: 70, reps: 8 },
        { type: "normal", weight_kg: 70, reps: 8 },
        { type: "failure", weight_kg: 70, reps: 6 },
      ],
    },
    { title: "Plank", rest_seconds: 60, sets: [{ type: "normal", duration_seconds: 60 }, { type: "normal", duration_seconds: 60 }] },
    { title: "Lat Pulldown (Cable)", rest_seconds: null, sets: [{ type: "normal", reps: 10, rep_range: { start: 8, end: 12 } }] },
  ],
  ...over,
});

describe("routineFromHevy", () => {
  it("turns a Hevy routine into one of their routines", () => {
    const r = routineFromHevy(routine())!;
    expect(r.key).toBe("h_a1b2c3d4e5f6");
    expect(r.title).toBe("Upper Body");
    expect(r.place).toBe("gym");
    const [bench, plank, pulldown] = r.exercises;
    expect(bench).toMatchObject({ name: "Bench Press (Barbell)", sets: 4, target: "6-8 reps", rest_seconds: 120, note: "Pause on the chest" });
    expect(bench.types).toEqual(["warmup", "normal", "normal", "failure"]);
    expect(bench.id).toBeTruthy();
    expect(plank).toMatchObject({ sets: 2, target: "1 min", rest_seconds: 60 });
    expect(plank.types).toBeUndefined();
    expect(pulldown).toMatchObject({ sets: 1, target: "8-12 reps", rest_seconds: 90 });
  });

  it("keeps the same key when imported again, so the routine is updated rather than copied", () => {
    expect(routineFromHevy(routine({ title: "Renamed" }))!.key).toBe(routineFromHevy(routine())!.key);
  });

  it("reads the place from the routine's name or its folder", () => {
    expect(routineFromHevy(routine({ title: "Home push" }))!.place).toBe("home");
    expect(routineFromHevy(routine(), "Home workouts")!.place).toBe("home");
    expect(routineFromHevy(routine(), "Park")!.place).toBe("park");
  });

  it("falls back to 90 seconds of rest when Hevy sends something that is not a number", () => {
    const r = routineFromHevy(routine({ exercises: [{ title: "Plank", rest_seconds: "x" as unknown as number, sets: [{ type: "normal", duration_seconds: 30 }] }] }))!;
    expect(r.exercises[0].rest_seconds).toBe(90);
  });
  it("skips a routine with no exercises", () => {
    expect(routineFromHevy(routine({ exercises: [] }))).toBeNull();
  });

  it("logs an exercise the library does not know by time or distance when its sets say so", () => {
    const r = routineFromHevy(
      routine({
        exercises: [
          { title: "Zz Odd Hold", sets: [{ type: "normal", duration_seconds: 45 }] },
          { title: "Zz Odd Run", sets: [{ type: "normal", distance_meters: 2500, duration_seconds: 900 }] },
        ],
      }),
    )!;
    expect(r.exercises[0]).toMatchObject({ kind: "duration", target: "45 sec" });
    expect(r.exercises[1]).toMatchObject({ kind: "cardio", target: "15 min" });
  });

  it("fits the plan's limits, so the plan still passes its checks with it added", () => {
    const long = routine({
      title: "x".repeat(90),
      exercises: Array.from({ length: 25 }, (_, i) => ({
        title: `Exercise ${i} ${"y".repeat(70)}`,
        rest_seconds: 900,
        notes: "n".repeat(300),
        sets: Array.from({ length: 20 }, () => ({ type: "normal", reps: 10 })),
      })),
    });
    const r = routineFromHevy(long)!;
    expect(trainingProblem({ ...DEFAULT_TRAINING, sessions: [...DEFAULT_TRAINING.sessions, r] })).toBeNull();
  });
});
