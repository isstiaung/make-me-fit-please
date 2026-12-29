// The plans someone can start from, at setup or later in Settings. Every one starts easy and adds a
// little each block (one time through its order), and any training days can be chosen for it.
import { DEFAULT_TRAINING, type PlannedExercise, type PlannedSession, type Training } from "./config";
import type { Equipment } from "./library";
import { REST } from "./plan";
import { fitExercise } from "./swaps";

export const STARTERS = ["home", "bodyweight", "gym", "running", "empty"] as const;
export type Starter = (typeof STARTERS)[number];
export const isStarter = (x: unknown): x is Starter => STARTERS.includes(x as Starter);

const warmUp = (note: string): PlannedExercise => ({ name: "Warm-up", sets: 1, target: "5 min", rest_seconds: 0, note });
const rest = DEFAULT_TRAINING.sessions.find((s) => s.key === REST)!;

/** Main lifts: 2 sets in the first block, then 3. The weight is what goes up after that. */
const LIFT = { sets: [2, 3] };

// Barbell strength three days a week: two sessions in turn, so each is done three times in two
// weeks. Three rounds of the pair make a block, which is those two weeks.
const GYM: Training = {
  days: [1, 3, 5],
  order: ["gym_a", "gym_b", "gym_a", "gym_b", "gym_a", "gym_b"],
  optional: [],
  sessions: [
    {
      key: "gym_a",
      title: "Gym A: squat, bench, row",
      place: "gym",
      minutes: 50,
      exercises: [
        warmUp("Easy cardio, then a set with the empty bar before each lift"),
        { name: "Back squat", sets: 2, target: "5-8 reps", rest_seconds: 150, note: "Start with the empty bar and the safety bars set. Add weight only while every rep is clean", add_kg: 2.5, ramp: LIFT },
        { name: "Bench press", sets: 2, target: "5-8 reps", rest_seconds: 150, note: "Start with the empty bar. Use the safety pins if you are alone", add_kg: 2.5, ramp: LIFT },
        { name: "Barbell row", sets: 2, target: "8-10 reps", rest_seconds: 120, note: "Start light, back flat, and pull to the belly", add_kg: 2.5, ramp: LIFT },
        { name: "Plank", sets: 2, target: "30-45 sec", rest_seconds: 45, note: "", ramp: { sets: [2, 3] } },
      ],
    },
    {
      key: "gym_b",
      title: "Gym B: deadlift, press",
      place: "gym",
      minutes: 50,
      exercises: [
        warmUp("Easy cardio, hip hinges, then a light set before each lift"),
        { name: "Deadlift", sets: 2, target: "5-8 reps", rest_seconds: 180, note: "Start light, with the bar over the middle of your feet. Stop the set if your back rounds", add_kg: 5 },
        { name: "Overhead press", sets: 2, target: "6-10 reps", rest_seconds: 120, note: "Start with the empty bar. Squeeze your glutes so your back does not arch", add_kg: 2.5, ramp: LIFT },
        { name: "One-arm dumbbell row", sets: 2, target: "8-12 reps each side", rest_seconds: 60, note: "Free hand on a bench, back flat", ramp: LIFT },
        { name: "Dumbbell lunge", sets: 2, target: "8-12 reps each leg", rest_seconds: 90, note: "Light dumbbells. Step forward and back, alternating legs" },
        { name: "Dead bug", sets: 2, target: "8-12 reps each side", rest_seconds: 45, note: "Lower back pressed into the mat" },
      ],
    },
    rest,
  ],
};

/** A run whose running and walking change week by week. */
const run = (key: string, title: string, minutes: number, note: string, weeks: string[]): PlannedSession => ({
  key,
  title,
  place: "park",
  minutes,
  exercises: [{ name: "Run intervals", id: "x_run_intervals", sets: 1, target: weeks[0], rest_seconds: 0, note, ramp: { target: weeks } }],
});

