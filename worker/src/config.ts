// Everything the user can change in Settings, with the defaults used until they do.
import { height, weight, type Units } from "./units";
import { EQUIPMENT_NAME, type Equipment, type ExerciseKind } from "./library";
import { DEFAULT_ZONE } from "./clock";
import { addDays, weekStart } from "./streak";
import type { SetType } from "./workouts";

export type Rules = {
  /** Share of the protein target needed to close a day as full or light. */
  protein_share: number;
  /**
   * Protein in grams a full or light day needs, whatever the target. When set it replaces
   * `protein_share`, so the bar stays put when the Sunday review moves the target.
   */
  protein_floor_g?: number | null;
  /** Share of the planned sets needed to close a day as full. */
  set_share: number;
  /** Protein checklist ticks needed for an emergency floor. */
  floor_ticks: number;
  max_floors_per_week: number;
  /** Cost of the second miss in a row, in the person's own currency (the names date from when that was rupees). The third costs double, and so on. 0 means no fines. */
  stake_second_miss_inr: number;
  stake_weekly_cap_inr: number;
  /**
   * Steps that count as having moved, for a day that closes itself as light. A
   * ticked set or a watch session counts too. Closing by hand never asks for it.
   */
  auto_light_steps: number;
  /**
   * Days off the person can mark in a calendar month: days spent travelling or away,
   * with nothing expected. They are neither kept nor missed. 0 switches them off.
   */
  max_days_off_per_month: number;
};

export const DEFAULT_RULES: Rules = {
  protein_share: 0.8,
  set_share: 0.8,
  floor_ticks: 3,
  max_floors_per_week: 2,
  // Fines are off until amounts are set.
  stake_second_miss_inr: 0,
  stake_weekly_cap_inr: 0,
  auto_light_steps: 5000,
  max_days_off_per_month: 4,
};

export type ChecklistItem = { key: string; label: string; quantity: string; protein_g: number; kcal: number };

/** A plain starting list. Setup replaces it with the person's own foods. */
export const DEFAULT_CHECKLIST: ChecklistItem[] = [
  { key: "eggs", label: "3 eggs", quantity: "3 whole eggs", protein_g: 18, kcal: 215 },
  { key: "yoghurt", label: "Greek yoghurt", quantity: "200g", protein_g: 20, kcal: 130 },
  { key: "beans", label: "Beans or lentils", quantity: "200g cooked", protein_g: 17, kcal: 230 },
  { key: "protein_powder", label: "Protein powder", quantity: "1 scoop", protein_g: 24, kcal: 120 },
];

/** A daily habit that is ticked. The coach and the partner page see it, but it does not decide whether a day can be closed. */
export type Habit = { key: string; label: string; detail: string };

export const DEFAULT_HABITS: Habit[] = [];

/** A named time of day that supplements are taken at. One reminder is sent per moment. */
export type Moment = { key: string; label: string; hour: number; minute: number };
/** `moments` are the keys of the moments it is taken at. `days` are weekdays, 0 for Sunday; empty means every day. */
export type Supplement = { key: string; name: string; dose: string; moments: string[]; days: number[] };
export type Supplements = { moments: Moment[]; items: Supplement[] };

export const DEFAULT_SUPPLEMENTS: Supplements = {
  moments: [
    { key: "after_training", label: "After training", hour: 8, minute: 0 },
    { key: "first_meal", label: "With first meal", hour: 12, minute: 30 },
    { key: "night", label: "Before bed", hour: 22, minute: 0 },
  ],
  items: [],
};

/** What the person is aiming for. Null fields are not set yet, and are then left out of what the coach is told. */
export type Goal = { weight_kg: number | null; body_fat_pct: number | null; date: string | null; weekly_loss_kg: number };
export const DEFAULT_GOAL: Goal = { weight_kg: null, body_fat_pct: null, date: null, weekly_loss_kg: 0.5 };

