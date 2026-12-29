import { describe, expect, it } from "vitest";
import { clock, duration } from "../src/clock";
import { IDLE_TIMER, timerReducer, type Timer, type TimerEvent } from "../src/timer";

const play = (s: Timer, ...events: TimerEvent[]) => events.reduce(timerReducer, s);
const rest = play(IDLE_TIMER, { type: "restStarted", seconds: 90, label: "Row, set 2", now: 0 });
const set = play(IDLE_TIMER, { type: "setStarted", key: "a", now: 0 });

describe("the workout's timer", () => {
  it("times a set or a rest, never both", () => {
    expect(play(rest, { type: "setStarted", key: "b", now: 5 })).toEqual({ kind: "set", key: "b", startedAt: 5 });
    expect(play(set, { type: "restStarted", seconds: 60, label: "x", now: 1000 })).toEqual({ kind: "rest", endsAt: 61_000, total: 60, label: "x" });
  });
  it("has no rest after an exercise with rest switched off", () => {
    expect(play(rest, { type: "restStarted", seconds: 0, label: "x", now: 0 })).toBe(IDLE_TIMER);
  });
  it("keeps the rest when exercises are moved, and the set when a rest is skipped", () => {
    expect(play(rest, { type: "setEnded" })).toBe(rest);
    expect(play(set, { type: "restEnded" })).toBe(set);
    expect(play(set, { type: "setEnded" })).toBe(IDLE_TIMER);
    expect(play(rest, { type: "stopped" })).toBe(IDLE_TIMER);
  });
  it("adds and takes time off a rest, and always leaves a second", () => {
    expect(play(rest, { type: "restAdjusted", by: 15, now: 0 })).toMatchObject({ endsAt: 105_000, total: 105 });
    expect(play(rest, { type: "restAdjusted", by: -300, now: 0 })).toMatchObject({ endsAt: 1000, total: 1 });
    expect(play(set, { type: "restAdjusted", by: 15, now: 0 })).toBe(set);
  });
  it("changes only the label when what comes next changes", () => {
    expect(play(rest, { type: "restRelabelled", label: "Press" })).toEqual({ ...rest, label: "Press" });
    expect(play(rest, { type: "restRelabelled", label: "Row, set 2" })).toBe(rest);
  });
});

describe("clocks", () => {
  it("shows minutes, and hours once there are any", () => {
    expect([0, 9, 65, 3600, 3845].map(clock)).toEqual(["0:00", "0:09", "1:05", "1:00:00", "1:04:05"]);
    expect(clock(-3)).toBe("0:00");
  });
  it("says a long time in hours", () => {
    expect([0, 1, 59.6, 60, 754].map(duration)).toEqual(["0 min", "1 min", "1 h", "1 h", "12 h 34 min"]);
  });
});
