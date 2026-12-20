import { describe, expect, it } from "vitest";
import { isDaily, nudgeId } from "../src/cadence";
import { fastProgress, hms } from "../src/fastMath";
import { bestSet, shareFacts } from "../src/shareFacts";

describe("which scheduled alarms the daily rebuild may cancel", () => {
  it("is every daily reminder and nudge", () => {
    expect(isDaily("2026-12-19:wake:0")).toBe(true);
    expect(isDaily(nudgeId("2026-12-19", 600))).toBe(true);
  });
  it("is never a supplement reminder, the rest timer or a fast's goal", () => {
    expect(isDaily("2026-12-19:supp:morning:0")).toBe(false);
    expect(isDaily("rest")).toBe(false);
    expect(isDaily("fast-goal:3:1766000000000")).toBe(false);
  });
});

describe("the fasting timer", () => {
  const start = Date.parse("2026-12-19T14:00:00Z");
  const fast = { started_at: new Date(start).toISOString(), goal_hours: 16 };
  it("counts down to the goal", () => {
    const p = fastProgress(fast, start + 10 * 3600_000);
    expect(p).toMatchObject({ elapsed: 36000, left: 6 * 3600, over: 0, reached: false });
    expect(p.share).toBeCloseTo(0.625);
    expect(hms(p.left)).toBe("6:00:00");
  });
  it("counts on past the goal", () => {
    const p = fastProgress(fast, start + 17.5 * 3600_000);
    expect(p).toMatchObject({ left: 0, share: 1, reached: true });
    expect(hms(p.over)).toBe("1:30:00");
  });
  it("shows hours, minutes and seconds", () => {
    expect(hms(3725)).toBe("1:02:05");
    expect(hms(-5)).toBe("0:00:00");
  });
});

describe("the workout picture", () => {
  const set = (weight_kg: number | null, reps: number | null, seconds: number | null = null) => ({ weight_kg, reps, seconds, distance_m: null });
  it("shows the heaviest set, else the most reps, else the longest", () => {
    expect(bestSet([set(60, 10), set(70, 6), set(65, 8)])).toMatchObject({ weight_kg: 70, reps: 6 });
    expect(bestSet([set(null, 12), set(null, 15)])).toMatchObject({ reps: 15 });
    expect(bestSet([set(null, null, 45), set(null, null, 60)])).toMatchObject({ seconds: 60 });
    expect(bestSet([])).toBeNull();
  });
  it("lists time, sets and kilograms, or exercises when nothing was lifted", () => {
    const w = { sets: 12, volume_kg: 4250, minutes: 50, exercises: [] };
    expect(shareFacts(w)).toEqual([
      { value: "50 min", label: "time" },
      { value: "12", label: "sets" },
      { value: "4.3 t", label: "lifted" },
    ]);
    expect(shareFacts({ sets: 1, volume_kg: 0, minutes: null, exercises: [{ name: "Run", sets: [] }] }, 75)).toEqual([
      { value: "1h 15m", label: "time" },
      { value: "1", label: "set" },
      { value: "1", label: "exercise" },
    ]);
  });
});
