// The exercise library: every exercise with what it needs, the muscles it works, how to do it
// and its picture. The instructions in library.json were written for this app. The pictures are
// served as static files at /exercises/<picture>/<n>.webp; several exercises can share one. Names
// logged elsewhere (the Hevy import, older sessions here) are matched to library entries through
// exercise-names.json. THIRD-PARTY.md says where the names and the pictures come from.
//
import LIBRARY from "./library.json";
import NAMES from "./exercise-names.json";
import { keyOf } from "./names";
import { say } from "./text";

export const MUSCLES = [
  "chest",
  "shoulders",
  "triceps",
  "biceps",
  "forearms",
  "lats",
  "middle_back",
  "traps",
  "lower_back",
  "abdominals",
  "glutes",
  "quadriceps",
  "hamstrings",
  "calves",
  "adductors",
  "abductors",
  "neck",
] as const;
export type Muscle = (typeof MUSCLES)[number];

export const EQUIPMENT = ["dumbbell", "barbell", "kettlebell", "band", "bench", "pullup_bar", "machine", "cable", "ball", "other"] as const;
export type Equipment = (typeof EQUIPMENT)[number];

/**
 * How an exercise is logged. weight_reps: kilograms and reps. reps: bodyweight, reps only.
 * duration: a hold or anything timed. cardio: time and, if the person likes, distance.
 */
export type ExerciseKind = "weight_reps" | "reps" | "duration" | "cardio";
export const KINDS: ExerciseKind[] = ["weight_reps", "reps", "duration", "cardio"];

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
  /** The mistake people make most, and what to do instead. */
  tip?: string;
  /** The picture's folder, or null when there is none that shows this movement. */
  picture: string | null;
  /** How many pictures are served for it: 0, 1 (a hold) or 2 (start and end position). */
  images: number;
  /** What is different in the picture, when it shows a close match: "Shown with a barbell." */
  shown?: string;
  /** True for one the person added themselves. */
  custom?: boolean;
};

export const LIBRARY_EXERCISES = LIBRARY as LibraryExercise[];
const BY_ID = new Map(LIBRARY_EXERCISES.map((e) => [e.id, e]));
const BY_NAME = new Map(LIBRARY_EXERCISES.map((e) => [keyOf(e.name), e.id]));
const NAMED = new Map(Object.entries(NAMES as Record<string, string | null>).map(([name, id]) => [keyOf(name), id]));

/** Custom exercises live in the database; they are passed in where they matter. */
export type Customs = Map<string, LibraryExercise>;

export const exerciseById = (id: string | null | undefined, customs?: Customs): LibraryExercise | null =>
  id ? (BY_ID.get(id) ?? customs?.get(id) ?? null) : null;

/**
 * The library entry an exercise stands for: its own id when it has one, else the name matched
 * through the name list, else a library entry of exactly that name. Null when none fits.
 */
export function resolveId(name: string, id?: string | null, customs?: Customs): string | null {
  if (id && exerciseById(id, customs)) return id;
  const key = keyOf(name);
  const named = NAMED.get(key);
  if (named !== undefined) return named;
  return BY_NAME.get(key) ?? [...(customs?.values() ?? [])].find((c) => keyOf(c.name) === key)?.id ?? null;
}

/**
 * How an exercise is logged when the plan does not say: from the library entry, else guessed
 * from the target ("8-12 reps" is loaded, "30 sec" a hold, a run or walk is cardio).
 */
export function kindFor(e: { name: string; target?: string; id?: string | null; kind?: ExerciseKind }, customs?: Customs): ExerciseKind {
  if (e.kind && KINDS.includes(e.kind)) return e.kind;
  const entry = exerciseById(resolveId(e.name, e.id, customs), customs);
  if (entry) return entry.kind;
  if (/\b(run|jog|walk|ride|cycle|row(ing)? machine)\b/i.test(e.name)) return "cardio";
  return /rep/i.test(e.target ?? "") ? "weight_reps" : "duration";
}

/** Which of an exercise's needs are missing from a place's kit. */
export const missingKit = (entry: LibraryExercise | null, kit: Equipment[]): Equipment[] =>
  entry ? entry.equipment.filter((need) => !kit.includes(need)) : [];

export const EQUIPMENT_NAME: Record<Equipment, string> = {
  dumbbell: "dumbbells",
  barbell: say.library.aBarbell,
  kettlebell: say.library.aKettlebell,
  band: say.library.aBand,
  bench: say.library.aBench,
  pullup_bar: say.library.aPullUpBar,
  machine: say.library.aMachine,
  cable: say.library.aCableStack,
  ball: say.library.aBall,
  other: say.library.otherEquipment,
};

/** The exercises the person added themselves, keyed by id. */
export async function loadCustoms(db: D1Database): Promise<Customs> {
  const rows = await db
    .prepare("SELECT id, name, kind, equipment, primary_muscles, secondary_muscles FROM custom_exercise ORDER BY name")
    .all<{ id: string; name: string; kind: ExerciseKind; equipment: string; primary_muscles: string; secondary_muscles: string }>();
  return new Map(
    rows.results.map((r) => [
      r.id,
      {
        id: r.id,
        name: r.name,
        kind: r.kind,
        equipment: JSON.parse(r.equipment),
        primary: JSON.parse(r.primary_muscles),
        secondary: JSON.parse(r.secondary_muscles),
        category: "strength",
        level: "beginner",
        mechanic: null,
        instructions: [],
        picture: null,
        images: 0,
        custom: true,
      },
    ]),
  );
}
