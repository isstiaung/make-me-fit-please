// Sends workout changes to the backend and holds what it last said about each workout. The
// rules are in outbox.ts; this is the part that needs the network, a file and a timer. The
// queue is written to the phone before anything is sent, so it survives the app being closed.
import { api, ApiError, type Day, type DayType, type LibraryExercise, type LiveWorkout, type WorkoutOp, type WorkoutReply } from "./api";
import { newId, outcome, parseSaved, refusedText, retrySeconds, withoutRefused, workoutKey, type Entry } from "./outbox";
import { deleteSaved, readSaved, writeSaved } from "./savedFile";
import { makeStore } from "./store";

type State = {
  /** Changes not yet answered, oldest first. */
  entries: Entry[];
  /** The last try did not get through, so what is waiting is only on this phone for now. */
  stuck: boolean;
  /** Changes the backend would not take. Stays until the person has seen it. */
  refused: string | null;
  /** Each workout as the backend last sent it, and when. Null once it no longer exists. */
  seen: Record<string, { workout: LiveWorkout | null; at: number }>;
};

const FILE = "workout-changes.json";

export const outbox = makeStore<State>({ entries: parseSaved(readSaved(FILE) ?? "[]"), stuck: false, refused: null, seen: {} });
const update = (change: Partial<State>) => {
  if (change.entries && change.entries !== outbox.get().entries) {
    // If the phone will not save it, it is still in memory and still sent; closing the app first would lose it.
    writeSaved(FILE, JSON.stringify(change.entries));
  }
  outbox.set({ ...outbox.get(), ...change });
};
const saw = (key: string, workout: LiveWorkout | null) => ({ ...outbox.get().seen, [key]: { workout, at: Date.now() } });

const listeners = new Set<(day: Day) => void>();
/** Told the day in every reply, wherever the person is in the app. Returns how to stop. */
export function onWorkoutDay(listener: (day: Day) => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

// One request about workouts at a time, so a load can never return a version older than a
// change that has already been answered.
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = turn.then(work);
  turn = mine.catch(() => {});
  return mine;
}

let tries = 0;
let failingSince: number | null = null;
/** Changes refused since the person last dismissed the message, so it counts all of them and not only the last. */
let refusedSoFar = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

/** Sends the oldest change. True when the queue moved on, false when it has to wait. */
async function sendNext(): Promise<boolean> {
  const entry = outbox.get().entries[0];
  if (!entry) return true;
  const rest = () => outbox.get().entries.filter((e) => e.id !== entry.id);
  try {
    const reply =
      entry.kind === "op"
        ? await api.workoutOp(entry.date, entry.wid, entry.op, entry.id)
        : await api.workoutAction(entry.date, entry.wid, entry.kind, Math.max(0, Math.round((Date.now() - entry.at) / 1000)));
    update({ entries: rest(), stuck: false, seen: saw(workoutKey(entry), reply.workout) });
    listeners.forEach((l) => l(reply.day));
  } catch (e) {
    // Dropped while it was being sent: the phone has left that server.
    if (!outbox.get().entries.some((x) => x.id === entry.id)) return true;
    const status = e instanceof ApiError ? e.status : null;
    // Only failures of the backend itself count toward giving a change up; no signal never does.
    failingSince = status != null && status >= 500 ? (failingSince ?? Date.now()) : null;
    tries++;
    const what = outcome(entry, status, tries, failingSince == null ? 0 : Date.now() - failingSince);
    if (what === "wait") {
      update({ stuck: true });
      return false;
    }
    if (what === "done") update({ entries: rest(), stuck: false, seen: saw(workoutKey(entry), null) });
    else {
      const { entries, lost } = withoutRefused(outbox.get().entries, entry);
      refusedSoFar += lost;
      update({ entries, stuck: false, refused: refusedText((e as Error).message, refusedSoFar) });
    }
  }
  tries = 0;
  failingSince = null;
  return true;
}

