// What an exercise becomes when the person does not have what it needs: away from home
// with no weights, say. Each entry lists stand-ins in order of preference; the first one their
// kit covers is used. Every list ends with something that needs no equipment at all, so a
// session from the plan can always be done. An exercise with no entry here is left as it is,
// and the app flags it as needing something the person does not have.
import { exerciseById, missingKit, resolveId, type Customs, type Equipment } from "./library";

export type Swap = {
  /** The library exercise done instead. */
  id: string;
  name: string;
  /** Reps or time, when the stand-in is done for more or less than the exercise it replaces. */
  target?: string;
  note: string;
};

const squat = (note: string): Swap => ({ id: "Bodyweight_Squat", name: "Bodyweight squat", target: "15-25 reps", note });
const backpackRow = (target: string, note: string): Swap => ({ id: "x_backpack_row", name: "Backpack row", target, note });
const proneY: Swap = { id: "x_prone_y_raise", name: "Prone Y raise", target: "12-15 reps", note: "Face down, thumbs up, hold a second at the top" };
const pike: Swap = { id: "x_pike_push_up", name: "Pike push-ups", target: "6-10 reps", note: "Hips high, head towards the floor between your hands" };
const bandPress: Swap = { id: "Shoulder_Press_-_With_Bands", name: "Band shoulder press", note: "Stand on the band, press overhead" };
const singleLegRdl: Swap = { id: "x_bodyweight_single_leg_rdl", name: "Single-leg Romanian deadlift", target: "8-12 reps each leg", note: "No weight. Three seconds down, hips square" };

/** Keyed by the library id of the exercise in the plan. */
export const SWAPS: Record<string, Swap[]> = {
  // Push and legs
  Goblet_Squat: [{ id: "Squats_-_With_Bands", name: "Band squat", note: "Stand on the band, handles at your shoulders" }, squat("Three seconds down, pause at the bottom")],
  Dumbbell_Floor_Press: [{ id: "Push-Ups_With_Feet_Elevated", name: "Feet-elevated push-ups", target: "6-12 reps", note: "Feet on a chair or the bed. On the floor if these are too hard" }],
  x_dumbbell_split_squat: [{ id: "x_split_squat", name: "Split squat", target: "10-15 reps each leg", note: "Three seconds down. Back foot on a chair once 15 is easy" }],
  Standing_Dumbbell_Press: [bandPress, pike],
  Arnold_Dumbbell_Press: [bandPress, { id: "Decline_Push-Up", name: "Decline push-ups", target: "6-12 reps", note: "Feet up on a chair, hands under your shoulders" }],
  Dumbbell_Lunges: [{ id: "Bodyweight_Walking_Lunge", name: "Walking lunge", target: "10-15 reps each leg", note: "Long steps, back knee just above the floor" }],
  Plie_Dumbbell_Squat: [squat("Wide stance, toes turned out. Three seconds down")],
  // Pull and hinge
  "Bent_Over_Two-Dumbbell_Row": [backpackRow("10-15 reps", "Load a backpack with books or water bottles. Back flat, pull to your lower ribs")],
  "One-Arm_Dumbbell_Row": [backpackRow("10-15 reps each arm", "A loaded backpack in one hand, the other hand on a chair")],
  "Stiff-Legged_Dumbbell_Deadlift": [singleLegRdl],
  x_single_leg_romanian_deadlift: [singleLegRdl],
  Dumbbell_Rear_Lunge: [{ id: "x_reverse_lunge", name: "Reverse lunge", note: "No weight. Step straight back, front heel down" }],
  x_dumbbell_floor_pullover: [{ id: "x_reverse_snow_angel", name: "Reverse snow angel", target: "10-15 reps", note: "Face down, arms off the floor the whole way round" }],
  Band_Pull_Apart: [proneY],
  x_dumbbell_reverse_fly: [{ id: "Back_Flyes_-_With_Bands", name: "Band reverse fly", note: "Arms nearly straight, squeeze the shoulder blades" }, proneY],
  x_dumbbell_glute_bridge: [{ id: "Single_Leg_Glute_Bridge", name: "Single-leg glute bridge", target: "10-15 reps each leg", note: "One foot down, hold a second at the top" }],
  Hammer_Curls: [{ id: "x_backpack_curl", name: "Backpack curl", target: "10-15 reps", note: "A loaded backpack by its handle. Three seconds down" }],
};

type Fits = { name: string; id?: string | null; target: string; note: string; kind?: unknown; add_kg?: number };

/**
 * An exercise as the person can do it with `has`: itself when the person has what it needs, else its first
 * stand-in that the person does. The sets and the rest stay; the note says what it replaces. `has`
 * null means the usual kit, and nothing changes. `forGood` leaves out what it replaces, for a plan built around the kit from the start.
 */
export function fitExercise<E extends Fits>(e: E, has: Equipment[] | null, customs?: Customs, forGood = false): E {
  if (!has) return e;
  const id = resolveId(e.name, e.id, customs);
  if (!id || !missingKit(exerciseById(id, customs), has).length) return e;
  const swap = SWAPS[id]?.find((s) => !missingKit(exerciseById(s.id), has).length);
  if (!swap) return e;
  // How it is logged and how its load steps up belong to the exercise it replaces.
  const { kind: _kind, add_kg: _add, ...rest } = e;
  return { ...rest, name: swap.name, id: swap.id, target: swap.target ?? e.target, note: forGood ? swap.note : `${swap.note}. In place of ${e.name.toLowerCase()}, for what you have right now` } as E;
}

export const fitExercises = <E extends Fits>(list: E[], has: Equipment[] | null, customs?: Customs): E[] => (has ? list.map((e) => fitExercise(e, has, customs)) : list);
