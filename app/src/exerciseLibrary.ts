// The exercise library, loaded once and shared by every screen that picks or shows an exercise.
// The backend owns it (worker/src/library.ts); this only keeps a copy and searches it.
import { useEffect, useSyncExternalStore } from "react";
import { api, type Equipment, type ExerciseKind, type Kit, type LibraryExercise, type Muscle, type Place } from "./api";
import { say } from "./text";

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
  chest: say.exerciseLibrary.chest,
  shoulders: say.exerciseLibrary.shoulders,
  triceps: say.exerciseLibrary.triceps,
  biceps: say.exerciseLibrary.biceps,
  forearms: say.exerciseLibrary.forearms,
  lats: say.exerciseLibrary.lats,
  middle_back: say.exerciseLibrary.upperBack,
  traps: say.exerciseLibrary.traps,
  lower_back: say.exerciseLibrary.lowerBack,
  abdominals: say.exerciseLibrary.abs,
  glutes: say.exerciseLibrary.glutes,
  quadriceps: say.exerciseLibrary.quads,
  hamstrings: say.exerciseLibrary.hamstrings,
  calves: say.exerciseLibrary.calves,
  adductors: say.exerciseLibrary.innerThighs,
  abductors: say.exerciseLibrary.outerHips,
  neck: say.exerciseLibrary.neck,
};
export const MUSCLES = Object.keys(MUSCLE_NAME) as Muscle[];

export const EQUIPMENT_NAME: Record<Equipment, string> = {
  dumbbell: say.exerciseLibrary.dumbbells,
  barbell: say.exerciseLibrary.barbell,
  kettlebell: say.exerciseLibrary.kettlebell,
  band: say.exerciseLibrary.band,
  bench: say.exerciseLibrary.bench,
  pullup_bar: say.exerciseLibrary.pullUpBar,
  machine: say.exerciseLibrary.machine,
  cable: say.exerciseLibrary.cable,
  ball: say.exerciseLibrary.ball,
  other: say.exerciseLibrary.other,
};
export const EQUIPMENT_LIST = Object.keys(EQUIPMENT_NAME) as Equipment[];

export const KIND_NAME: Record<ExerciseKind, string> = {
  weight_reps: say.exerciseLibrary.weightAndReps,
  reps: say.exerciseLibrary.bodyweightReps,
  duration: say.exerciseLibrary.timedHold,
  cardio: say.exerciseLibrary.timeAndDistance,
};

export const PLACE_NAME: Record<Place, string> = { home: say.common.home, gym: say.common.gym, park: say.exerciseLibrary.park, anywhere: say.exerciseLibrary.anywhere };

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