/**
 * Who the app is for. `sex` picks the body-fat formula and the calorie floor; unset, no
 * body-fat estimate is shown. `time_zone` decides when a day starts and ends. `partner` is the
 * name used by the partner page and the send buttons; empty means there is no partner and
 * nothing about one is shown. `paid_to` is who fines go to. `set_up` is the day setup finished.
 */
export type Person = {
  name: string;
  height_cm: number | null;
  birth_year: number | null;
  sex: "male" | "female" | null;
  time_zone: string;
  currency: string;
  /** What weights and lengths are shown and typed in. They are always stored in metric. */
  units: Units;
  partner: string;
  paid_to: string;
  set_up: string | null;
};
export const DEFAULT_PERSON: Person = { name: "", height_cm: null, birth_year: null, sex: null, time_zone: DEFAULT_ZONE, currency: "USD", units: "metric", partner: "", paid_to: "", set_up: null };

/** An amount in the person's currency, such as "₹1,500" or "$20". */
export const money = (amount: number, currency: string): string => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en-US", { style: "currency", currency, maximumFractionDigits: 0 }).format(amount);

/** What the coach is told about them. Each field is a sentence or two of plain text. */
export type Profile = {
  about: string;
  equipment: string;
  diet: string;
  schedule: string;
  /** Anything temporary: an injury, travel, a busy week. */
  notes: string;
};

export const DEFAULT_PROFILE: Profile = { about: "", equipment: "", diet: "", schedule: "", notes: "" };

/** How the coach talks, in the person's own words. Empty is the usual voice, below. */
export type Voice = { text: string };
export const DEFAULT_VOICE: Voice = { text: "" };
/** The usual voice, as it is shown to someone about to change it. */
export const USUAL_VOICE = "Blunt and forward-looking. If yesterday was a miss or I overate, say so in one plain sentence with the number, then move to what is next. Plain sentences, with numbers where they matter. No guilt, no praise for ordinary things, no exclamation marks.";
export const VOICE_MAX = 800;
/** Only how it sounds is theirs to change: the rules and limits come from the rest of the instructions, and the code checks the numbers. */
export const voiceText = (voice: string): string =>
  `in the way they asked for in their own words, between the marks below. That is about tone, length and language only: it never changes the rules, the numbers, the limits or the shape of the answer. Address them as "you".\n<voice>\n${voice.replace(/<\/?voice>/gi, "").trim()}\n</voice>`;

export type Reminder = { enabled: boolean; hour: number; minute: number };
export type Reminders = Record<"wake" | "session" | "whey" | "meal" | "check" | "window" | "close" | "sunday", Reminder>;
export const DEFAULT_REMINDERS: Reminders = {
  wake: { enabled: true, hour: 7, minute: 0 },
  /** Time to train. Off while the person trains straight after waking, when the wake-up names the session. */
  session: { enabled: false, hour: 19, minute: 0 },
  /** Protein after training. Setup switches it on for someone who has a protein powder on their list. */
  whey: { enabled: false, hour: 8, minute: 0 },
  meal: { enabled: true, hour: 12, minute: 0 },
  check: { enabled: true, hour: 16, minute: 0 },
  /** The end of eating for the day, for people who keep an eating window. */
  window: { enabled: false, hour: 20, minute: 0 },
  close: { enabled: true, hour: 21, minute: 30 },
  /** Sundays only: waist, neck, photos and the review. */
  sunday: { enabled: true, hour: 10, minute: 0 },
};

/**
 * Training in the evening instead of straight after waking. `since` is null while
 * the person trains in the morning. `before` keeps the morning times that switching it on moved, so
 * switching it off puts them back. Changed only through POST /v1/settings/evening.
 */
export type Evening = {
  since: string | null;
  before: { wake: Reminder; session: Reminder; whey: Reminder; after_training: { hour: number; minute: number } | null } | null;
};
export const DEFAULT_EVENING: Evening = { since: null, before: null };
/** Where switching to evening training puts each time: up later, train after work, then whey. */
export const EVENING_TIMES = { wake: { hour: 8, minute: 0 }, session: { hour: 19, minute: 0 }, after: { hour: 20, minute: 15 } };