// From running one minute at a time to thirty in one go, over ten weeks. A block is one week. The
// minutes spent running go 24, 24, 32, 45, 52, 60, 70, 74, 75, 85, so no week is a big jump.
const RUNNING: Training = {
  days: [1, 2, 4, 6],
  order: ["run_short", "run_strength", "run_middle", "run_long"],
  optional: [],
  sessions: [
    run("run_short", "Short run and walk", 30, "5 min brisk walk first and last. Run slowly enough to talk", [
      "6 x 1 min run, 2 min walk",
      "6 x 1 min run, 90 sec walk",
      "4 x 2 min run, 2 min walk",
      "4 x 3 min run, 2 min walk",
      "4 x 4 min run, 90 sec walk",
      "3 x 5 min run, 90 sec walk",
      "2 x 8 min run, 2 min walk",
      "20 min easy run",
      "20 min easy run",
      "20 min easy run",
    ]),
    {
      key: "run_strength",
      title: "Strength for running",
      place: "home",
      minutes: 25,
      exercises: [
        warmUp("Leg swings, hip circles, 15 bodyweight squats"),
        { name: "Goblet squat", sets: 2, target: "10-15 reps", rest_seconds: 60, note: "A dumbbell held at the chest", ramp: { sets: [2, 2, 3] } },
        { name: "Dumbbell glute bridge", sets: 2, target: "10-15 reps", rest_seconds: 60, note: "Back on the mat, a dumbbell on your hips", ramp: { sets: [2, 2, 3] } },
        { name: "Single-leg standing calf raise", id: "x_single_leg_standing_calf_raise", sets: 2, target: "10-15 reps each leg", rest_seconds: 45, note: "A hand on the wall. Slow on the way down" },
        { name: "Push-ups", sets: 2, target: "6-12 reps", rest_seconds: 60, note: "Knees down if your form breaks" },
        { name: "One-arm dumbbell row", sets: 2, target: "8-12 reps each side", rest_seconds: 60, note: "Free hand on your knee, back flat" },
        { name: "Plank", sets: 2, target: "30-45 sec", rest_seconds: 45, note: "" },
      ],
    },
    run("run_middle", "Run and walk", 35, "5 min brisk walk first and last. Slow is right", [
      "8 x 1 min run, 2 min walk",
      "8 x 1 min run, 90 sec walk",
      "5 x 2 min run, 2 min walk",
      "5 x 3 min run, 2 min walk",
      "4 x 4 min run, 90 sec walk",
      "4 x 5 min run, 90 sec walk",
      "3 x 8 min run, 2 min walk",
      "2 x 12 min run, 2 min walk",
      "25 min easy run",
      "30 min easy run",
    ]),
    run("run_long", "Long run and walk", 45, "5 min brisk walk first and last. Repeat a week if it felt too hard", [
      "10 x 1 min run, 2 min walk",
      "10 x 1 min run, 90 sec walk",
      "7 x 2 min run, 2 min walk",
      "6 x 3 min run, 2 min walk",
      "5 x 4 min run, 90 sec walk",
      "5 x 5 min run, 90 sec walk",
      "3 x 10 min run, 2 min walk",
      "2 x 15 min run, 2 min walk",
      "30 min easy run",
      "35 min easy run",
    ]),
    rest,
  ],
};

/** Nothing planned: every day is a walk until the person builds routines and puts them in an order. */
const EMPTY: Training = { days: [], order: [], optional: [], sessions: [rest] };

/** A starter plan for someone with `has` at home. Exercises they lack the equipment for are replaced for good. */
export function starterPlan(which: Starter, has: Equipment[], days?: number[]): Training {
  if (which === "empty") return EMPTY;
  const base = which === "gym" ? GYM : which === "running" ? RUNNING : DEFAULT_TRAINING;
  const kit = which === "bodyweight" ? [] : has;
  // Its own strength sessions, so someone can go between this and the plan with dumbbells.
  const own = (key: string) => (which === "bodyweight" && base.sessions.some((s) => s.key === key && s.place === "home") ? `bw_${key}` : key);
  return {
    ...base,
    days: days ?? base.days,
    order: base.order.map(own),
    // The one-off gym session is only for someone with a barbell to use.
    optional: kit.includes("barbell") ? base.optional : [],
    // What is done at a gym uses the gym's equipment, not what is at home.
    sessions: base.sessions.map((s) => ({ ...s, key: own(s.key), ...(own(s.key) === s.key ? {} : { title: `${s.title}, no equipment` }), exercises: s.place === "gym" ? s.exercises : s.exercises.map((e) => fitExercise(e, kit, undefined, true)) })),
  };
}

/**
 * Moving to another starter plan later. Every routine the person has stays, as they left it, so
 * nothing they built or changed is lost, and going back to a plan picks up where it was.
 */
export function switchPlan(now: Training, which: Starter, has: Equipment[]): Training {
  const next = starterPlan(which, has);
  const mine = new Map(now.sessions.map((s) => [s.key, s]));
  const fresh = next.sessions.map((s) => mine.get(s.key) ?? s);
  const keys = new Set(fresh.map((s) => s.key));
  return { ...next, sessions: [...fresh, ...now.sessions.filter((s) => !keys.has(s.key))] };
}
