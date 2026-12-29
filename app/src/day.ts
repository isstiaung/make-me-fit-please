// The day on screen, as one explicit machine: what the backend last said, what the person has
// just tapped, and what went wrong. Pure, so every order of taps and slow replies can be tested
// without a phone. DayContext.tsx does the asking and the sending.
import type { Day } from "./api";
import type { Load } from "./load";

/** How many days are remembered, so going back and forth between them shows them at once. */
export const DAYS_KEPT = 14;

export type DayState = {
  /** The day being looked at. */
  date: string;
  /** What the screen shows: the backend's day, with taps still on their way shown on top. */
  view: Load<Day>;
  /** Each day as the backend last described it, and the newest change certain to be in it. */
  known: { day: Day; upTo: number }[];
  /** Changes sent and not answered yet. */
  pending: { seq: number; date: string }[];
  /** The number of the newest change. The next one takes the next number. */
  latest: number;
  /** Days to read again once their changes are all answered: one failed, or two were on their way at once. */
  recheck: string[];
  /** Why the last change was not saved. It stays until the person has seen it. */
  problem: string | null;
};

export type DayEvent =
  | { type: "opened"; date: string }
  /** A load began, so a screen that had failed goes back to loading. */
  | { type: "asked"; date: string }
  /** A day from the backend. `upTo` is `certainUpTo` as it was when the day was asked for. */
  | { type: "loaded"; day: Day; upTo: number }
  | { type: "loadFailed"; date: string; error: string }
  /** The person changed something. With `guess`, the expected result shows at once. */
  | { type: "changed"; date: string; guess?: (day: Day) => Day }
  | { type: "saved"; seq: number; day: Day }
  | { type: "notSaved"; seq: number; error: string }
  /** The day is being read again, as `recheck` asked. */
  | { type: "rechecking"; date: string }
  /** A failure that was not a change to the day, such as food that could not be estimated. */
  | { type: "reported"; error: string }
  | { type: "dismissed" };

export const startDay = (date: string): DayState => ({
  date,
  view: { status: "loading" },
  known: [],
  pending: [],
  latest: 0,
  recheck: [],
  problem: null,
});

export const knownDay = (state: DayState, date: string): Day | null => state.known.find((k) => k.day.date === date)?.day ?? null;

/**
 * The newest change certain to be in a day read now: every change up to the oldest one still on
 * its way. A day read while a tap is being saved may or may not have that tap in it.
 */
export const certainUpTo = (state: DayState): number => Math.min(state.latest, ...state.pending.map((p) => p.seq - 1));

/** Days whose changes have all been answered but which have to be read again to be sure. */
export const toRecheck = (state: DayState): string[] => state.recheck.filter((date) => !state.pending.some((p) => p.date === date));

/** Remembers a day from the backend, unless what is known already has newer changes in it. */
function learn(state: DayState, day: Day, upTo: number): DayState {
  const before = state.known.find((k) => k.day.date === day.date);
  if (before && before.upTo > upTo) return state;
  const known = [...state.known.filter((k) => k !== before), { day, upTo }];
  // The day on screen is never the one forgotten: a tap that fails has to go back to it.
  const oldest = known.findIndex((k) => k.day.date !== state.date);
  return { ...state, known: known.length > DAYS_KEPT ? known.filter((_, n) => n !== oldest) : known };
}

/** Shows what the backend said, unless a tap on that day is still on its way and would be undone on screen. */
function settle(state: DayState, date: string): DayState {
  const day = date === state.date ? knownDay(state, date) : null;
  if (!day) return state;
  if ("data" in state.view && state.pending.some((p) => p.date === date)) return state;
  return { ...state, view: { status: "ready", data: day } };
}

const without = (state: DayState, seq: number) => state.pending.filter((p) => p.seq !== seq);
const withDate = (dates: string[], date: string) => (dates.includes(date) ? dates : [...dates, date]);

export function dayReducer(state: DayState, event: DayEvent): DayState {
  switch (event.type) {
    case "opened": {
      if (event.date === state.date) return state;
      // A day seen before shows at once and is read again behind it. An error stays with its own day.
      const day = knownDay(state, event.date);
      return { ...state, date: event.date, view: day ? { status: "ready", data: day } : { status: "loading" } };
    }
    case "asked":
      return event.date === state.date && state.view.status === "failed" ? { ...state, view: { status: "loading" } } : state;
    case "loaded":
      return settle(learn(state, event.day, event.upTo), event.day.date);
    case "loadFailed": {
      if (event.date !== state.date) return state;
      if (!("data" in state.view)) return { ...state, view: { status: "failed", error: event.error } };
      return { ...state, view: { status: "stale", data: state.view.data, error: event.error } };
    }
    case "changed": {
      const seq = state.latest + 1;
      const overlaps = state.pending.some((p) => p.date === event.date);
      const next = {
        ...state,
        latest: seq,
        pending: [...state.pending, { seq, date: event.date }],
        recheck: overlaps ? withDate(state.recheck, event.date) : state.recheck,
      };
      if (!event.guess || event.date !== state.date || !("data" in state.view)) return next;
      return { ...next, view: { ...state.view, data: event.guess(state.view.data) } };
    }
    case "saved":
      return settle(learn({ ...state, pending: without(state, event.seq) }, event.day, event.seq), event.day.date);
    case "notSaved": {
      const failed = state.pending.find((p) => p.seq === event.seq);
      const next = { ...state, pending: without(state, event.seq), problem: event.error };
      if (!failed) return next;
      // Back to what is stored, first from memory and then, by `recheck`, from the backend.
      return settle({ ...next, recheck: withDate(next.recheck, failed.date) }, failed.date);
    }
    case "rechecking":
      return { ...state, recheck: state.recheck.filter((d) => d !== event.date) };
    case "reported":
      return { ...state, problem: event.error };
    case "dismissed":
      return { ...state, problem: null };
  }
}
