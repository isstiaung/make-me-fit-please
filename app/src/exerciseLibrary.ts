// The exercise library, loaded once and shared by every screen that picks or shows an exercise.
// The backend owns it (worker/src/library.ts); this only keeps a copy and searches it.
import { useEffect, useSyncExternalStore } from "react";
import { api, type Equipment, type ExerciseKind, type Kit, type LibraryExercise, type Muscle, type Place } from "./api";

type Store = { status: "idle" | "loading" | "ready" | "error"; error: string | null; exercises: LibraryExercise[]; byId: Map<string, LibraryExercise>; kit: Kit | null };
let store: Store = { status: "idle", error: null, exercises: [], byId: new Map(), kit: null };
const listeners = new Set<() => void>();
const set = (next: Partial<Store>) => {
  store = { ...store, ...next };
  listeners.forEach((l) => l());
};

/** Empties it, for when the phone leaves its server: the next one has its own. */
export const forgetLibrary = () => set({ status: "idle", error: null, exercises: [], byId: new Map(), kit: null });

export async function loadLibrary(force = false) {
  if (!force && (store.status === "loading" || store.status === "ready")) return;
  set({ status: "loading", error: null });
  try {
    const { exercises, kit } = await api.library();
    set({ status: "ready", exercises, byId: new Map(exercises.map((e) => [e.id, e])), kit });
  } catch (e) {
    set({ status: "error", error: (e as Error).message });
  }
}

/** Adds an exercise the person made themselves, so it can be picked straight away. */
export function addToLibrary(e: LibraryExercise) {
  const exercises = [...store.exercises, e].sort((a, b) => a.name.localeCompare(b.name));
  set({ exercises, byId: new Map(exercises.map((x) => [x.id, x])) });
}

export function useLibrary() {
  const snapshot = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => store,
  );
  useEffect(() => {
    loadLibrary();
  }, []);
  return { ...snapshot, reload: () => loadLibrary(true) };
}

export const MUSCLE_NAME: Record<Muscle, string> = {
  chest: "Chest",
  shoulders: "Shoulders",
  triceps: "Triceps",
  biceps: "Biceps",
  forearms: "Forearms",
  lats: "Lats",
  middle_back: "Upper back",
  traps: "Traps",
  lower_back: "Lower back",
  abdominals: "Abs",
  glutes: "Glutes",
  quadriceps: "Quads",
  hamstrings: "Hamstrings",
  calves: "Calves",
  adductors: "Inner thighs",
  abductors: "Outer hips",
  neck: "Neck",
};
export const MUSCLES = Object.keys(MUSCLE_NAME) as Muscle[];

export const EQUIPMENT_NAME: Record<Equipment, string> = {
  dumbbell: "Dumbbells",
  barbell: "Barbell",
  kettlebell: "Kettlebell",
  band: "Band",
  bench: "Bench",
  pullup_bar: "Pull-up bar",
  machine: "Machine",
  cable: "Cable",
  ball: "Ball",
  other: "Other",
};
export const EQUIPMENT_LIST = Object.keys(EQUIPMENT_NAME) as Equipment[];

export const KIND_NAME: Record<ExerciseKind, string> = {
  weight_reps: "Weight and reps",
  reps: "Bodyweight reps",
  duration: "Timed hold",
  cardio: "Time and distance",
};

export const PLACE_NAME: Record<Place, string> = { home: "Home", gym: "Gym", park: "Park", anywhere: "Anywhere" };

/** What an exercise needs that a place's kit lacks. */
export const missingAt = (e: LibraryExercise, kit: Kit | null, place: Place): Equipment[] => (kit ? e.equipment.filter((need) => !kit[place].includes(need)) : []);

/** "Chest, triceps" for a list row. */
export const musclesLine = (e: { primary: Muscle[] }) => e.primary.map((m) => MUSCLE_NAME[m]).join(", ");

/**
 * Exercises matching a search: every word must appear in the name or a muscle. Names that start
 * with the search come first, then the rest alphabetically.
 */
export function searchLibrary(all: LibraryExercise[], query: string, filter: { muscle?: Muscle | null; fits?: { kit: Kit; place: Place } | null }) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const q = words.join(" ");
  return all
    .filter((e) => {
      if (filter.muscle && !e.primary.includes(filter.muscle)) return false;
      if (filter.fits && missingAt(e, filter.fits.kit, filter.fits.place).length) return false;
      const hay = `${e.name} ${e.primary.map((m) => MUSCLE_NAME[m]).join(" ")}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    })
    // Stretches go last: they are rarely what is being looked for in a workout.
    .sort(
      (a, b) =>
        Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)) ||
        Number(a.category === "stretching") - Number(b.category === "stretching") ||
        a.name.localeCompare(b.name),
    );
}
