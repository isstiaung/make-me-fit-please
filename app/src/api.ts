import { connection, type Connection, rememberUnits, rememberZone, stillOn } from "./connection";
import type { Units } from "./units";

/** An exercise picture: 0 is the start position, 1 the end. Served as a public static file. */
export const exerciseImage = (picture: string, n: 0 | 1) => `${connection()?.url ?? ""}/exercises/${encodeURIComponent(picture)}/${n}.webp`;

export type FoodEntry = {
  id: number;
  description: string;
  quantity: string | null;
  kcal: number;
  protein_g: number;
  source: "ai_text" | "ai_photo" | "checklist" | "manual";
  checklist_key: string | null;
};

export type ChecklistItem = {
  key: string;
  label: string;
  quantity: string;
  protein_g: number;
  kcal: number;
  done: boolean;
};

/** The three ways a day is kept. */
export type KeptType = "full" | "light" | "floor";
/** "off" is a day off: travelling or away, nothing expected, neither kept nor missed. */
export type DayType = KeptType | "off";

/** `ramp` steps sets or the target up block by block; entry 0 is block 1 and the last holds after. */
export type PlannedExercise = {
  name: string;
  sets: number;
  target: string;
  note: string;
  rest_seconds?: number;
  add_kg?: number;
  ramp?: { sets?: number[]; target?: string[] };
  /** The library exercise; older plans match by name. */
  id?: string | null;
  kind?: ExerciseKind;
  types?: SetType[];
};

export type Muscle =
  | "chest" | "shoulders" | "triceps" | "biceps" | "forearms" | "lats" | "middle_back" | "traps" | "lower_back"
  | "abdominals" | "glutes" | "quadriceps" | "hamstrings" | "calves" | "adductors" | "abductors" | "neck";
export type Equipment = "dumbbell" | "barbell" | "kettlebell" | "band" | "bench" | "pullup_bar" | "machine" | "cable" | "ball" | "other";
/** weight_reps: kg and reps. reps: bodyweight. duration: a hold, timed. cardio: time and distance. */
export type ExerciseKind = "weight_reps" | "reps" | "duration" | "cardio";
export type SetType = "normal" | "warmup" | "drop" | "failure";
export type Place = "gym" | "home" | "park" | "anywhere";
export type Kit = Record<Place, Equipment[]>;
export type LibraryExercise = {
  id: string;
  name: string;
  kind: ExerciseKind;
  equipment: Equipment[];
  primary: Muscle[];
  secondary: Muscle[];
  category: string;
  level: string;
  mechanic: "compound" | "isolation" | null;
  instructions: string[];
  tip?: string;
  /** The picture's folder on the server, or null. Several exercises can share one. */
  picture: string | null;
  /** 2 when there is a start and an end picture, 1 for a hold. */
  images: number;
  /** What is different in the picture, when it is only a close match. */
  shown?: string;
  custom?: boolean;
};

export type LoggedSet = {
  exercise_idx: number;
  set_idx: number;
  exercise_name: string;
  exercise_id: string | null;
  set_type: SetType;
  reps: number | null;
  weight_kg: number | null;
  seconds: number | null;
  distance_m: number | null;
  took_seconds: number | null;
};
export type WorkoutExercise = PlannedExercise & {
  rest_seconds: number;
  id: string | null;
  kind: ExerciseKind;
  info: { id: string; primary: Muscle[]; secondary: Muscle[]; equipment: Equipment[]; picture: string | null; images: number; shown?: string } | null;
};
export type PastSet = WorkoutSet & { set_type?: SetType };
/** A workout as the workout screen shows it. Built by the backend (workoutRoutes.ts). */
export type LiveWorkout = {
  /** "plan" for the day's planned session, or an extra workout's id. */
  id: string;
  date: string;
  title: string;
  place: Place;
  is_plan: boolean;
  routine_key: string | null;
  routine_title: string | null;
  changed_from_routine: boolean;
  status: "planned" | "active" | "finished";
  locked: boolean;
  started_at: string | null;
  finished_at: string | null;
  elapsed_seconds: number;
  exercises: WorkoutExercise[];
  sets: LoggedSet[];
  /** Aligned with exercises: the last time each was done, here or in Hevy. */
  previous: ({ date: string; sets: PastSet[] } | null)[];
  aims: (Aim | null)[];
  progress: { done: number; planned: number; needed_for_full: number } | null;
};
export type NewExercise = { name: string; id?: string | null; kind?: ExerciseKind; sets?: number; target?: string; rest_seconds?: number; note?: string };
export type WorkoutOp =
  | { op: "set"; exercise: number; set: number; done: boolean; reps?: number | null; weight_kg?: number | null; seconds?: number | null; distance_m?: number | null; took_seconds?: number | null }
  | { op: "add_set"; exercise: number }
  | { op: "remove_set"; exercise: number; set: number }
  | { op: "set_type"; exercise: number; set: number; type: SetType }
  | { op: "add_exercise"; exercise: NewExercise; at?: number }
  | { op: "remove_exercise"; exercise: number }
  | { op: "replace_exercise"; exercise: number; with: NewExercise }
  | { op: "move_exercise"; exercise: number; to: number }
  | { op: "rest"; exercise: number; seconds: number }
  | { op: "note"; exercise: number; note: string };
