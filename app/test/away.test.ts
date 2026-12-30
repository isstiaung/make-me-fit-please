import { describe, expect, it } from "vitest";
import type { Day } from "../src/api";
import { allowanceOn, awayDay, canChangeDayOff, usedInMonthOf } from "../src/away";

const away = {
  from: "2026-12-22",
  until: "2027-01-19",
  days_off: ["2026-12-05", "2026-12-23", "2027-01-05"],
  kept: ["2026-12-24"],
  max_days_off_per_month: 2,
  limits: [{ from: "2026-12-22", max: 2 }, { from: "2027-01-04", max: 3 }],
};

describe("the days on the Away page", () => {
  it("are off, kept, past the month's allowance, or free", () => {
    expect(["2026-12-23", "2026-12-24", "2026-12-25", "2027-01-06"].map((d) => awayDay(away, d))).toEqual(["off", "kept", "full", "free"]);
    expect(usedInMonthOf(away, "2026-12-31")).toBe(2);
  });
  it("follow the allowance in force on each day, and today's when an older server sends only that", () => {
    expect(["2026-12-22", "2027-01-03", "2027-01-04", "2027-01-19"].map((d) => allowanceOn(away, d))).toEqual([2, 2, 3, 3]);
    expect(allowanceOn({ ...away, limits: undefined }, "2027-01-19")).toBe(2);
  });
});

describe("the day card's way to the Away page", () => {
  const day = (over: Partial<Day>) => canChangeDayOff({ date: "2026-12-25", locked: true, status: "miss", away, day_off: { allowed: true, blocked_by: null, used_this_month: 1, max_per_month: 4 }, ...over });
  const no = { allowed: false, blocked_by: "why", used_this_month: 4, max_per_month: 4 };
  it("is there while a day off can still be marked or undone", () => {
    expect([day({}), day({ day_off: no }), day({ locked: false, status: "late", day_off: no })]).toEqual([true, false, true]);
    expect([day({ status: "off" }), day({ status: "off", date: "2026-12-21" })]).toEqual([true, false]);
  });
});