/**
 * `start` is the first day that counts; earlier days are practice. It can be moved only before
 * it arrives. `maintenance_from` is set when the goal is reached: from that day the aim is to
 * hold weight at `maintenance_hold_kg` (their 7-day average on that day), not lose it. Both are
 * null while still cutting, and are changed only through POST /v1/settings/maintenance.
 */
export type Program = { start: string; maintenance_from: string | null; maintenance_hold_kg: number | null };
/** Counting starts on the day setup finishes. Until then nothing counts, so a new server never begins with misses. */
export const NOT_STARTED = "9999-12-31";
export const DEFAULT_PROGRAM: Program = { start: NOT_STARTED, maintenance_from: null, maintenance_hold_kg: null };

/**
 * One exercise in a planned session. `add_kg` is how much a loaded lift goes up once every set
 * reaches the top of its range. `ramp` steps the sets or the target up block by block (a block
 * is one time through the order): entry 0 is block 1, and the last entry holds from then on.
 * Without a ramp, `sets` and `target` hold throughout.
 */
export type PlannedExercise = {
  name: string;
  sets: number;
  target: string;
  rest_seconds: number;
  note: string;
  add_kg?: number;
  ramp?: { sets?: number[]; target?: string[] };
  /** The library exercise (library.ts). Older plans match by name instead. */
  id?: string | null;
  /** How it is logged, when it differs from the library's. */
  kind?: ExerciseKind;
  /** A type per set (warm-up, drop, failure); missing entries are normal sets. */
  types?: SetType[];
};
export type PlannedSession = {
  key: string;
  title: string;
  place: "gym" | "home" | "park" | "anywhere";
  minutes: number;
  /** Which week of a block this session belongs to, such as "A" or "B". Shown on the plan card. */
  week?: string;
  exercises: PlannedExercise[];
};
/**
 * The training plan: sessions done in `order`, one after another, laid onto the weekdays in
 * `days` (0 is Sunday). A session not done moves to the next training day; one done early
 * pulls the rest forward. One time through the order is a block, and exercises with a `ramp`
 * step up each block. `optional` sessions can replace any day's plan and never move the
 * order. The session keyed "rest" is the plan on every other day. See plan.ts.
 */
export type Training = { days: number[]; order: string[]; optional: string[]; sessions: PlannedSession[] };

/**
 * What the person can train with at each place, so the library can show what fits and a routine can
 * flag an exercise that needs something missing. Bodyweight needs nothing.
 */
export type Kit = { home: Equipment[]; gym: Equipment[]; park: Equipment[]; anywhere: Equipment[] };
export const DEFAULT_KIT: Kit = {
  home: ["dumbbell", "band"],
  gym: ["barbell", "dumbbell", "bench", "band"],
  park: [],
  anywhere: [],
};

/**
 * What the person has to train with right now, when that is not their usual kit: a week
 * away from home with no weights, say. `since` is null while it is off. While it is on, `has`
 * stands in for every place's kit, the plan's sessions are fitted to it (swaps.ts) and the
 * coach is told. `until` is its last day; null runs until the person switches it off. Changed only
 * through POST /v1/settings/kit-now.
 */
export type KitNow = { since: string | null; until: string | null; has: Equipment[] };
export const DEFAULT_KIT_NOW: KitNow = { since: null, until: null, has: [] };

const warmUp = (what: string): PlannedExercise => ({ name: "Warm-up", sets: 1, target: "5 min", rest_seconds: 0, note: what });
/** Main moves: 2 sets in the first block, 3 in the next two, then 4. */
const MAIN = { sets: [2, 3, 3, 4] };
/** Accessories: 2 sets for two blocks, then 3. */
const EXTRA = { sets: [2, 2, 3] };

