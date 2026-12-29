// Workouts as they are done: the day's planned session and any extra workouts, each a list of
// exercises that can be changed while it runs (add, swap, remove, reorder, sets, set types, rest)
// and the sets logged against them. Every change goes through `applyOp`, which is pure and
// tested; the routes below load a workout, apply one change and store it.
import type { ExerciseKind, LibraryExercise } from "./library";
import { KINDS } from "./library";

export type SetType = "normal" | "warmup" | "drop" | "failure";
export const SET_TYPES: SetType[] = ["normal", "warmup", "drop", "failure"];

/** One exercise in a workout: the planned fields, plus its library id, how it is logged and each set's type. */
export type SessionExercise = {
  name: string;
  sets: number;
  target: string;
  rest_seconds: number;
  note: string;
  add_kg?: number;
  id?: string | null;
  kind?: ExerciseKind;
  /** A type per set, by position; missing entries are normal sets. */
  types?: SetType[];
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
  /** How long the set itself took, when it was timed. */
  took_seconds: number | null;
};

export type WorkoutState = { exercises: SessionExercise[]; sets: LoggedSet[] };

export type NewExercise = { name: string; id?: string | null; kind?: ExerciseKind; sets?: number; target?: string; rest_seconds?: number; note?: string };

export type Op =
  | {
      op: "set";
      exercise: number;
      set: number;
      done: boolean;
      reps?: number | null;
      weight_kg?: number | null;
      seconds?: number | null;
      distance_m?: number | null;
      took_seconds?: number | null;
    }
  | { op: "add_set"; exercise: number }
  | { op: "remove_set"; exercise: number; set: number }
  | { op: "set_type"; exercise: number; set: number; type: SetType }
  | { op: "add_exercise"; exercise: NewExercise; at?: number }
  | { op: "remove_exercise"; exercise: number }
  | { op: "replace_exercise"; exercise: number; with: NewExercise }
  | { op: "move_exercise"; exercise: number; to: number }
  | { op: "rest"; exercise: number; seconds: number }
  | { op: "note"; exercise: number; note: string };

export const MAX_EXERCISES = 20;
export const MAX_SETS = 15;

/** Sensible starting sets, target and rest for an exercise added without them. */
export function defaultsFor(kind: ExerciseKind): { sets: number; target: string; rest_seconds: number } {
  if (kind === "cardio") return { sets: 1, target: "20 min", rest_seconds: 0 };
  if (kind === "duration") return { sets: 3, target: "30 sec", rest_seconds: 45 };
  return { sets: 3, target: "8-12 reps", rest_seconds: 90 };
}