export type WorkoutReply = { day: Day; workout: LiveWorkout | null };
export type Analytics = {
  weeks: { week_start: string; workouts: number; sets: number; volume_kg: number; minutes: number; muscles: Record<Muscle, number> }[];
  last_7_days: Record<Muscle, number>;
  last_30_days: Record<Muscle, number>;
};
export type PlannedSession = { key: string; title: string; place: Place; minutes: number; week?: string; exercises: PlannedExercise[] };

/**
 * A day's plan: the session from the training plan and the coach's note, which is empty until
 * written after the weigh-in. Plans from before the training plan have no key.
 */
export type Brief = {
  key?: string;
  opening: string;
  session: {
    title: string;
    place: "gym" | "home" | "park" | "anywhere";
    minutes: number;
    /** rest_seconds is missing on briefs written before the workout mode existed. */
    exercises: PlannedExercise[];
  };
  protein_plan: string;
  focus: string;
};

/** The training plan around a day. Worked out by the backend (plan.ts); the app never re-derives it. */
export type DayPlan = {
  /** This day's plan: a session key, "rest", or null for a plan from before the training plan. */
  key: string | null;
  is_rest: boolean;
  next: { key: string; title: string };
  done_count: number;
  /** The block: one time through the order. Ramps step up each block. */
  round: number;
  order_length: number;
  /** "Block 1, week A" when today's plan is the next session in the order; null otherwise. */
  label: string | null;
  choices: { key: string; title: string; optional: boolean }[];
  /** The days ahead, each as it will be in its block. `round` and `week` are null on a rest day. */
  ahead: { date: string; key: string; title: string; place: PlannedSession["place"]; minutes: number; round: number | null; week: string | null; exercises: PlannedExercise[] }[];
  days: number[];
};
export type Aim = { reps: number | null; weight_kg: number | null; text: string };
export type Training = { days: number[]; order: string[]; optional: string[]; sessions: PlannedSession[] };

/** Worked out by the backend; the app never re-derives them. */
export type ProgramPhase = "practice" | "active" | "maintenance";
/** Once the person is maintaining: the band their 7-day average should stay inside, and where it sits. */
export type Maintenance = { since: string; hold_kg: number; low_kg: number; high_kg: number; position: "inside" | "above" | "below" | "unknown" };
export type DayStatus = "future" | "practice" | "open" | "late" | "kept" | "off" | "miss";
export type CloseOption = { type: KeptType; allowed: boolean; blocked_by: string | null };

