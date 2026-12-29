// Changes to a workout that are on their way to the backend. Each is kept on the phone until
// the backend has answered it, and they are sent one at a time in the order they were made, so
// a set ticked without signal is never lost. Pure, so it is tested without a phone; the sending
// is in workoutSync.ts.
import type { LibraryExercise, LiveWorkout, WorkoutOp } from "./api";
import { guessOp } from "./workoutGuess";

/** One change. `at` is when the person made it, on the phone's clock; `picked` is what an add or swap looks like until it is sent. */
export type Entry = { id: string; date: string; wid: string; at: number } & (
  | { kind: "op"; op: WorkoutOp; picked?: LibraryExercise }
  | { kind: "start" | "finish" }
);

/** A name for one change, so the backend makes it once however often it is sent. */
export const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;

export const workoutKey = (w: { date: string; wid: string }) => `${w.date}|${w.wid}`;
export const entriesFor = (entries: Entry[], date: string, wid: string) => entries.filter((e) => e.date === date && e.wid === wid);

/** Seconds before trying again after `tries` failures in a row: 5, 10, 20, 40, then every minute, so signal coming back mid-workout is noticed soon. */
export const retrySeconds = (tries: number) => Math.min(60, 5 * 2 ** Math.max(0, tries - 1));

/** How long the backend may keep failing on one change before it is given up, so one bad change cannot block the rest for ever. */
export const GIVE_UP_MS = 60 * 60_000;
export const GIVE_UP_TRIES = 6;

/**
 * What to do with a change that failed.
 * wait     it may still work: no connection, the backend is down, or the phone is turned away for now
 * done     a finish for a workout that no longer exists: an empty one is deleted when it is finished
 * refused  the backend read it and said no; sending it again would get the same answer
 * `status` is null when the backend could not be reached.
 */
export function outcome(entry: Entry, status: number | null, tries: number, failingForMs: number): "wait" | "done" | "refused" {
  if (status == null || [401, 403, 408, 429].includes(status)) return "wait";
  if (status >= 500) return tries >= GIVE_UP_TRIES && failingForMs >= GIVE_UP_MS ? "refused" : "wait";
  return status === 404 && entry.kind === "finish" ? "done" : "refused";
}

/** Changes that shift what an exercise or set number points at. */
const SHIFTS = new Set<WorkoutOp["op"]>(["add_exercise", "remove_exercise", "replace_exercise", "move_exercise", "add_set", "remove_set"]);

/**
 * The queue without a refused change. When it would have shifted exercises or sets, the later
 * changes to the same workout point at places the backend never had, so they go too rather
 * than land on the wrong exercise. `lost` counts everything removed.
 */
export function withoutRefused(entries: Entry[], refused: Entry): { entries: Entry[]; lost: number } {
  const at = entries.findIndex((e) => e.id === refused.id);
  const shifts = refused.kind === "op" && SHIFTS.has(refused.op.op);
  const kept = entries.filter(
    (e, i) => e.id !== refused.id && !(shifts && i > at && e.kind === "op" && workoutKey(e) === workoutKey(refused)),
  );
  return { entries: kept, lost: entries.length - kept.length };
}

/** What the person is told about changes that could not be saved. */
export const refusedText = (reason: string, lost: number) =>
  lost > 1 ? `${lost} changes to your workout were not saved. ${reason}` : `A change to your workout was not saved. ${reason}`;

export const waitingText = (n: number) => `${n} ${n === 1 ? "change is" : "changes are"} saved on this phone and will be sent when there is a connection.`;

/**
 * The workout as the person should see it: the backend's last version, received at `receivedAt`, with
 * the changes still waiting on top. The clock comes from the same place, so it is right after
 * a start or finish made without signal too.
 */
export function overlay(base: LiveWorkout, receivedAt: number, waiting: Entry[], now: number): LiveWorkout {
  const since = (t: number) => Math.max(0, (now - t) / 1000);
  let w: LiveWorkout = base.status === "active" ? { ...base, elapsed_seconds: base.elapsed_seconds + since(receivedAt) } : base;
  for (const e of waiting) {
    if (e.kind === "op") w = guessOp(w, e.op, e.picked);
    else if (e.kind === "start" && w.status !== "active") {
      w = { ...w, status: "active", started_at: w.started_at ?? new Date(e.at).toISOString(), elapsed_seconds: (w.status === "finished" ? w.elapsed_seconds : 0) + since(e.at) };
    } else if (e.kind === "finish" && w.status === "active") {
      w = { ...w, status: "finished", elapsed_seconds: Math.max(0, w.elapsed_seconds - since(e.at)) };
    }
  }
  return w;
}

/** Reads the saved file. Anything that is not a change is left out, so a damaged file costs only itself. */
export function parseSaved(text: string): Entry[] {
  try {
    const list = JSON.parse(text) as unknown;
    if (!Array.isArray(list)) return [];
    return list.filter((e): e is Entry => {
      const x = e as Partial<Record<string, unknown>> | null;
      if (!x || typeof x.id !== "string" || typeof x.date !== "string" || typeof x.wid !== "string" || typeof x.at !== "number") return false;
      return x.kind === "start" || x.kind === "finish" || (x.kind === "op" && typeof (x.op as WorkoutOp | undefined)?.op === "string");
    });
  } catch {
    return [];
  }
}