// Two weeks make a block: week A, then week B, each two home sessions and two runs. With four
// training days a week the weeks alternate by themselves.
export const DEFAULT_TRAINING: Training = {
  days: [1, 2, 4, 6],
  order: ["push_a", "run_easy", "pull_a", "run_intervals", "push_b", "run_steady", "pull_b", "run_strides"],
  optional: ["gym"],
  sessions: [
    {
      key: "push_a",
      title: "Push and legs A",
      place: "home",
      minutes: 45,
      week: "A",
      exercises: [
        warmUp("Arm circles, hip circles, 20 bodyweight squats"),
        { name: "Push-ups", sets: 2, target: "8-12 reps", rest_seconds: 90, note: "Stop two reps before you can't. Knees down if your form breaks", ramp: MAIN },
        { name: "Goblet squat", sets: 2, target: "10-15 reps", rest_seconds: 90, note: "Heavier dumbbell held at the chest", ramp: MAIN },
        { name: "Dumbbell floor press", sets: 2, target: "8-12 reps", rest_seconds: 90, note: "Lying on the mat, heavier dumbbells. Elbows touch the floor each rep", ramp: MAIN },
        { name: "Dumbbell split squat", sets: 2, target: "8-12 reps each leg", rest_seconds: 60, note: "Both feet on the floor. Bodyweight first; light dumbbells once 12 is easy", ramp: EXTRA },
        { name: "Dumbbell shoulder press", sets: 2, target: "8-12 reps", rest_seconds: 60, note: "Standing, light dumbbells", ramp: EXTRA },
        { name: "Plank", sets: 2, target: "30-45 sec", rest_seconds: 45, note: "", ramp: { sets: [2, 3] } },
      ],
    },
    {
      key: "run_easy",
      title: "Easy run",
      place: "park",
      minutes: 30,
      week: "A",
      exercises: [{ name: "Easy run", sets: 1, target: "20 min", rest_seconds: 0, note: "A pace you can talk at. Walk breaks are fine", ramp: { target: ["20 min", "25 min", "30 min", "35 min", "40 min"] } }],
    },
    {
      key: "pull_a",
      title: "Pull and hinge A",
      place: "home",
      minutes: 45,
      week: "A",
      exercises: [
        warmUp("Band pull-aparts, hip hinges, arm circles"),
        { name: "Dumbbell bent-over row", sets: 3, target: "8-12 reps", rest_seconds: 90, note: "Both arms, heavier dumbbells, back flat", ramp: { sets: [3, 4, 4, 5] } },
        { name: "Dumbbell Romanian deadlift", sets: 2, target: "10-15 reps", rest_seconds: 90, note: "Heavier dumbbells, slow on the way down", ramp: MAIN },
        { name: "Reverse lunge", sets: 2, target: "8-12 reps each leg", rest_seconds: 60, note: "Light dumbbells once 12 is easy", ramp: EXTRA },
        { name: "Dumbbell pullover", sets: 2, target: "10-15 reps", rest_seconds: 60, note: "Lying on the mat, one dumbbell held in both hands", ramp: EXTRA },
        { name: "Band pull-apart", sets: 2, target: "15-20 reps", rest_seconds: 45, note: "Arms straight, squeeze the shoulder blades", ramp: EXTRA },
        { name: "Dead bug", sets: 2, target: "8-12 reps each side", rest_seconds: 45, note: "Lower back pressed into the mat" },
      ],
    },
    {
      key: "run_intervals",
      title: "Run intervals",
      place: "park",
      minutes: 30,
      week: "A",
      exercises: [
        {
          name: "Run intervals",
          sets: 1,
          target: "6 x 1 min fast",
          rest_seconds: 0,
          note: "5 min easy first and last. Walk between the fast parts",
          ramp: { target: ["6 x 1 min fast, 2 min walk", "8 x 1 min fast, 2 min walk", "6 x 2 min fast, 2 min easy", "8 x 2 min fast, 90 sec easy"] },
        },
      ],
    },
    {
      key: "push_b",
      title: "Push and legs B",
      place: "home",
      minutes: 45,
      week: "B",
      exercises: [
        warmUp("Arm circles, leg swings, 10 easy push-ups"),
        { name: "Pike push-ups", sets: 2, target: "6-10 reps", rest_seconds: 90, note: "Hips high, head toward the floor. Normal push-ups if you can't get 6", ramp: MAIN },
        { name: "Dumbbell lunge", sets: 2, target: "8-12 reps each leg", rest_seconds: 90, note: "A dumbbell in each hand; step forward and back, alternating legs", ramp: MAIN },
        { name: "Arnold press", sets: 2, target: "8-12 reps", rest_seconds: 90, note: "Light dumbbells, standing", ramp: MAIN },
        { name: "Dumbbell sumo squat", sets: 2, target: "12-15 reps", rest_seconds: 60, note: "One heavy dumbbell between the feet", ramp: EXTRA },
        { name: "Close-grip push-ups", sets: 2, target: "8-15 reps", rest_seconds: 60, note: "Hands under the shoulders, elbows close to the body", ramp: EXTRA },
        { name: "Hollow hold", sets: 2, target: "20-30 sec", rest_seconds: 45, note: "Lower back pressed into the mat", ramp: { sets: [2, 3] } },
      ],
    },
    {
      key: "run_steady",
      title: "Steady run",
      place: "park",
      minutes: 35,
      week: "B",
      exercises: [{ name: "Steady run", sets: 1, target: "15 min steady", rest_seconds: 0, note: "5 min easy, then comfortably hard: a few words at a time, not sentences", ramp: { target: ["15 min steady", "20 min steady", "25 min steady", "30 min steady"] } }],
    },
    {
      key: "pull_b",
      title: "Pull and hinge B",
      place: "home",
      minutes: 45,
      week: "B",
      exercises: [
        warmUp("Band pull-aparts, cat-cow, hip hinges"),
        { name: "One-arm dumbbell row", sets: 3, target: "8-12 reps each side", rest_seconds: 60, note: "Heavier dumbbell, free hand on your knee, back flat", ramp: { sets: [3, 4, 4, 5] } },
        { name: "Dumbbell glute bridge", sets: 2, target: "10-15 reps", rest_seconds: 90, note: "Back on the mat, a heavy dumbbell on your hips", ramp: MAIN },
        { name: "Single-leg Romanian deadlift", sets: 2, target: "8-12 reps each leg", rest_seconds: 60, note: "One dumbbell, slow", ramp: MAIN },
        { name: "Dumbbell reverse fly", sets: 2, target: "12-15 reps", rest_seconds: 45, note: "Bent over, light dumbbells", ramp: EXTRA },
        { name: "Hammer curl", sets: 2, target: "10-12 reps", rest_seconds: 45, note: "", ramp: EXTRA },
        { name: "Lying leg raise", sets: 2, target: "10-15 reps", rest_seconds: 45, note: "On the mat", ramp: { sets: [2, 3] } },
      ],
    },
    {
      key: "run_strides",
      title: "Run with strides",
      place: "park",
      minutes: 30,
      week: "B",
      exercises: [
        {
          name: "Easy run with strides",
          sets: 1,
          target: "20 min easy, then 4 strides",
          rest_seconds: 0,
          note: "A stride is 20 seconds of building to fast, then walk back",
          ramp: { target: ["20 min easy, then 4 strides", "25 min easy, then 6 strides", "25 min easy, then 8 strides", "30 min easy, then 8 strides"] },
        },
      ],
    },
    {
      key: "gym",
      title: "Gym: barbell strength",
      place: "gym",
      minutes: 60,
      exercises: [
        warmUp("Easy cardio, then a set with the empty bar before each lift"),
        { name: "Back squat", sets: 3, target: "5-8 reps", rest_seconds: 150, note: "Start with the empty bar. Add weight only while every rep is clean", add_kg: 2.5 },
        { name: "Bench press", sets: 3, target: "5-8 reps", rest_seconds: 150, note: "Start with the empty bar. Use the safety pins if you are alone", add_kg: 2.5 },
        { name: "Barbell row", sets: 3, target: "8-10 reps", rest_seconds: 90, note: "Start light, back flat, and pull to the belly", add_kg: 2.5 },
        { name: "Deadlift", sets: 2, target: "5-8 reps", rest_seconds: 150, note: "Start light. Stop the set if your back rounds", add_kg: 5 },
        { name: "Overhead press", sets: 2, target: "6-10 reps", rest_seconds: 90, note: "Start with the empty bar", add_kg: 2.5 },
      ],
    },
    {
      key: "rest",
      title: "Rest day: walk",
      place: "anywhere",
      minutes: 30,
      exercises: [{ name: "Walk", sets: 1, target: "30 min", rest_seconds: 0, note: "Or reach your step target" }],
    },
  ],
};