export type Day = {
  date: string;
  /** Calories across the week, Monday to Sunday. */
  week_budget: {
    target_kcal: number;
    eaten_before_today_kcal: number;
    carried_kcal: number;
    days_left: number;
    suggested_today_kcal: number;
  };
  /** What the Sunday routine still needs this week. */
  due: { is_sunday: boolean; measurements: boolean; benchmarks: boolean; review: boolean; days_since_benchmarks: number | null };
  phase: ProgramPhase;
  maintenance: Maintenance | null;
  status: DayStatus;
  /** True once the day can no longer be closed, changed or reopened. */
  locked: boolean;
  close_options: CloseOption[];
  /** Whether this day can be marked as a day off, and the month's allowance (not counting this day). */
  day_off: { allowed: boolean; blocked_by: string | null; used_this_month: number; max_per_month: number };
  /** Monday to Sunday of this day's week. */
  week: { date: string; day_type: DayType | null; status: DayStatus }[];
  weight_kg: number | null;
  notes: string | null;
  day_type: DayType | null;
  /** Who closed it: the person did, or it closed itself at midnight as the best its data earned. Null while open. */
  closed_by: "hand" | "auto" | null;
  /** Why a day that had been closed is open again. Null once it is closed. */
  reopened_note: string | null;
  steps: number | null;
  /** The fast running now, whichever day this is. Never part of closing the day. */
  fast: { id: number; started_at: string; goal_hours: number } | null;
  sleep_hours: number | null;
  lights_out: string | null;
  program_start: string;
  standing: {
    streak: number;
    misses_before_today: number;
    floors_this_week: number;
    started: boolean;
  };
  max_floors_per_week: number;
  floor_ticks: number;
  /** What is due on this day, moment by moment, with what has been taken. */
  supplements: {
    /** `answered`: everything in the moment is taken or skipped, so nothing is left to remind about. */
    moments: (Moment & { items: { key: string; name: string; dose: string; taken: boolean; skipped: boolean }[]; taken: boolean; answered: boolean })[];
    due: number;
    taken: number;
    skipped: number;
  };
  /** What the person chose not to do on this day: "whey", "meal", "check", "sunday" or "habit:<key>". */
  skipped: string[];
  /** What the watch recorded on this day: runs, walks, games. */
  activities: { id: string; type: string; title: string; started_at: string; minutes: number; distance_m: number | null }[];
  brief: Brief | null;
  session_sets: { exercise_idx: number; set_idx: number; reps: number | null; weight_kg: number | null }[];
  session_progress: { done: number; planned: number; needed_for_full: number };
  /** Workouts done besides the plan. They never count toward closing the day. */
  extras: { id: string; title: string; sets: number; status: "planned" | "active" | "finished"; elapsed_seconds?: number }[];
  /** elapsed_seconds is measured by the backend at the moment it answered. */
  workout: { status: "planned" | "active" | "finished"; started_at: string | null; finished_at: string | null; elapsed_seconds: number };
  plan: DayPlan;
  /** Who the app is for, and whether the server has an AI coach. Missing from a server older than this app. */
  person?: Pick<Person, "name" | "partner" | "currency" | "paid_to" | "units">;
  coach?: boolean;
  /** What the day would close itself as if left now, and why not light when only movement is missing. */
  auto_close: { type: KeptType | null; held_back: string | null };
  /**
   * Being away, whichever day this is: the days a day off can be marked or undone on, the
   * days off in those months, the days already kept, and the month's allowance.
   */
  away: { from: string; until: string; days_off: string[]; kept: string[]; max_days_off_per_month: number };
  /** What the person has to train with on this day, while that is not their usual kit; null otherwise. */
  kit_now: { has: Equipment[]; until: string | null; text: string } | null;
  /** When the person trains, if not straight after waking. */
  train_at: { hour: number; minute: number } | null;
  weight_avg_7d: number | null;
  weight_days_in_avg: number;
  targets: { kcal: number; protein_g: number; steps: number };
  totals: { kcal: number; protein_g: number };
  entries: FoodEntry[];
  checklist: ChecklistItem[];
  /** Daily habits: ticked but not part of closing the day. */
  habits: { key: string; label: string; detail: string; done: boolean; skipped: boolean }[];
};

export type LogResult = {
  added: { description: string; quantity: string; kcal: number; protein_g: number }[];
  note: string;
  day: Day;
};

/** A request that failed. `status` is null when the backend could not be reached or did not answer. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
  ) {
    super(message);
  }
}
const NO_CONNECTION = "No connection. Check your signal and try again.";
/** Workout requests give up after this, so a signal that is there but dead does not hold up the queue. */
const WORKOUT_TIMEOUT_MS = 15_000;
/** Any other request gives up after this, so no button waits for ever. */
const TIMEOUT_MS = 20_000;
/** For what is slow when all is well: the coach writing, an import, everything as one file. */
const SLOW_TIMEOUT_MS = 180_000;
const TOO_SLOW = "Your server took too long to answer. Try again.";
const WRONG_KEY = "Your server does not accept this phone's app key. Enter the new one in Settings, Server.";

// Reads under way. Asking for the same thing twice at once is one request, but never across a
// change: a read that began before a change was sent may not have that change in it.
const reading = new Map<string, Promise<unknown>>();
/** The connection those reads are for. They are never shared with another server, or another key. */
let readingFor: Connection | null = null;

async function request<T>(path: string, init?: RequestInit, timeoutMs = TIMEOUT_MS): Promise<T> {
  if (init?.method) {
    reading.clear();
    return ask<T>(path, init, timeoutMs).finally(() => reading.clear());
  }
  if (connection() !== readingFor) {
    reading.clear();
    readingFor = connection();
  }
  const same = reading.get(path) as Promise<T> | undefined;
  if (same) return same;
  const mine: Promise<T> = ask<T>(path, init, timeoutMs).finally(() => {
    if (reading.get(path) === mine) reading.delete(path);
  });
  reading.set(path, mine);
  return mine;
}

