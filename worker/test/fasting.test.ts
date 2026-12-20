import { describe, expect, it } from "vitest";
import { fastingView, hoursOf, timesProblem, type Fast } from "../src/fasting";

const NOW = Date.parse("2026-12-19T12:00:00Z");
const h = (n: number) => n * 3600_000;
const at = (ms: number) => new Date(ms).toISOString();
const fast = (id: number, startAgo: number, endAgo: number | null, goal = 16): Fast => ({
  id,
  started_at: at(NOW - h(startAgo)),
  ended_at: endAgo == null ? null : at(NOW - h(endAgo)),
  goal_hours: goal,
});

describe("timesProblem", () => {
  it("accepts a fast started now or up to two days back", () => {
    expect(timesProblem(NOW, null, NOW, false)).toBeNull();
    expect(timesProblem(NOW - h(47), null, NOW, false)).toBeNull();
  });
  it("refuses a start in the future or more than two days back", () => {
    expect(timesProblem(NOW + h(1), null, NOW, false)).toMatch(/future/);
    expect(timesProblem(NOW - h(49), null, NOW, false)).toMatch(/two days/);
  });
  it("lets an older start stand when correcting a fast already recorded", () => {
    expect(timesProblem(NOW - h(80), NOW - h(60), NOW, true)).toBeNull();
  });
  it("refuses moving a running fast's start more than a week back", () => {
    expect(timesProblem(NOW - h(169), null, NOW, true)).toMatch(/a week/);
    expect(timesProblem(NOW - h(100), null, NOW, true)).toBeNull();
  });
  it("refuses an end before the start, in the future, or a week after it", () => {
    expect(timesProblem(NOW - h(2), NOW - h(3), NOW, true)).toMatch(/after the start/);
    expect(timesProblem(NOW - h(2), NOW + h(1), NOW, true)).toMatch(/future/);
    expect(timesProblem(NOW - h(200), NOW - h(10), NOW, true)).toMatch(/a week/);
  });
});

describe("fastingView", () => {
  it("shows the running fast with its hours so far", () => {
    const v = fastingView([fast(2, 5, null, 18), fast(1, 40, 24)], NOW);
    expect(v.current).toMatchObject({ id: 2, hours: 5, goal_hours: 18 });
    expect(v.next_goal).toBe(18);
  });
  it("lists ended fasts newest first, marking those that reached their goal", () => {
    const v = fastingView([fast(1, 60, 44), fast(2, 30, 16)], NOW);
    expect(v.current).toBeNull();
    expect(v.recent.map((f) => f.id)).toEqual([2, 1]);
    expect(v.recent[0]).toMatchObject({ hours: 14, reached: false });
    expect(v.recent[1]).toMatchObject({ hours: 16, reached: true });
    expect(v.next_goal).toBe(16);
  });
  it("sums up the last seven days and the longest fast", () => {
    const v = fastingView([fast(1, 30, 12), fast(2, 60, 44), fast(3, 300, 280)], NOW);
    expect(v.week).toEqual({ fasts: 2, reached: 2, average_hours: 17 });
    expect(v.longest_hours).toBe(20);
  });
  it("starts at 16 hours with no fasts yet", () => {
    const v = fastingView([], NOW);
    expect(v).toMatchObject({ current: null, recent: [], next_goal: 16, longest_hours: null });
    expect(v.week.average_hours).toBeNull();
  });
  it("counts hours to the end, or to now while running", () => {
    expect(hoursOf(fast(1, 10, 2), NOW)).toBe(8);
    expect(hoursOf(fast(1, 10, null), NOW)).toBe(10);
  });
});