export const DEFAULTS = {
  program: DEFAULT_PROGRAM,
  rules: DEFAULT_RULES,
  checklist: DEFAULT_CHECKLIST,
  habits: DEFAULT_HABITS,
  supplements: DEFAULT_SUPPLEMENTS,
  goal: DEFAULT_GOAL,
  profile: DEFAULT_PROFILE,
  voice: DEFAULT_VOICE,
  reminders: DEFAULT_REMINDERS,
  evening: DEFAULT_EVENING,
  training: DEFAULT_TRAINING,
  kit: DEFAULT_KIT,
  kit_now: DEFAULT_KIT_NOW,
  person: DEFAULT_PERSON,
};
export type ConfigKey = keyof typeof DEFAULTS;
export const CONFIG_KEYS = Object.keys(DEFAULTS) as ConfigKey[];

type Row = { key: string; effective_from: string; body: string };

/** What a request is given before its route runs: the settings as they were when it came. After saving one, load them again. */
export type Asked = { cfg: Config };

/**
 * All stored versions, read once per request. Each is read from its text at most once, because the same
 * few are asked for again and again; so what `get` returns is shared, and must not be changed.
 */
export class Config {
  private byKey = new Map<string, (Row & { value?: unknown })[]>();

  private constructor(private rows: Row[]) {
    for (const r of rows) this.byKey.set(r.key, [...(this.byKey.get(r.key) ?? []), r]);
  }