async function ask<T>(path: string, init: RequestInit | undefined, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const server = connection();
  try {
    const answer = await send<T>(path, { ...init, signal: controller.signal });
    // Another server's data must never be shown, or kept, as this one's.
    if (!stillOn(server)) throw new ApiError("This phone has left that server.", null);
    // The day, the settings and progress all say who they are about.
    rememberUnits((answer as { person?: { units?: Units } } | null)?.person?.units);
    return answer;
  } catch (e) {
    if (controller.signal.aborted) throw new ApiError(TOO_SLOW, null);
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

async function send<T>(path: string, init: RequestInit, to: Connection | null = connection()): Promise<T> {
  if (!to) throw new ApiError("This phone is not connected to a server yet.", null);
  let response: Response;
  try {
    response = await fetch(`${to.url}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${to.key}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });
  } catch {
    throw new ApiError(NO_CONNECTION, null);
  }
  const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!response.ok || !body) {
    // An answer that is not the backend's own, such as a wifi sign-in page, is no connection.
    if (!body && response.status < 500) throw new ApiError(NO_CONNECTION, null);
    if (response.status === 401) throw new ApiError(WRONG_KEY, 401);
    throw new ApiError(body?.error ?? `Request failed (${response.status})`, response.status);
  }
  return body;
}

/** Whether these connect: null when they do, otherwise a sentence saying what is wrong. */
export async function tryConnection(to: Connection): Promise<string | null> {
  try {
    const settings = await send<Partial<Settings>>("/v1/settings", { signal: AbortSignal.timeout(15_000) }, to);
    // Something else that answers in the same way would be believed, and break every screen.
    return settings.targets && settings.reminders ? null : "Something answered at that address, but it is not a Make Me Fit Please server. Check the address.";
  } catch (e) {
    const status = e instanceof ApiError ? e.status : null;
    if (status === 401) return "That server answered, but the app key is not right. Copy it again, or make a new one with npm run new-key.";
    return "Could not reach a server at that address. Check it for typos. A brand-new server can take a few minutes to answer.";
  }
}

/** Who the app is for. */
export type Person = {
  name: string;
  height_cm: number | null;
  birth_year: number | null;
  sex: "male" | "female" | null;
  time_zone: string;
  currency: string;
  /** Missing from a server older than this app: metric. */
  units?: Units;
  partner: string;
  paid_to: string;
  set_up: string | null;
};
export type Pace = "gentle" | "steady" | "fast";
export type Proposal = { targets: { kcal: number; protein_g: number; steps: number }; weekly_loss_kg: number; how: { kcal: string; protein_g: string; steps: string } };
export type StarterId = "home" | "bodyweight" | "gym" | "running" | "empty";
/** A plan to start from, as this person would get it. */
export type StarterPlan = { id: StarterId; days: number[]; order: string[]; sessions: Training["sessions"]; current: boolean };
/** What the coach is told, word for word. */
export type CoachTold = { about: string; note: string; review: string; food: string };
export type SetupAnswers = {
  person: Partial<Person>;
  weight_kg: number;
  goal_kg?: number;
  pace?: Pace;
  equipment: Equipment[];
  plan: StarterId;
  days: number[];
  foods: { label: string; quantity: string; protein_g: number; kcal: number }[];
  wake: { hour: number; minute: number };
  evening: boolean;
  targets?: Proposal["targets"];
};

export type Review = {
  week_start: string;
  verdict: "on_track" | "too_slow" | "too_fast" | "stalled" | "not_enough_data" | "holding" | "drifting_up" | "drifting_down";
  summary: string;
  evidence: string;
  targets: { kcal: number; protein_g: number; steps: number };
  change: string;
  diet_break: boolean;
  next_week_focus: string;
  message_for_partner: string;
  /** Written for them on Sunday night, because the person had not. */
  auto?: boolean;
};

export type Benchmark = {
  date: string;
  pushups: number | null;
  pullups: number | null;
  plank_sec: number | null;
  run_km: number | null;
  run_min: number | null;
};

export type Progress = {
  person?: Pick<Person, "name" | "partner" | "currency" | "paid_to" | "sex" | "units">;
  /** Whether fines are on, and what the second miss in a row costs. */
  fines?: boolean;
  second_miss?: number;
  coach?: boolean;
  today: string;
  week_start: string;
  week: { date: string; day_type: DayType | null; status: DayStatus }[];
  standing: Day["standing"];
  weights: { date: string; weight_kg: number; avg_7d: number }[];
  measurements: { date: string; waist_cm: number | null; neck_cm: number | null; hip_cm?: number | null; body_fat_pct: number | null }[];
  benchmarks: Benchmark[];
  reviews: Review[];
  goal: Goal;
  phase: ProgramPhase;
  maintenance: Maintenance | null;
  /** The 7-day average is at the goal weight, so maintenance can sensibly begin. */
  goal_reached: boolean;
  stake: {
    owed_inr: number;
    /** owed_inr is the week's total; remaining_inr is what is still unpaid. */
    weeks: { week_start: string; misses: number; owed_inr: number; paid_inr: number; remaining_inr: number; settled: boolean }[];
  };
};

export type Rules = {
  protein_share: number;
  /** Protein in grams a full or light day needs; when set it replaces the share. */
  protein_floor_g?: number | null;
  set_share: number;
  floor_ticks: number;
  max_floors_per_week: number;
  stake_second_miss_inr: number;
  stake_weekly_cap_inr: number;
  /** Steps that show the person moved, for a day that closes itself as light. */
  auto_light_steps: number;
  /** Days off the person can mark in a calendar month. 0 switches them off. */
  max_days_off_per_month: number;
};
export type ReminderId = "wake" | "session" | "whey" | "meal" | "check" | "window" | "close" | "sunday";
/** A named time of day supplements are taken at. One reminder is sent per moment. */
export type Moment = { key: string; label: string; hour: number; minute: number };
/** `days` are weekdays, 0 for Sunday; empty means every day. */
export type Supplement = { key: string; name: string; dose: string; moments: string[]; days: number[] };
export type Supplements = { moments: Moment[]; items: Supplement[] };
export type SupplementHistory = { from: string; to: string; items: { key: string; name: string; due: number; taken: number; skipped: number; days: { date: string; due: number; taken: number; skipped: number }[] }[] };
/** What is recorded for a dose: taken, deliberately skipped, or nothing yet. */
export type DoseStatus = "taken" | "skipped" | "none";
export type Reminders = Record<ReminderId, { enabled: boolean; hour: number; minute: number }>;
export type Profile = { about: string; equipment: string; diet: string; schedule: string; notes: string };
export type Goal = { weight_kg: number | null; body_fat_pct: number | null; date: string | null; weekly_loss_kg: number };
export type ChecklistDef = Omit<ChecklistItem, "done">;

export type Habit = { key: string; label: string; detail: string };

export type Settings = {
  today: string;
  habits: Habit[];
  supplements: Supplements;
  targets: { effective_from: string; kcal: number; protein_g: number; steps: number; reason: string | null };
  /** The next target change already scheduled, by hand or by the coach. */
  targets_pending: Settings["targets"] | null;
  checklist_pending: { from: string; checklist: ChecklistDef[] } | null;
  /** Tomorrow: when a target or checklist edit made now starts. */
  next_day: string;
  goal: Goal;
  profile: Profile;
  /** How the coach talks: empty for the usual voice, which is `usual`. Missing from a server older than this app. */
  voice?: { text: string; usual: string; max: number };
  checklist: ChecklistDef[];
  reminders: Reminders;
  /** Evening training: the day it was switched on, or null while the person trains in the morning. */
  evening_since: string | null;
  person: Person;
  coach: boolean;
  limits: { kcal_floor: number; protein: { low: number; high: number } };
  /** What the person has to train with right now, while that is not their usual kit; null otherwise. */
  kit_now: { has: Equipment[]; until: string | null } | null;
  /** The times switching it on sets. */
  evening_times: Record<"wake" | "session" | "after", { hour: number; minute: number }>;
  training: Training;
  kit: Kit;
  /** Exercises in each routine that need equipment its place lacks, keyed by routine. */
  kit_flags: Record<string, { index: number; name: string; missing: string[] }[]>;
  /** How many exercises in each routine are done as a stand-in while the person has other kit right now. */
  kit_swaps: Record<string, number>;
  program: { start: string; maintenance_from: string | null; maintenance_hold_kg: number | null };
  program_started: boolean;
  phase: ProgramPhase;
  maintenance: Maintenance | null;
  goal_reached: boolean;
  /** What calories would be set to if maintenance began today. Null without a weigh-in this week. */
  maintenance_kcal_estimate: number | null;
  rules: Rules;
  /** A rule change that has been saved but has not started yet. */
  rules_pending: { from: string; rules: Rules } | null;
  /** The Monday a rule change saved now would start. */
  rules_change_from: string;
};

export type ProfileData = {
  today: string;
  first_workout: string | null;
  last_workout: string | null;
  days_since_last: number | null;
  totals: { workouts: number; sets: number; volume_kg: number; longest_week_run: number; best_month: [string, number] | null };
  years: { year: string; workouts: number }[];
  months: { month: string; workouts: number }[];
  /** Workouts by weekday, Monday first. */
  weekdays: number[];
  top_exercises: { exercise: string; sessions: number; last_done: string; best: string; last: string }[];
  recent: WorkoutSummary[];
};

export type WorkoutSummary = { id: string; date: string; title: string; exercises: number; sets: number; volume_kg: number; source: "hevy" | "app" | "extra" | "watch" };
/** A set that beat the best the person had ever done for that exercise. */
export type RecordEvent = { exercise: string; date: string; workout_id: string; set: WorkoutSet; previous: WorkoutSet };
export type Recap = {
  week_start: string;
  days: { date: string; status: DayStatus }[];
  kept: number;
  missed: number;
  /** Days off: neither kept nor missed. */
  off: number;
  /** Every day so far is practice, so nothing is called kept or missed. */
  practice: boolean;
  training_days: number;
  sessions: number;
  sets: number;
  volume_kg: number;
  watch_minutes: number;
  watch_km: number;
  weight_avg_kg: number | null;
  weight_change_kg: number | null;
  records: RecordEvent[];
  streak: number;
};
export type WatchActivity = { id: string; type: string; title?: string; started_at: string; ended_at: string; distance_m: number | null; source?: string };
export type WorkoutSet = { weight_kg: number | null; reps: number | null; seconds: number | null; distance_m?: number | null };
export type Workout = Omit<WorkoutSummary, "exercises"> & { exercises: { name: string; id?: string | null; sets: PastSet[] }[]; records: RecordEvent[]; minutes?: number | null };
export type ExerciseSummary = { name: string; id: string | null; sessions: number; last_done: string };
export type ExerciseSeries = {
  name: string;
  /** What the exercise is charted by: load when it is ever loaded, otherwise reps, otherwise time. */
  measure: "weight_kg" | "reps" | "seconds";
  /** One per session, oldest first: the best set of that session. */
  points: { date: string; workout_id: string; weight_kg: number | null; reps: number | null; seconds: number | null; sets: number; volume_kg: number; e1rm_kg: number | null }[];
};

export type CalendarMonth = {
  month: string;
  workouts: number;
  kept: number;
  missed: number;
  days: {
    date: string;
    status: DayStatus;
    day_type: DayType | null;
    weight_kg: number | null;
    workout: { id: string; title: string; sets: number; exercises: number } | null;
  }[];
};

/** A fast the person timed: started and ended by hand, with its own goal. */
export type Fast = { id: number; started_at: string; ended_at: string | null; goal_hours: number; hours: number };
export type Fasting = {
  current: Fast | null;
  recent: (Fast & { reached: boolean })[];
  next_goal: number;
  week: { fasts: number; reached: number; average_hours: number | null };
  longest_hours: number | null;
};

/** Every reply with the settings in it also says where the person lives, which decides what day it is. */
const settingsFrom = async (reply: Promise<Settings>): Promise<Settings> => {
  const settings = await reply;
  rememberZone(settings.person?.time_zone);
  return settings;
};

export const api = {
  profile: () => request<ProfileData>("/v1/profile"),
  calendar: (month: string) => request<CalendarMonth>(`/v1/calendar/${month}`),
  workouts: () => request<{ total: number; workouts: WorkoutSummary[] }>("/v1/workouts"),
  workout: (id: string) => request<Workout>(`/v1/workouts/${encodeURIComponent(id)}`),
  exercises: () => request<{ exercises: ExerciseSummary[] }>("/v1/exercises"),
  records: () => request<{ total: number; records: RecordEvent[] }>("/v1/records"),
  recap: () => request<Recap>("/v1/recap"),
  syncActivities: (activities: WatchActivity[]) =>
    request<{ saved: number; added: number; ignored: number; ticked: number }>("/v1/activities", { method: "PUT", body: JSON.stringify({ activities }) }, SLOW_TIMEOUT_MS),
  exercise: (name: string, id?: string | null) =>
    request<ExerciseSeries>(`/v1/exercise?name=${encodeURIComponent(name)}${id ? `&id=${encodeURIComponent(id)}` : ""}`),
  library: () => request<{ exercises: LibraryExercise[]; kit: Kit }>("/v1/library"),
  addCustomExercise: (body: { id: string; name: string; kind: ExerciseKind; equipment: Equipment[]; primary: Muscle[]; secondary: Muscle[] }) =>
    request<{ exercise: LibraryExercise }>("/v1/library/custom", { method: "POST", body: JSON.stringify(body) }),
  analytics: (weeks = 12) => request<Analytics>(`/v1/analytics?weeks=${weeks}`),
  /** A workout on a day: "plan" for the day's plan, or an extra workout's id. */
  liveWorkout: (date: string, wid: string) => request<LiveWorkout>(`/v1/day/${date}/workouts/${wid}`, undefined, WORKOUT_TIMEOUT_MS),
  /** `id` names this change, so the backend makes it once however often it is sent. */
  workoutOp: (date: string, wid: string, op: WorkoutOp, id: string) =>
    request<WorkoutReply>(`/v1/day/${date}/workouts/${wid}/op`, { method: "POST", body: JSON.stringify({ ...op, id }) }, WORKOUT_TIMEOUT_MS),
  /** `ago_seconds` is how long ago the person pressed it, for one that could not be sent at the time. */
  workoutAction: (date: string, wid: string, action: "start" | "finish", ago_seconds = 0) =>
    request<WorkoutReply>(`/v1/day/${date}/workouts/${wid}/${action}`, { method: "POST", body: JSON.stringify({ ago_seconds }) }, WORKOUT_TIMEOUT_MS),
  discardWorkout: (date: string, wid: string) => request<WorkoutReply>(`/v1/day/${date}/workouts/${wid}`, { method: "DELETE" }, WORKOUT_TIMEOUT_MS),
  /** An extra workout, from a routine or empty (key null). It starts at once. Asked for twice with one `id`, it is still one workout. */
  startExtra: (date: string, key: string | null, id: string) =>
    request<WorkoutReply>(`/v1/day/${date}/extras`, { method: "POST", body: JSON.stringify({ key, id }) }, WORKOUT_TIMEOUT_MS),
  saveRoutine: (date: string, wid: string, body: { mode: "update" } | { mode: "new"; title: string; id: string }) =>
    request<WorkoutReply & { key: string }>(`/v1/day/${date}/workouts/${wid}/routine`, { method: "POST", body: JSON.stringify(body) }),
  /** Copies their Hevy routines into their own routines; one imported before is updated. */
  importHevyRoutines: () =>
    request<{ found: number; added: string[]; updated: string[]; skipped: string[] }>("/v1/hevy/routines/import", { method: "POST" }, SLOW_TIMEOUT_MS),
  fasting: () => request<Fasting>("/v1/fasts"),
  startFast: (goal_hours: number, started_at?: string) =>
    request<Fasting>("/v1/fasts", { method: "POST", body: JSON.stringify({ goal_hours, ...(started_at ? { started_at } : {}) }) }),
  endFast: (id: number) => request<Fasting>(`/v1/fasts/${id}/end`, { method: "POST", body: "{}" }),
  editFast: (id: number, body: { started_at?: string; ended_at?: string; goal_hours?: number }) =>
    request<Fasting>(`/v1/fasts/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteFast: (id: number) => request<Fasting>(`/v1/fasts/${id}`, { method: "DELETE" }),
  settings: () => settingsFrom(request<Settings>("/v1/settings")),
  /** `id` names this entry, so one sent again after a lost answer is saved once. */
  addFood: (date: string, body: { id: string; description: string; quantity: string | null; kcal: number; protein_g: number }) =>
    request<Day>(`/v1/day/${date}/food`, { method: "POST", body: JSON.stringify(body) }),
  propose: (body: { weight_kg: number; pace: Pace | null; person: Partial<Person> }) => request<Proposal>("/v1/setup/propose", { method: "POST", body: JSON.stringify(body) }),
  setup: (body: SetupAnswers) => settingsFrom(request<Settings>("/v1/setup", { method: "POST", body: JSON.stringify(body) })),
  starters: () => request<{ starters: StarterPlan[] }>("/v1/starters"),
  chooseStarter: (plan: StarterId) => settingsFrom(request<Settings>("/v1/settings/starter", { method: "POST", body: JSON.stringify({ plan }) })),
  coachTold: () => request<CoachTold>("/v1/coach/told"),
  setEvening: (on: boolean) => request<Settings>("/v1/settings/evening", { method: "POST", body: JSON.stringify({ on }) }),
  /** Says what the person has to train with right now (`until` null runs until switched off), or goes back to the usual kit. */
  setKitNow: (body: { on: true; has: Equipment[]; until: string | null } | { on: false }) =>
    request<Settings>("/v1/settings/kit-now", { method: "POST", body: JSON.stringify(body) }),
  /** The weekly copies kept in the cloud: whether they are on, how many, and the newest. */
  backups: () => request<{ on: boolean; count: number; last: { saved_at: string; size: number } | null }>("/v1/backups"),
  setMaintenance: (on: boolean) => request<Settings>("/v1/settings/maintenance", { method: "POST", body: JSON.stringify({ on }) }),
  editEntry: (id: number, body: { description?: string; quantity?: string | null; kcal?: number; protein_g?: number }) =>
    request<Day>(`/v1/food/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
  exportAll: () => request<Record<string, unknown>>("/v1/export", undefined, SLOW_TIMEOUT_MS),
  saveSetting: (key: "targets" | "goal" | "profile" | "checklist" | "habits" | "supplements" | "reminders" | "rules" | "program" | "training" | "kit" | "person" | "voice", body: unknown) =>
    settingsFrom(request<Settings>(`/v1/settings/${key}`, { method: "PUT", body: JSON.stringify(body) })),
  cancelRuleChange: () => request<Settings>("/v1/settings/rules/pending", { method: "DELETE" }),
  progress: () => request<Progress>("/v1/progress"),
  setMeasurement: (date: string, body: { waist_cm: number | null; neck_cm: number | null; hip_cm?: number | null }) =>
    request<Progress>(`/v1/measurement/${date}`, { method: "PUT", body: JSON.stringify(body) }),
  setBenchmark: (date: string, body: Omit<Benchmark, "date">) =>
    request<Progress>(`/v1/benchmark/${date}`, { method: "PUT", body: JSON.stringify(body) }),
  settleWeek: (week: string, paid: boolean) =>
    request<Progress>(`/v1/stake/${week}/settle`, { method: "POST", body: JSON.stringify({ paid }) }),
  writeReview: () => request<Progress>("/v1/review", { method: "POST", body: "{}" }, SLOW_TIMEOUT_MS),
  day: (date: string) => request<Day>(`/v1/day/${date}`),
  setWeight: (date: string, weight_kg: number) =>
    request<Day>(`/v1/day/${date}`, { method: "PUT", body: JSON.stringify({ weight_kg }) }),
  setHealth: (date: string, body: { steps?: number; sleep_hours?: number; lights_out?: string }) =>
    request<Day>(`/v1/day/${date}`, { method: "PUT", body: JSON.stringify(body) }),
  closeDay: (date: string, day_type: DayType | null) =>
    request<Day>(`/v1/day/${date}`, { method: "PUT", body: JSON.stringify({ day_type }) }),
  /** Asks the coach for the day's note. The session is the plan's and does not change. */
  brief: (date: string) => request<Day>(`/v1/day/${date}/brief`, { method: "POST", body: "{}" }, SLOW_TIMEOUT_MS),
  /** Changes the day's plan to one of `day.plan.choices`. */
  choosePlan: (date: string, key: string) => request<Day>(`/v1/day/${date}/plan`, { method: "POST", body: JSON.stringify({ key }) }),
  /** Starts counting again from `start`; the days before it become practice. */
  restart: (start: string) => request<Settings>("/v1/settings/restart", { method: "POST", body: JSON.stringify({ start }) }),
  startWorkout: (date: string) => request<Day>(`/v1/day/${date}/session/start`, { method: "POST" }),
  finishWorkout: (date: string) => request<Day>(`/v1/day/${date}/session/finish`, { method: "POST" }),
  setDone: (
    date: string,
    input: { exercise: number; set: number; done: boolean; reps?: number | null; weight_kg?: number | null },
  ) => request<Day>(`/v1/day/${date}/session/set`, { method: "POST", body: JSON.stringify(input) }),
  /** Marks one supplement, or with none named everything due at that moment, as taken or not. */
  setSupplement: (date: string, body: { moment: string; supplement?: string; status: DoseStatus }) =>
    request<Day>(`/v1/day/${date}/supplement`, { method: "POST", body: JSON.stringify(body) }),
  /** Records that something is not being done today, or takes that back. */
  setSkip: (date: string, thing: string, skipped: boolean) =>
    request<Day>(`/v1/day/${date}/skip`, { method: "POST", body: JSON.stringify({ thing, skipped }) }),
  supplementHistory: () => request<SupplementHistory>("/v1/supplements/history"),
  /** Both say what it should be, not "the other way", so one sent again after a lost answer does not undo itself. */
  tickHabit: (date: string, key: string, done: boolean) => request<Day>(`/v1/day/${date}/habit/${key}`, { method: "POST", body: JSON.stringify({ done }) }),
  tickChecklist: (date: string, key: string, done: boolean) =>
    request<Day>(`/v1/day/${date}/checklist/${key}`, { method: "POST", body: JSON.stringify({ done }) }),
  log: (date: string, input: { text?: string; image?: { media_type: "image/jpeg"; data: string } }) =>
    request<LogResult>(`/v1/day/${date}/log`, { method: "POST", body: JSON.stringify(input) }, SLOW_TIMEOUT_MS),
  deleteEntry: (id: number) => request<Day>(`/v1/food/${id}`, { method: "DELETE" }),
};
