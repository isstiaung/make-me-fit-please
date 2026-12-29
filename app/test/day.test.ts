import { describe, expect, it } from "vitest";
import type { Day } from "../src/api";
import { certainUpTo, DAYS_KEPT, dayReducer, knownDay, startDay, toRecheck, type DayEvent, type DayState } from "../src/day";
import { dataOf, errorOf } from "../src/load";

const TODAY = "2026-12-10";
const BEFORE = "2026-12-09";
/** A day whose habits say which taps are in it. */
const day = (date: string, ...ticked: string[]): Day => ({ date, ticked }) as unknown as Day;
const tick = (key: string) => (d: Day) => ({ ...d, ticked: [...(d as unknown as { ticked: string[] }).ticked, key] }) as unknown as Day;
const shown = (s: DayState) => (dataOf(s.view) as unknown as { ticked: string[] } | null)?.ticked ?? null;
const play = (s: DayState, ...events: DayEvent[]) => events.reduce(dayReducer, s);

const open = play(startDay(TODAY), { type: "loaded", day: day(TODAY), upTo: 0 });

describe("the day on screen", () => {
  it("shows a tap at once and keeps the backend's answer to it", () => {
    const tapped = play(open, { type: "changed", date: TODAY, guess: tick("a") });
    expect(shown(tapped)).toEqual(["a"]);
    const saved = play(tapped, { type: "saved", seq: tapped.latest, day: day(TODAY, "a", "earned") });
    expect(shown(saved)).toEqual(["a", "earned"]);
    expect(toRecheck(saved)).toEqual([]);
  });

  it("does not let a read from before a tap undo it, whenever it arrives", () => {
    const upTo = certainUpTo(open);
    const tapped = play(open, { type: "changed", date: TODAY, guess: tick("a") });
    // While the tap is being saved.
    expect(shown(play(tapped, { type: "loaded", day: day(TODAY), upTo }))).toEqual(["a"]);
    // After it was saved.
    const saved = play(tapped, { type: "saved", seq: 1, day: day(TODAY, "a") });
    expect(shown(play(saved, { type: "loaded", day: day(TODAY), upTo }))).toEqual(["a"]);
  });

  it("does not trust a read made while a tap was being saved over the answer to that tap", () => {
    const tapped = play(open, { type: "changed", date: TODAY, guess: tick("a") });
    const upTo = certainUpTo(tapped);
    expect(upTo).toBe(0);
    const saved = play(tapped, { type: "saved", seq: 1, day: day(TODAY, "a") });
    expect(shown(play(saved, { type: "loaded", day: day(TODAY), upTo }))).toEqual(["a"]);
    // One made afterwards is.
    expect(shown(play(saved, { type: "loaded", day: day(TODAY, "a", "watch"), upTo: certainUpTo(saved) }))).toEqual(["a", "watch"]);
  });

  it("keeps both of two quick taps on screen whichever answer comes first, then reads the day once more", () => {
    const two = play(open, { type: "changed", date: TODAY, guess: tick("a") }, { type: "changed", date: TODAY, guess: tick("b") });
    for (const order of [[1, 2], [2, 1]]) {
      // The first answer has only its own tap in it.
      const one = play(two, { type: "saved", seq: order[0], day: day(TODAY, order[0] === 1 ? "a" : "b") });
      expect(shown(one)).toEqual(["a", "b"]);
      expect(toRecheck(one)).toEqual([]);
      const both = play(one, { type: "saved", seq: order[1], day: day(TODAY, "a", "b") });
      expect(toRecheck(both)).toEqual([TODAY]);
      const reading = play(both, { type: "rechecking", date: TODAY });
      expect(toRecheck(reading)).toEqual([]);
      expect(shown(play(reading, { type: "loaded", day: day(TODAY, "a", "b"), upTo: certainUpTo(reading) }))).toEqual(["a", "b"]);
    }
  });

  it("goes back to what is stored when a tap fails, says why, and reads the day again", () => {
    const failed = play(open, { type: "changed", date: TODAY, guess: tick("a") }, { type: "notSaved", seq: 1, error: "No connection." });
    expect(shown(failed)).toEqual([]);
    expect(failed.problem).toBe("No connection.");
    expect(toRecheck(failed)).toEqual([TODAY]);
    // The reason stays through the reload, until it has been seen.
    const again = play(failed, { type: "rechecking", date: TODAY }, { type: "loaded", day: day(TODAY), upTo: certainUpTo(failed) });
    expect(again.problem).toBe("No connection.");
    expect(play(again, { type: "dismissed" }).problem).toBeNull();
  });

  it("does not take back a later tap when an earlier one fails", () => {
    const two = play(open, { type: "changed", date: TODAY, guess: tick("a") }, { type: "changed", date: TODAY, guess: tick("b") });
    const failed = play(two, { type: "notSaved", seq: 1, error: "x" });
    expect(shown(failed)).toEqual(["a", "b"]);
    expect(shown(play(failed, { type: "saved", seq: 2, day: day(TODAY, "b") }))).toEqual(["b"]);
  });
});

describe("moving between days", () => {
  it("shows a day seen before at once, and one not seen as loading", () => {
    const back = play(open, { type: "opened", date: BEFORE });
    expect(back.view).toEqual({ status: "loading" });
    const seen = play(back, { type: "loaded", day: day(BEFORE, "old"), upTo: 0 }, { type: "opened", date: TODAY });
    expect(seen.view.status).toBe("ready");
    expect(shown(play(seen, { type: "opened", date: BEFORE }))).toEqual(["old"]);
  });

  it("never shows one day's answer or error on another", () => {
    const back = play(open, { type: "opened", date: BEFORE });
    expect(back.view).toEqual(play(back, { type: "loaded", day: day(TODAY, "late"), upTo: 0 }).view);
    const failed = play(back, { type: "loadFailed", date: BEFORE, error: "x" });
    expect(errorOf(failed.view)).toBe("x");
    const today = play(failed, { type: "opened", date: TODAY });
    expect(errorOf(today.view)).toBeNull();
    // The slow failure of the day that was left.
    expect(play(today, { type: "loadFailed", date: BEFORE, error: "x" })).toBe(today);
  });

  it("keeps a tap that is answered after moving on, for when the day is opened again", () => {
    const left = play(open, { type: "changed", date: TODAY, guess: tick("a") }, { type: "opened", date: BEFORE }, { type: "loaded", day: day(BEFORE), upTo: 0 });
    const saved = play(left, { type: "saved", seq: 1, day: day(TODAY, "a") });
    expect(shown(saved)).toEqual([]);
    expect(shown(play(saved, { type: "opened", date: TODAY }))).toEqual(["a"]);
  });

  it("keeps what is on screen when reading it again fails, and tries again from loading when there is nothing", () => {
    expect(play(open, { type: "loadFailed", date: TODAY, error: "x" }).view).toMatchObject({ status: "stale", error: "x" });
    const failed = play(startDay(TODAY), { type: "loadFailed", date: TODAY, error: "x" });
    expect(play(failed, { type: "asked", date: TODAY }).view).toEqual({ status: "loading" });
  });

  it("forgets the days seen longest ago, but never the one on screen", () => {
    let s = open;
    for (let n = 0; n < DAYS_KEPT; n++) s = play(s, { type: "loaded", day: day(`2026-11-${10 + n}`), upTo: 0 });
    expect(s.known).toHaveLength(DAYS_KEPT);
    expect(knownDay(s, "2026-11-10")).toBeNull();
    expect(knownDay(s, TODAY)).not.toBeNull();
  });
});