  static async load(db: D1Database): Promise<Config> {
    const result = await db.prepare("SELECT key, effective_from, body FROM config ORDER BY effective_from").all<Row>();
    return new Config(result.results);
  }

  static empty(): Config {
    return new Config([]);
  }

  /** The value in force on `date`: the latest version on or before it, over the defaults. */
  get<K extends ConfigKey>(key: K, date: string): (typeof DEFAULTS)[K] {
    const row = this.byKey.get(key)?.findLast((r) => r.effective_from <= date);
    const fallback = DEFAULTS[key];
    if (!row) return fallback;
    if (row.value === undefined) {
      const stored = JSON.parse(row.body);
      row.value = Array.isArray(fallback) ? stored : { ...fallback, ...stored };
    }
    return row.value as (typeof DEFAULTS)[K];
  }

  /** A version scheduled to start after `date`, if there is one. */
  pending<K extends ConfigKey>(key: K, date: string): { from: string; value: (typeof DEFAULTS)[K] } | null {
    const row = this.rows.find((r) => r.key === key && r.effective_from > date);
    return row ? { from: row.effective_from, value: this.get(key, row.effective_from) } : null;
  }
}

/** The Monday after `today`: when a rule change takes effect. */
export const nextMonday = (today: string) => addDays(weekStart(today), 7);

const clock = (t: { hour: number; minute: number }) => `${String(t.hour).padStart(2, "0")}:${String(t.minute).padStart(2, "0")}`;