const isIndex = (n: unknown, length: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < length;
const okNumber = (v: unknown, max: number) => v == null || (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= max);
const repsTarget = (target: string) => /rep/i.test(target);

function cleanNew(e: NewExercise, kindOf: (e: NewExercise) => ExerciseKind): SessionExercise | string {
  if (typeof e?.name !== "string" || !e.name.trim() || e.name.length > 60) return "An exercise needs a name of up to 60 characters.";
  if (e.kind != null && !KINDS.includes(e.kind)) return "Unknown kind of exercise.";
  const kind = kindOf(e);
  const base = defaultsFor(kind);
  const sets = e.sets ?? base.sets;
  if (!Number.isInteger(sets) || sets < 1 || sets > MAX_SETS) return `Sets must be 1 to ${MAX_SETS}.`;
  const rest = e.rest_seconds ?? base.rest_seconds;
  if (!Number.isInteger(rest) || rest < 0 || rest > 600) return "Rest must be up to 10 minutes.";
  if (e.target != null && (typeof e.target !== "string" || e.target.length > 60)) return "The target must be up to 60 characters.";
  if (e.note != null && (typeof e.note !== "string" || e.note.length > 200)) return "The note must be up to 200 characters.";
  return { name: e.name.trim(), id: e.id ?? null, kind, sets, target: e.target?.trim() || base.target, rest_seconds: rest, note: e.note?.trim() ?? "" };
}

/** Moves every set of exercise `from` to position `to`, through a map of old position to new (null drops it). */
const remap = (sets: LoggedSet[], to: (idx: number) => number | null) =>
  sets.flatMap((s) => {
    const idx = to(s.exercise_idx);
    return idx == null ? [] : [{ ...s, exercise_idx: idx }];
  });

/**
 * One change to a workout. Returns the workout after it, or a sentence saying why it cannot be
 * made. `kindOf` says how a new exercise is logged (from the library). Logged sets always keep
 * pointing at the exercise they were done for, whatever moves around them.
 */
export function applyOp(state: WorkoutState, op: Op, kindOf: (e: NewExercise) => ExerciseKind): WorkoutState | string {
  const { exercises, sets } = state;
  const at = (i: unknown) => isIndex(i, exercises.length);
  switch (op?.op) {
    case "set": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      const e = exercises[op.exercise];
      if (!isIndex(op.set, e.sets)) return "No such set in this workout.";
      if (!okNumber(op.reps, 1000) || !okNumber(op.weight_kg, 1000) || !okNumber(op.seconds, 86_400) || !okNumber(op.distance_m, 300_000) || !okNumber(op.took_seconds, 86_400)) {
        return "A number is out of range.";
      }
      const others = sets.filter((s) => !(s.exercise_idx === op.exercise && s.set_idx === op.set));
      if (!op.done) return { exercises, sets: others };
      const row: LoggedSet = {
        exercise_idx: op.exercise,
        set_idx: op.set,
        exercise_name: e.name,
        exercise_id: e.id ?? null,
        set_type: e.types?.[op.set] ?? "normal",
        reps: op.reps ?? null,
        weight_kg: op.weight_kg ?? null,
        seconds: op.seconds ?? null,
        distance_m: op.distance_m ?? null,
        took_seconds: op.took_seconds ?? null,
      };
      return { exercises, sets: [...others, row] };
    }
    case "add_set": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      const e = exercises[op.exercise];
      if (e.sets >= MAX_SETS) return `An exercise can have up to ${MAX_SETS} sets.`;
      return { exercises: exercises.map((x, i) => (i === op.exercise ? { ...x, sets: x.sets + 1, ...(x.types ? { types: [...x.types, "normal" as SetType] } : {}) } : x)), sets };
    }
    case "remove_set": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      const e = exercises[op.exercise];
      if (!isIndex(op.set, e.sets)) return "No such set in this workout.";
      if (e.sets === 1) return "An exercise needs at least one set. Remove the exercise instead.";
      const types = e.types ? e.types.filter((_, i) => i !== op.set) : undefined;
      return {
        exercises: exercises.map((x, i) => (i === op.exercise ? { ...x, sets: x.sets - 1, ...(types ? { types } : {}) } : x)),
        sets: sets
          .filter((s) => !(s.exercise_idx === op.exercise && s.set_idx === op.set))
          .map((s) => (s.exercise_idx === op.exercise && s.set_idx > op.set ? { ...s, set_idx: s.set_idx - 1 } : s)),
      };
    }
    case "set_type": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      const e = exercises[op.exercise];
      if (!isIndex(op.set, e.sets)) return "No such set in this workout.";
      if (!SET_TYPES.includes(op.type)) return "Unknown set type.";
      const types = Array.from({ length: e.sets }, (_, i) => (i === op.set ? op.type : (e.types?.[i] ?? "normal")));
      return {
        exercises: exercises.map((x, i) => (i === op.exercise ? { ...x, types } : x)),
        sets: sets.map((s) => (s.exercise_idx === op.exercise && s.set_idx === op.set ? { ...s, set_type: op.type } : s)),
      };
    }
    case "add_exercise": {
      if (exercises.length >= MAX_EXERCISES) return `A workout can have up to ${MAX_EXERCISES} exercises.`;
      const e = cleanNew(op.exercise, kindOf);
      if (typeof e === "string") return e;
      const where = op.at == null ? exercises.length : op.at;
      if (!Number.isInteger(where) || where < 0 || where > exercises.length) return "No such place in this workout.";
      return {
        exercises: [...exercises.slice(0, where), e, ...exercises.slice(where)],
        sets: remap(sets, (i) => (i >= where ? i + 1 : i)),
      };
    }
    case "remove_exercise": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      if (exercises.length === 1) return "A workout needs at least one exercise.";
      return {
        exercises: exercises.filter((_, i) => i !== op.exercise),
        sets: remap(sets, (i) => (i === op.exercise ? null : i > op.exercise ? i - 1 : i)),
      };
    }
    case "replace_exercise": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      const old = exercises[op.exercise];
      const fresh = cleanNew({ ...op.with, sets: undefined, target: undefined, rest_seconds: undefined, note: undefined }, kindOf);
      if (typeof fresh === "string") return fresh;
      // The sets, rest and target carry over when the new exercise is logged the same way.
      const sameWay = repsTarget(old.target) === (fresh.kind === "weight_reps" || fresh.kind === "reps");
      const swapped: SessionExercise = {
        ...fresh,
        sets: old.sets,
        target: sameWay ? old.target : fresh.target,
        rest_seconds: sameWay ? old.rest_seconds : fresh.rest_seconds,
        ...(old.types ? { types: old.types } : {}),
      };
      return {
        exercises: exercises.map((x, i) => (i === op.exercise ? swapped : x)),
        // Sets logged for the old exercise were not done on the new one.
        sets: sets.filter((s) => s.exercise_idx !== op.exercise),
      };
    }
    case "move_exercise": {
      if (!at(op.exercise) || !at(op.to)) return "No such place in this workout.";
      const order = exercises.map((_, i) => i);
      order.splice(op.exercise, 1);
      order.splice(op.to, 0, op.exercise);
      const newIndex = new Map(order.map((old, i) => [old, i]));
      return { exercises: order.map((i) => exercises[i]), sets: remap(sets, (i) => newIndex.get(i)!) };
    }
    case "rest": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      if (!Number.isInteger(op.seconds) || op.seconds < 0 || op.seconds > 600) return "Rest must be up to 10 minutes.";
      return { exercises: exercises.map((x, i) => (i === op.exercise ? { ...x, rest_seconds: op.seconds } : x)), sets };
    }
    case "note": {
      if (!at(op.exercise)) return "No such exercise in this workout.";
      if (typeof op.note !== "string" || op.note.length > 200) return "The note must be up to 200 characters.";
      return { exercises: exercises.map((x, i) => (i === op.exercise ? { ...x, note: op.note.trim() } : x)), sets };
    }
    default:
      return "Unknown change.";
  }
}

/** Sets that count toward a full day: everything ticked except warm-up sets. */
export const workingSets = (sets: Pick<LoggedSet, "set_type">[]) => sets.filter((s) => s.set_type !== "warmup").length;

/** Whether a workout has drifted from the routine it came from, so finishing can offer to update the routine. */
export function differsFromRoutine(exercises: SessionExercise[], routine: { name: string; sets: number; rest_seconds: number; types?: SetType[] }[]): boolean {
  if (exercises.length !== routine.length) return true;
  return exercises.some((e, i) => {
    const r = routine[i];
    const types = (t?: SetType[]) => (t ?? []).filter((x) => x !== "normal").join();
    return e.name !== r.name || e.sets !== r.sets || e.rest_seconds !== r.rest_seconds || types(e.types) !== types(r.types);
  });
}

/** The library facts about an exercise that the workout screen shows beside it. */
export const infoOf = (entry: LibraryExercise | null) =>
  entry ? { id: entry.id, primary: entry.primary, secondary: entry.secondary, equipment: entry.equipment, picture: entry.picture, images: entry.images, ...(entry.shown ? { shown: entry.shown } : {}) } : null;