let flushing: Promise<boolean> | null = null;
/** Sends everything waiting, now. True once nothing is left; false if it has to wait for a connection. */
export function flush(): Promise<boolean> {
  if (flushing) return flushing;
  if (timer) clearTimeout(timer);
  timer = null;
  flushing = (async () => {
    while (outbox.get().entries.length) {
      if (!(await inTurn(sendNext))) {
        timer = setTimeout(flush, retrySeconds(tries) * 1000);
        return false;
      }
    }
    return true;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/**
 * Sends everything waiting before something that depends on it, such as changing the plan or
 * saving the workout as a routine. Throws when it cannot, so that thing is not done out of order.
 */
export async function settled(): Promise<void> {
  // A change made as the last flush was ending is picked up by going round again.
  while (outbox.get().entries.length) {
    if (!(await flush())) throw new Error("Your last workout changes are still waiting for a connection. Try again when you have signal.");
  }
}

type Change = { kind: "op"; op: WorkoutOp; picked?: LibraryExercise } | { kind: "start" | "finish" };
/** Keeps a change on the phone and sends it when its turn comes. */
export function queueChange(date: string, wid: string, change: Change) {
  update({ entries: [...outbox.get().entries, { id: newId(), date, wid, at: Date.now(), ...change }] });
  // While waiting out a failure, the timer or coming back to the app sends it; a tap also tries at once.
  flush();
}

export const clearRefused = () => {
  refusedSoFar = 0;
  update({ refused: null });
};

/** Drops everything here, for when the phone leaves its server. */
export function forgetWorkouts() {
  if (timer) clearTimeout(timer);
  timer = null;
  tries = 0;
  failingSince = null;
  refusedSoFar = 0;
  asked = null;
  outbox.set({ entries: [], stuck: false, refused: null, seen: {} });
  deleteSaved(FILE);
}

/** A reply to something that was not queued, such as starting a workout. */
export function takeReply(reply: WorkoutReply): WorkoutReply {
  if (reply.workout) update({ seen: saw(`${reply.workout.date}|${reply.workout.id}`, reply.workout) });
  return reply;
}

/** Reads a workout from the backend, after any change being sent has been answered. */
export const loadWorkout = (date: string, wid: string) =>
  inTurn(async () => update({ seen: saw(workoutKey({ date, wid }), await api.liveWorkout(date, wid)) }));

/** Deletes an extra workout, and with it any change to it still waiting. */
export const discardWorkout = (date: string, wid: string) =>
  inTurn(async () => {
    const reply = await api.discardWorkout(date, wid);
    const key = workoutKey({ date, wid });
    update({ entries: outbox.get().entries.filter((e) => workoutKey(e) !== key), seen: saw(key, null) });
    listeners.forEach((l) => l(reply.day));
  });

/** Starts today's plan, starts an extra, or changes the plan: each only after what is waiting has been sent. */
export const startPlan = async (date: string) => {
  await settled();
  return takeReply(await inTurn(() => api.workoutAction(date, "plan", "start")));
};
/** The last extra asked for and not yet answered. Asking again soon after is the same workout, not a second one. */
let asked: { date: string; key: string | null; id: string; at: number } | null = null;
const SAME_ASK_MS = 10 * 60_000;
export const startExtra = async (date: string, key: string | null) => {
  await settled();
  if (!asked || asked.date !== date || asked.key !== key || Date.now() - asked.at > SAME_ASK_MS) asked = { date, key, id: newId(), at: Date.now() };
  const { id } = asked;
  const reply = takeReply(await inTurn(() => api.startExtra(date, key, id)));
  asked = null;
  return reply;
};
export const choosePlan = async (date: string, key: string) => {
  await settled();
  return inTurn(() => api.choosePlan(date, key));
};
/** Closes or reopens a day. Sets still waiting are sent first if they can be, because the day may need them. */
export const closeDay = async (date: string, type: DayType | null) => {
  await flush();
  return api.closeDay(date, type);
};