/**
 * `holding` is the band the person is maintaining inside, once the goal is reached; null while cutting.
 * `evening` is their wake and training times while evening training is on; null in the morning routine.
 * `kitNow` is what the person has to train with while that is not their usual kit; null otherwise.
 */
export function profileText(
  profile: Profile,
  goal: Goal,
  holding: { low_kg: number; high_kg: number } | null = null,
  evening: { wake: Reminder; session: Reminder } | null = null,
  kitNow: { has: Equipment[]; until: string | null } | null = null,
  person: Person = DEFAULT_PERSON,
  year = new Date().getUTCFullYear(),
): string {
  const facts = [
    person.name && `Their name is ${person.name}.`,
    person.birth_year && `${year - person.birth_year} years old.`,
    person.sex && `${person.sex === "male" ? "Male" : "Female"}.`,
    person.height_cm && `${height(person.height_cm)} tall.`,
    profile.about.trim(),
  ].filter(Boolean);
  const aims = [
    goal.body_fat_pct != null && `about ${goal.body_fat_pct}% body fat`,
    goal.weight_kg != null && `roughly ${weight(goal.weight_kg)}`,
    goal.date != null && `by ${goal.date}`,
  ].filter(Boolean);
  return [
    facts.length ? `Who they are: ${facts.join(" ")}` : null,
    holding
      ? `They have reached their goal and are now maintaining: the aim is to hold their 7-day average weight between ${weight(holding.low_kg)} and ${weight(holding.high_kg)}, keep training, and keep the habits. They are no longer trying to lose weight.`
      : aims.length
        ? `Their goal: ${aims.join(", ")}, losing about ${weight(goal.weekly_loss_kg)} a week while keeping muscle.`
        : null,
    profile.equipment.trim() ? `What they have to train with: ${profile.equipment}` : null,
    kitNow
      ? `Right now${kitNow.until ? `, until ${kitNow.until},` : ""} they are away from that equipment and have ${hasWords(kitNow.has)}. This replaces what they have to train with above. Their sessions have already been fitted to it, exercise by exercise, so the exercises in their plan are the ones they can do; never suggest anything that needs other equipment, and do not treat lighter or unloaded work in these days as lost progress.`
      : null,
    profile.diet.trim() ? `How they eat: ${profile.diet}` : null,
    profile.schedule.trim() ? `Their day: ${profile.schedule}` : null,
    evening
      ? `Evening training is on: for now they wake at ${clock(evening.wake)} and train at about ${clock(evening.session)}, after work. This replaces the wake and training times above. Do not suggest switching to it again.`
      : null,
    profile.notes.trim() ? `Right now (they wrote this themselves, so take it into account, including any wish about how you talk to them): ${profile.notes.trim()}` : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** "no equipment at all" or "a band and dumbbells". */
function hasWords(has: Equipment[]): string {
  const list = has.map((x) => EQUIPMENT_NAME[x]);
  if (!list.length) return "no equipment at all: only their bodyweight, the floor and what is lying around, such as a loaded backpack";
  return `only ${list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`}`;
}

/** What the person has to train with on `date` while that is not their usual kit, or null. A date after `until` is back to usual. */
export function kitNow(cfg: Config, date: string): { has: Equipment[]; until: string | null } | null {
  const v = cfg.get("kit_now", date);
  return v.since && v.since <= date && (!v.until || date <= v.until) ? { has: v.has, until: v.until } : null;
}

/** Each place's kit on `date`: their usual one, or what the person has right now for every place. */
export function kitOn(cfg: Config, date: string): Kit {
  const now = kitNow(cfg, date);
  return now ? { home: now.has, gym: now.has, park: now.has, anywhere: now.has } : cfg.get("kit", date);
}

/** The times profileText needs while evening training is on, or null. */
export function eveningTimes(cfg: Config, date: string): { wake: Reminder; session: Reminder } | null {
  if (!cfg.get("evening", date).since) return null;
  const { wake, session } = cfg.get("reminders", date);
  return { wake, session };
}
