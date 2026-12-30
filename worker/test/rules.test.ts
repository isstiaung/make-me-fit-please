import { describe, expect, it } from "vitest";
import { carriedKcal, suggestedToday } from "../src/budget";
import { workingSetCount } from "../src/brief";
import { Config, DEFAULT_RULES, nextMonday, profileText, DEFAULT_PROFILE, DEFAULT_GOAL } from "../src/config";
import { bestSet, cleanActivity, exerciseSeries, matchPlanned, type HistoryWorkout } from "../src/history";
import { beats, recordEvents } from "../src/records";
import { cleanSupplements, daySupplements, dosesLine, supplementHistory } from "../src/supplements";
import { buildRecap } from "../src/progress";
import { goalReached, maintenanceKcal, maintenanceState } from "../src/maintenance";
import { doorState, guessesLeft, passValue, readCookie, renderPinPage, sameText } from "../src/pin";
import { renderPage } from "../src/page";
import { bodyFatPct, currentTargets, describeDay } from "../src/progress";
import { clampTargets } from "../src/review";
import { missCost, stakeLedger } from "../src/stake";
import { bestClose, closeBlocker, closeOptions, dayOffBlocker, dayStatus, isLocked, programPhase, validDate, type CloseFacts } from "../src/status";
import { monthBounds, standing, weekStart, type DayType } from "../src/streak";

const types = (entries: Record<string, DayType>) => new Map(Object.entries(entries));

describe("program phase", () => {
  it("is practice before the start date and active from it", () => {
    expect(programPhase("2026-12-09", "2026-12-10")).toBe("practice");
    expect(programPhase("2026-12-10", "2026-12-10")).toBe("active");
  });
});

describe("day status", () => {
  const ctx = { today: "2026-12-17", programStart: "2026-12-10" };
  it("covers every state", () => {
    expect(dayStatus("2026-12-18", null, ctx)).toBe("future");
    expect(dayStatus("2026-12-08", "full", ctx)).toBe("practice");
    expect(dayStatus("2026-12-17", null, ctx)).toBe("open");
    expect(dayStatus("2026-12-16", null, ctx)).toBe("late");
    expect(dayStatus("2026-12-15", null, ctx)).toBe("miss");
    expect(dayStatus("2026-12-15", "light", ctx)).toBe("kept");
    expect(dayStatus("2026-12-15", "off", ctx)).toBe("off");
    // A day ahead marked as a day off already shows as one; anything else ahead is just the future.
    expect(dayStatus("2026-12-19", "off", ctx)).toBe("off");
    expect(dayStatus("2026-12-19", "full", ctx)).toBe("future");
    expect(dayStatus("2026-12-08", "off", ctx)).toBe("practice");
  });
  it("counts from the start date even if no day was ever closed", () => {
    expect(dayStatus("2026-12-10", null, ctx)).toBe("miss");
  });
  it("locks a day after the end of the next day", () => {
    expect(isLocked("2026-12-16", "2026-12-17")).toBe(false);
    expect(isLocked("2026-12-15", "2026-12-17")).toBe(true);
  });
});

describe("closing a day", () => {
  const ok: CloseFacts = {
    date: "2026-12-17",
    today: "2026-12-17",
    weight_kg: 80,
    protein_g: 150,
    protein_target: 150,
    checklist_ticks: 6,
    floors_this_week: 0,
    has_plan: true,
    sets_done: 20,
    sets_planned: 20,
  };
  it("allows every type when everything is done", () => {
    expect(closeOptions(ok, DEFAULT_RULES).every((o) => o.allowed)).toBe(true);
  });
  it("needs a weigh-in for every type", () => {
    expect(closeOptions({ ...ok, weight_kg: null }, DEFAULT_RULES).every((o) => !o.allowed)).toBe(true);
  });
  it("needs 80% of protein for full and light, three ticks for a floor", () => {
    expect(closeBlocker("light", { ...ok, protein_g: 119 }, DEFAULT_RULES)).toMatch(/120g/);
    expect(closeBlocker("light", { ...ok, protein_g: 120 }, DEFAULT_RULES)).toBeNull();
    expect(closeBlocker("floor", { ...ok, protein_g: 0, checklist_ticks: 2 }, DEFAULT_RULES)).toMatch(/3 protein/);
    expect(closeBlocker("floor", { ...ok, protein_g: 0, checklist_ticks: 3 }, DEFAULT_RULES)).toBeNull();
  });
  it("needs a plan and 80% of its sets for a full day", () => {
    expect(closeBlocker("full", { ...ok, has_plan: false }, DEFAULT_RULES)).toMatch(/no plan/);
    expect(closeBlocker("full", { ...ok, sets_done: 15 }, DEFAULT_RULES)).toMatch(/16 of the 20/);
    expect(closeBlocker("full", { ...ok, sets_done: 16 }, DEFAULT_RULES)).toBeNull();
    expect(closeBlocker("light", { ...ok, sets_done: 0 }, DEFAULT_RULES)).toBeNull();
  });
  it("refuses a third emergency floor in a week", () => {
    expect(closeBlocker("floor", { ...ok, floors_this_week: 2 }, DEFAULT_RULES)).toMatch(/all 2 emergency floors/);
  });
  it("follows the rules it is given", () => {
    const strict = { ...DEFAULT_RULES, protein_share: 1, floor_ticks: 4 };
    expect(closeBlocker("light", { ...ok, protein_g: 130 }, strict)).toMatch(/150g/);
    expect(closeBlocker("floor", { ...ok, checklist_ticks: 3 }, strict)).toMatch(/4 protein/);
  });
  it("uses a fixed amount of protein when the rules set one, whatever the target", () => {
    const fixed = { ...DEFAULT_RULES, protein_share: 0.6, protein_floor_g: 90 };
    expect(closeBlocker("light", { ...ok, protein_g: 89, protein_target: 200 }, fixed)).toMatch(/90g/);
    expect(closeBlocker("light", { ...ok, protein_g: 90, protein_target: 200 }, fixed)).toBeNull();
    expect(closeBlocker("full", { ...ok, protein_g: 90, protein_target: 100 }, fixed)).toBeNull();
  });
  it("closes itself as the best type the data earns, or not at all", () => {
    const yesterday = { ...ok, date: "2026-12-16", today: "2026-12-17" };
    expect(bestClose(closeOptions(yesterday, DEFAULT_RULES))).toBe("full");
    expect(bestClose(closeOptions({ ...yesterday, sets_done: 0 }, DEFAULT_RULES))).toBe("light");
    expect(bestClose(closeOptions({ ...yesterday, sets_done: 0, protein_g: 20, checklist_ticks: 3 }, DEFAULT_RULES))).toBe("floor");
    expect(bestClose(closeOptions({ ...yesterday, sets_done: 0, protein_g: 20, checklist_ticks: 3, floors_this_week: 2 }, DEFAULT_RULES))).toBeNull();
    expect(bestClose(closeOptions({ ...yesterday, weight_kg: null }, DEFAULT_RULES))).toBeNull();
  });
  it("leaves warm-ups out of the sets a plan asks for", () => {
    expect(workingSetCount([{ sets: 4, types: ["warmup", "normal", "normal", "failure"] }, { sets: 3 }])).toBe(6);
    expect(workingSetCount([{ sets: 2, types: ["warmup", "warmup"] }])).toBe(0);
  });
  it("refuses any change to a locked day", () => {
    expect(closeOptions({ ...ok, date: "2026-12-15" }, DEFAULT_RULES).every((o) => /locked/.test(o.blocked_by ?? ""))).toBe(true);
  });
});

describe("streak", () => {
  it("starts on a Monday", () => {
    expect(weekStart("2026-12-13")).toBe("2026-12-07"); // a Sunday
    expect(weekStart("2026-12-07")).toBe("2026-12-07");
  });
  const start = "2026-12-08";
  it("counts kept days up to today when today is closed", () => {
    const s = standing(types({ "2026-12-10": "full", "2026-12-11": "light", "2026-12-12": "floor" }), "2026-12-12", "2026-12-10");
    expect(s).toMatchObject({ streak: 3, misses_before_today: 0, started: true });
  });
  it("counts misses before today and floors used this week", () => {
    const s = standing(types({ "2026-12-08": "floor", "2026-12-09": "floor" }), "2026-12-12", start);
    expect(s).toMatchObject({ streak: 0, misses_before_today: 2, floors_this_week: 2 });
  });
  it("counts misses from the start date with no closed days at all", () => {
    expect(standing(new Map(), "2026-12-12", start)).toMatchObject({ misses_before_today: 4, started: true });
  });
  it("has not started before the start date", () => {
    expect(standing(new Map(), "2026-12-05", start)).toMatchObject({ misses_before_today: 0, started: false });
  });
  it("steps over days off: they neither count nor break a run, of kept days or of misses", () => {
    const kept = types({ "2026-12-10": "full", "2026-12-11": "off", "2026-12-12": "off", "2026-12-13": "light" });
    expect(standing(kept, "2026-12-13", "2026-12-10")).toMatchObject({ streak: 2, misses_before_today: 0 });
    expect(standing(kept, "2026-12-14", "2026-12-10")).toMatchObject({ streak: 2, misses_before_today: 0 });
    // Today off, after a kept day: the run stands.
    expect(standing(types({ "2026-12-10": "full", "2026-12-11": "off" }), "2026-12-11", "2026-12-10")).toMatchObject({ streak: 1, misses_before_today: 0 });
    // Kept, missed, off, off, today: the miss is still the last thing that happened.
    expect(standing(types({ "2026-12-08": "full", "2026-12-10": "off", "2026-12-11": "off" }), "2026-12-12", start)).toMatchObject({ streak: 0, misses_before_today: 1 });
    // Nothing but days off since the start is no streak and no miss.
    expect(standing(types({ "2026-12-08": "off", "2026-12-09": "off" }), "2026-12-10", start)).toMatchObject({ streak: 0, misses_before_today: 0, floors_this_week: 0 });
  });
  it("knows where a month starts and ends", () => {
    expect(monthBounds("2026-12-25")).toEqual({ first: "2026-12-01", last: "2026-12-31" });
    expect(monthBounds("2028-02-29")).toEqual({ first: "2028-02-01", last: "2028-02-29" });
    expect(monthBounds("2027-02-01")).toEqual({ first: "2027-02-01", last: "2027-02-28" });
  });
});

describe("a day off on the partner page", () => {
  const day = { weight_kg: null, protein_g: 0, protein_target: 150, sets_done: 0, sets_planned: 0, session: null, habits_done: 0, habits_total: 0 };
  const page = (rules = DEFAULT_RULES) =>
    renderPage({
      today: "2026-12-17",
      streak: 3,
      misses_in_a_row: 0,
      started: true,
      weight_avg_7d: 92,
      weight_first: 80,
      maintenance: null,
      owed_inr: 0,
      weeks: [],
      days: [{ ...day, date: "2026-12-16", day_type: "off", status: "off" }, { ...day, date: "2026-12-14", day_type: null, status: "miss" }],
      program_start: "2026-12-10",
      rules,
      name: "Sam",
      currency: "INR",
    });
  it("is labelled as one, not as kept or missed, and explained", () => {
    const html = page();
    expect(html).toMatch(/<li class="open"><div><strong>Wed,? 16 Dec<\/strong><span class="tag">Day off<\/span>/);
    expect(html).toContain("Nothing expected");
    expect(html).toContain("Up to 4 a month.");
    expect(page({ ...DEFAULT_RULES, max_days_off_per_month: 0 })).not.toContain("A day off is a day marked");
  });
});

describe("a day off", () => {
  const facts = { date: "2026-12-17", today: "2026-12-17", programStart: "2026-12-01", day_type: null, used_this_month: 0 };
  it("needs nothing, from a week back to 3 weeks ahead", () => {
    expect(dayOffBlocker(facts, DEFAULT_RULES)).toBeNull();
    for (const date of ["2026-12-10", "2026-12-15", "2026-12-16", "2026-12-18", "2027-01-07"]) expect(dayOffBlocker({ ...facts, date }, DEFAULT_RULES)).toBeNull();
  });
  it("replaces a kept day only until that day locks", () => {
    expect(dayOffBlocker({ ...facts, date: "2026-12-16", day_type: "light" }, DEFAULT_RULES)).toBeNull();
    expect(dayOffBlocker({ ...facts, date: "2026-12-15", day_type: "light" }, DEFAULT_RULES)).toMatch(/already kept/);
    expect(dayOffBlocker({ ...facts, date: "2026-12-15", day_type: "off" }, DEFAULT_RULES)).toBeNull();
  });
  it("is refused further ahead or back than that, on a practice day, and past the month's allowance", () => {
    expect(dayOffBlocker({ ...facts, date: "2027-01-08" }, DEFAULT_RULES)).toBe("A day off can be marked up to 21 days ahead.");
    expect(dayOffBlocker({ ...facts, date: "2026-12-09" }, DEFAULT_RULES)).toBe("A day off can be marked or undone up to 7 days back.");
    expect(dayOffBlocker({ ...facts, programStart: "2026-12-18" }, DEFAULT_RULES)).toMatch(/Counting has not started/);
    expect(dayOffBlocker({ ...facts, used_this_month: 3 }, DEFAULT_RULES)).toBeNull();
    expect(dayOffBlocker({ ...facts, used_this_month: 4 }, DEFAULT_RULES)).toBe("You have used all 4 days off this month.");
    expect(dayOffBlocker(facts, { ...DEFAULT_RULES, max_days_off_per_month: 0 })).toMatch(/switched off/);
  });
});

const FINES = { ...DEFAULT_RULES, stake_second_miss_inr: 400, stake_weekly_cap_inr: 2400 };

describe("stake", () => {
  const rulesOn = () => FINES;
  it("is free, then 400, then 1,000, then doubles", () => {
    expect([1, 2, 3, 4, 5].map((n) => missCost(n, FINES))).toEqual([0, 400, 800, 1600, 3200]);
  });
  it("resets on a kept day and caps the week at 2,400", () => {
    // Mon 7 Dec kept, then every day missed through Sun 13 Dec, then Mon 14 Dec kept.
    const weeks = stakeLedger(types({ "2026-12-07": "full", "2026-12-14": "full" }), "2026-12-07", "2026-12-20", rulesOn);
    expect(weeks[0]).toMatchObject({ week_start: "2026-12-07", misses: 6, owed_inr: 2400 });
    // Tue 15 Dec starts a new run: free, 400, 800, 1,600... capped at 2,400.
    expect(weeks[1].owed_inr).toBe(2400);
  });
  it("charges nothing for a single miss", () => {
    const weeks = stakeLedger(types({ "2026-12-08": "full", "2026-12-10": "full" }), "2026-12-08", "2026-12-10", rulesOn);
    expect(weeks.reduce((n, w) => n + w.owed_inr, 0)).toBe(0);
  });
  it("charges from the start date when nothing was ever closed", () => {
    const weeks = stakeLedger(new Map(), "2026-12-14", "2026-12-16", rulesOn);
    expect(weeks[0]).toMatchObject({ misses: 3, owed_inr: 1200 });
  });
  it("prices each miss by the rules in force that day", () => {
    const doubled = { ...FINES, stake_second_miss_inr: 800, stake_weekly_cap_inr: 7200 };
    const weeks = stakeLedger(new Map(), "2026-12-14", "2026-12-22", (d) => (d >= "2026-12-21" ? doubled : FINES));
    expect(weeks[0].owed_inr).toBe(2400); // old rules, capped
    expect(weeks[1].owed_inr).toBe(7200); // 8th and 9th miss at the new price, capped at the new cap
  });
  it("charges nothing for a day off, and neither resets the ladder nor moves it on", () => {
    // Mon 7 kept, Tue and Wed missed, Thu and Fri off, Sat missed, Sun kept.
    const days = { "2026-12-14": "full", "2026-12-17": "off", "2026-12-18": "off", "2026-12-20": "full" } as const;
    const [week] = stakeLedger(types(days), "2026-12-14", "2026-12-20", rulesOn);
    // Free, 400, then Saturday is the third in the run: 800.
    expect(week).toMatchObject({ misses: 3, owed_inr: 1200 });
    // Without the days off, Thursday to Saturday would have run on to the cap.
    const [plain] = stakeLedger(types({ "2026-12-14": "full", "2026-12-20": "full" }), "2026-12-14", "2026-12-20", rulesOn);
    expect(plain).toMatchObject({ misses: 5, owed_inr: 2400 });
    // A week of nothing but days off owes nothing and has no misses.
    const quiet = stakeLedger(types({ "2026-12-14": "off", "2026-12-15": "off" }), "2026-12-14", "2026-12-15", rulesOn);
    expect(quiet[0]).toMatchObject({ misses: 0, owed_inr: 0 });
  });
});

describe("settings", () => {
  it("uses defaults until something is stored, and schedules rule changes for a Monday", () => {
    expect(Config.empty().get("rules", "2026-12-17")).toEqual(DEFAULT_RULES);
    expect(Config.empty().pending("rules", "2026-12-17")).toBeNull();
    expect(nextMonday("2026-12-17")).toBe("2026-12-21");
    expect(nextMonday("2026-12-21")).toBe("2026-12-28");
  });
  it("puts their own note in front of the coach only when there is one", () => {
    expect(profileText(DEFAULT_PROFILE, DEFAULT_GOAL)).not.toMatch(/Right now/);
    expect(profileText({ ...DEFAULT_PROFILE, notes: "Trains with a friend" }, DEFAULT_GOAL)).toMatch(/Trains with a friend/);
  });
});

describe("coach guardrails", () => {
  const current = { kcal: 1900, protein_g: 150, steps: 8000 };
  it("moves calories by at most 200 and never below 1,500", () => {
    expect(clampTargets(current, { kcal: 1200, protein_g: 150, steps: 8000 }, false).kcal).toBe(1700);
    expect(clampTargets({ ...current, kcal: 1550 }, { kcal: 1300, protein_g: 150, steps: 8000 }, false).kcal).toBe(1500);
    expect(clampTargets(current, { kcal: 2600, protein_g: 150, steps: 8000 }, false).kcal).toBe(2100);
  });
  it("never makes a maintenance week a cut for someone already eating a lot", () => {
    const big = { ...current, kcal: 2900 };
    expect(clampTargets(big, { kcal: 1500, protein_g: 150, steps: 8000 }, true).kcal).toBe(2900);
    expect(clampTargets(big, { kcal: 3200, protein_g: 150, steps: 8000 }, true).kcal).toBe(3200);
    expect(clampTargets(big, { kcal: 9000, protein_g: 150, steps: 8000 }, true).kcal).toBe(3500);
  });
  it("lets a maintenance week go higher", () => {
    expect(clampTargets(current, { kcal: 2500, protein_g: 150, steps: 8000 }, true).kcal).toBe(2500);
  });
  it("keeps protein in a range that follows bodyweight, and calories above the person's floor", () => {
    const at = (weight_kg: number, sex: "male" | "female" | null = null) => ({ sex, weight_kg });
    const protein = (g: number, kg: number) => clampTargets(current, { kcal: 1900, protein_g: g, steps: 8000 }, false, false, at(kg)).protein_g;
    expect([protein(90, 70), protein(220, 70)]).toEqual([110, 145]);
    expect([protein(90, 55), protein(220, 55), protein(300, 120)]).toEqual([90, 115, 230]);
    const low = { ...current, kcal: 1300 };
    expect(clampTargets(low, { kcal: 1100, protein_g: 100, steps: 8000 }, false, false, at(60, "female")).kcal).toBe(1200);
    expect(clampTargets(low, { kcal: 1100, protein_g: 100, steps: 8000 }, false, false, at(60)).kcal).toBe(1500);
  });
});

describe("body fat estimate", () => {
  it("matches the worked example and rejects impossible input", () => {
    const man = { height_cm: 180, sex: "male" as const };
    const woman = { height_cm: 165, sex: "female" as const };
    expect(bodyFatPct({ waist_cm: 90, neck_cm: 38 }, man)).toBe(19.8);
    expect(bodyFatPct({ waist_cm: null, neck_cm: 38 }, man)).toBeNull();
    expect(bodyFatPct({ waist_cm: 37, neck_cm: 38 }, man)).toBeNull();
    expect(bodyFatPct({ waist_cm: 75, neck_cm: 33, hip_cm: 98 }, woman)).toBe(28.4);
    // Without hips, a height or a sex there is no estimate, rather than a wrong one.
    expect(bodyFatPct({ waist_cm: 75, neck_cm: 33 }, woman)).toBeNull();
    expect(bodyFatPct({ waist_cm: 90, neck_cm: 38 }, { height_cm: null, sex: "male" })).toBeNull();
    expect(bodyFatPct({ waist_cm: 90, neck_cm: 38 }, { height_cm: 180, sex: null })).toBeNull();
  });
});

describe("weekly calorie budget", () => {
  const day = (eaten: number | null) => ({ target_kcal: 1900, eaten_kcal: eaten });
  it("spreads an over across the days left", () => {
    expect(carriedKcal([day(2500)])).toBe(-600);
    expect(suggestedToday(1900, [day(2500)], 3)).toBe(1700);
  });
  it("ignores a day with nothing logged or only partly logged", () => {
    expect(carriedKcal([day(null), day(0), day(120), day(1000)])).toBe(0);
    expect(suggestedToday(1900, [day(120), day(120), day(120)], 2)).toBe(1900);
  });
  it("counts spare calories only from a fully logged day, and raises today by at most 200", () => {
    expect(carriedKcal([day(1600)])).toBe(300);
    expect(suggestedToday(1900, [day(1600)], 3)).toBe(2000);
    expect(suggestedToday(1900, [day(1400), day(1400), day(1400)], 1)).toBe(2100);
  });
  it("never goes below the floor", () => {
    expect(suggestedToday(1900, [day(4000), day(4000)], 1)).toBe(1500);
    // The note's case: 1,500 over with three days left would be 1,400 a day without the floor.
    expect(suggestedToday(1900, [day(3400)], 3)).toBe(1500);
  });
});

describe("edge cases in the rules", () => {
  const facts: CloseFacts = {
    date: "2026-12-18",
    today: "2026-12-17",
    weight_kg: 80,
    protein_g: 150,
    protein_target: 150,
    checklist_ticks: 6,
    floors_this_week: 0,
    has_plan: true,
    sets_done: 20,
    sets_planned: 20,
  };
  it("refuses to close a day that has not happened", () => {
    expect(closeOptions(facts, DEFAULT_RULES).every((o) => /not happened/.test(o.blocked_by ?? ""))).toBe(true);
  });
  it("accepts only real calendar dates", () => {
    expect(validDate("2026-12-17")).toBe(true);
    expect(validDate("2026-02-31")).toBe(false);
    expect(validDate("2026-13-01")).toBe(false);
    expect(validDate("2026-1-1")).toBe(false);
    expect(validDate(20261210)).toBe(false);
  });
  it("lets calories return to the deficit in one step after a maintenance week", () => {
    const maintenance = { kcal: 2500, protein_g: 150, steps: 8000 };
    const proposed = { kcal: 1900, protein_g: 150, steps: 8000 };
    expect(clampTargets(maintenance, proposed, false, true).kcal).toBe(1900);
    expect(clampTargets(maintenance, proposed, false, false).kcal).toBe(2300);
    expect(clampTargets(maintenance, { ...proposed, kcal: 900 }, false, true).kcal).toBe(1500);
  });
  it("tells the coach practice and still-open days are not misses", () => {
    const start = "2026-12-10";
    expect(describeDay("2026-12-08", null, "2026-12-17", start)).toBe("practice");
    expect(describeDay("2026-12-16", null, "2026-12-17", start)).toBe("late");
    expect(describeDay("2026-12-15", null, "2026-12-17", start)).toBe("miss");
    expect(describeDay("2026-12-15", "light", "2026-12-17", start)).toBe("light");
    expect(describeDay("2026-12-15", "off", "2026-12-17", start)).toBe("off");
  });
});

describe("maintenance", () => {
  const cutting = { start: "2026-12-10", maintenance_from: null, maintenance_hold_kg: null };
  const holding = { start: "2026-12-10", maintenance_from: "2027-04-27", maintenance_hold_kg: 62.4 };

  it("is its own phase from the day it begins, and never before the program starts", () => {
    expect(programPhase("2027-04-26", "2026-12-10", "2027-04-27")).toBe("active");
    expect(programPhase("2027-04-27", "2026-12-10", "2027-04-27")).toBe("maintenance");
    expect(programPhase("2026-12-08", "2026-12-10", "2026-12-07")).toBe("practice");
    expect(programPhase("2027-04-27", "2026-12-10", null)).toBe("active");
  });
  it("holds a band of one kilogram either side of the weight it began at", () => {
    expect(maintenanceState(cutting, "2027-04-27", 62, DEFAULT_GOAL)).toBeNull();
    expect(maintenanceState(holding, "2027-04-26", 62, DEFAULT_GOAL)).toBeNull();
    const state = maintenanceState(holding, "2027-05-08", 62.9, DEFAULT_GOAL)!;
    expect([state.low_kg, state.high_kg, state.position]).toEqual([61.4, 63.4, "inside"]);
    expect(maintenanceState(holding, "2027-05-08", 63.4, DEFAULT_GOAL)!.position).toBe("inside");
    expect(maintenanceState(holding, "2027-05-08", 63.5, DEFAULT_GOAL)!.position).toBe("above");
    expect(maintenanceState(holding, "2027-05-08", 61.3, DEFAULT_GOAL)!.position).toBe("below");
    expect(maintenanceState(holding, "2027-05-08", null, DEFAULT_GOAL)!.position).toBe("unknown");
  });
  const GOAL = { ...DEFAULT_GOAL, weight_kg: 75, weekly_loss_kg: 0.5 };
  it("says the goal is reached only on enough weigh-ins, and only while still losing weight", () => {
    expect(goalReached(cutting, "2027-04-08", 75, 4, GOAL)).toBe(true);
    expect(goalReached(cutting, "2027-04-08", 75.1, 7, GOAL)).toBe(false);
    expect(goalReached(cutting, "2027-04-08", 74, 3, GOAL)).toBe(false);
    expect(goalReached(cutting, "2026-12-08", 74, 7, GOAL)).toBe(false);
    expect(goalReached(holding, "2027-05-08", 74, 7, GOAL)).toBe(false);
  });
  it("estimates first maintenance calories from bodyweight, inside sane limits", () => {
    expect(maintenanceKcal(72)).toBe(2250);
    expect(maintenanceKcal(40)).toBe(1800);
    expect(maintenanceKcal(150)).toBe(3200);
  });
  it("tells the coach the person is holding a band, not losing weight", () => {
    const text = profileText(DEFAULT_PROFILE, GOAL, { low_kg: 61.4, high_kg: 63.4 });
    expect(text).toMatch(/between 61.4 kg and 63.4 kg/);
    expect(text).not.toMatch(/losing about/);
    expect(profileText(DEFAULT_PROFILE, GOAL)).toMatch(/roughly 75 kg, losing about 0.5 kg a week/);
    // With nothing filled in, the coach is told nothing rather than something made up.
    expect(profileText(DEFAULT_PROFILE, DEFAULT_GOAL)).toBe("");
  });
  it("keeps maintenance fields when an older stored program has none", () => {
    expect(Config.empty().get("program", "2027-01-08")).toEqual({ start: "9999-12-31", maintenance_from: null, maintenance_hold_kg: null });
  });
});

describe("workout history", () => {
  const set = (weight_kg: number | null, reps: number | null, seconds: number | null = null) => ({ weight_kg, reps, seconds });
  const workouts: HistoryWorkout[] = [
    { id: "hevy:a", date: "2025-06-01", title: "Push", source: "hevy", exercises: [{ name: "Bench Press", sets: [set(60, 8), set(70, 5), set(70, 4)] }, { name: "Plank", sets: [set(null, null, 60)] }] },
    { id: "hevy:b", date: "2025-06-08", title: "Push", source: "hevy", exercises: [{ name: "bench  press", sets: [set(72.5, 5)] }, { name: "Push Up", sets: [set(null, 20), set(null, 24)] }] },
    { id: "app:2026-12-11", date: "2026-12-11", title: "Home", source: "app", exercises: [{ name: "Push Up", sets: [set(null, 15)] }, { name: "Plank", sets: [set(null, null, 90)] }] },
  ];
  it("picks the heaviest set, then the most reps, then the longest hold", () => {
    expect(bestSet([set(60, 8), set(70, 5), set(70, 4)])).toEqual(set(70, 5));
    expect(bestSet([set(null, 20), set(null, 24)])).toEqual(set(null, 24));
    expect(bestSet([set(null, null, 45), set(null, null, 60)])).toEqual(set(null, null, 60));
    expect(bestSet([])).toBeNull();
  });
  it("follows one exercise across both sources, whatever the capitals and spacing", () => {
    const bench = exerciseSeries(workouts, "Bench Press");
    expect(bench.measure).toBe("weight_kg");
    expect(bench.points.map((p) => [p.date, p.weight_kg, p.sets])).toEqual([["2025-06-01", 70, 3], ["2025-06-08", 72.5, 1]]);
    expect(bench.points[0].volume_kg).toBe(60 * 8 + 70 * 5 + 70 * 4);
  });
  it("charts unloaded exercises by reps and holds by time", () => {
    const pushUp = exerciseSeries(workouts, "push up");
    expect([pushUp.measure, pushUp.points.map((p) => p.reps)]).toEqual(["reps", [24, 15]]);
    const plank = exerciseSeries(workouts, "Plank");
    expect([plank.measure, plank.points.map((p) => p.seconds)]).toEqual(["seconds", [60, 90]]);
    expect(exerciseSeries(workouts, "Deadlift").points).toEqual([]);
  });
});

describe("the targets a review starts from", () => {
  const row = (effective_from: string, kcal: number) => ({ effective_from, kcal, protein_g: 150, steps: 8000 });
  it("uses a change that starts tomorrow, not only what is in force today", () => {
    // Saturday 12 Dec: 1,900 in force, 2,250 set by hand from Sunday.
    const rows = [row("2026-12-07", 1900), row("2026-12-13", 2250)];
    expect(currentTargets(rows, "2026-12-14").kcal).toBe(2250);
  });
  it("uses a change the person made on the Sunday itself, which starts on the very Monday the review sets", () => {
    // Sunday 13 Dec: maintenance started, or targets set by hand, writes the row for Monday 14 Dec.
    expect(currentTargets([row("2026-12-07", 1900), { ...row("2026-12-14", 2600), source: "maintenance" }], "2026-12-14").kcal).toBe(2600);
    expect(currentTargets([row("2026-12-07", 1900), { ...row("2026-12-14", 2000), source: "hand" }], "2026-12-14").kcal).toBe(2000);
  });
  it("still ignores its own earlier row for that Monday, and one from before sources were recorded", () => {
    expect(currentTargets([row("2026-12-07", 1900), { ...row("2026-12-14", 1600), source: "review" }], "2026-12-14").kcal).toBe(1900);
    expect(currentTargets([row("2026-12-07", 1900), { ...row("2026-12-14", 1600), source: null }], "2026-12-14").kcal).toBe(1900);
  });
  it("ignores the row an earlier run of the same review wrote for next Monday", () => {
    const rows = [row("2026-12-14", 1600), row("2026-12-07", 1900)];
    expect(currentTargets(rows, "2026-12-14").kcal).toBe(1900);
  });
  it("falls back to the earliest row, then to the defaults", () => {
    expect(currentTargets([row("2026-12-14", 1700)], "2026-12-14").kcal).toBe(1700);
    expect(currentTargets([], "2026-12-14").kcal).toBe(2000);
  });
});

describe("the PIN on the partner page", () => {
  it("compares text exactly, whatever the lengths", () => {
    expect(sameText("482913", "482913")).toBe(true);
    expect(sameText("482913", "482914")).toBe(false);
    expect(sameText("4829", "482913")).toBe(false);
    expect(sameText("", "")).toBe(true);
  });
  it("gives a pass that changes with the PIN and with the link, and shows neither", async () => {
    const pass = await passValue("link-secret", "482913");
    expect(pass).toMatch(/^[0-9a-f]{64}$/);
    expect(pass).toBe(await passValue("link-secret", "482913"));
    expect(pass).not.toBe(await passValue("link-secret", "482914"));
    expect(pass).not.toBe(await passValue("other-link", "482913"));
    expect(pass).not.toContain("482913");
  });
  it("finds its cookie among others", () => {
    expect(readCookie("a=1; fit_view=abc; b=2", "fit_view")).toBe("abc");
    expect(readCookie("a=1", "fit_view")).toBeNull();
    expect(readCookie(undefined, "fit_view")).toBeNull();
  });
  it("locks after five wrong guesses", () => {
    expect([0, 4, 5, 9].map(guessesLeft)).toEqual([5, 1, 0, 0]);
  });
  it("hides the box when locked and never echoes what was typed as markup", () => {
    expect(renderPinPage(null, false)).toContain('name="pin"');
    expect(renderPinPage("Too many", true)).not.toContain('name="pin"');
    expect(renderPinPage("<b>x</b>", false)).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("personal records", () => {
  const set = (weight_kg: number | null, reps: number | null, seconds: number | null = null) => ({ weight_kg, reps, seconds });
  const workout = (id: string, date: string, name: string, sets: ReturnType<typeof set>[], source: HistoryWorkout["source"] = "hevy"): HistoryWorkout => ({ id, date, title: "W", source, exercises: [{ name, sets }] });
  it("needs more weight, or more reps at the same weight, and never compares different kinds", () => {
    expect(beats(set(72.5, 5), set(70, 8))).toBe(true);
    expect(beats(set(70, 9), set(70, 8))).toBe(true);
    expect(beats(set(70, 8), set(70, 8))).toBe(false);
    expect(beats(set(null, 25), set(null, 24))).toBe(true);
    expect(beats(set(null, null, 90), set(null, null, 60))).toBe(true);
    expect(beats(set(null, 25), set(20, 5))).toBe(false);
    // A longer yoga class or run is not a record.
    expect(beats(set(null, null, 3300), set(null, null, 1740))).toBe(false);
  });
  it("does not call the first time a record, nor a session that only matches the best", () => {
    const events = recordEvents([
      workout("a", "2025-01-01", "Bench Press", [set(60, 8)]),
      workout("b", "2025-01-08", "bench press", [set(60, 8)]),
      workout("c", "2025-01-15", "Bench Press", [set(62.5, 6), set(60, 8)]),
      workout("d", "2026-12-11", "Bench Press", [set(62.5, 7)], "app"),
    ]);
    expect(events.map((e) => [e.workout_id, e.set.weight_kg, e.set.reps, e.previous.weight_kg])).toEqual([["c", 62.5, 6, 60], ["d", 62.5, 7, 62.5]]);
  });
  it("keeps a separate best for bodyweight, loaded and timed sets of one exercise", () => {
    const events = recordEvents([
      workout("a", "2026-12-11", "Pull Up", [set(null, 8)], "app"),
      workout("b", "2026-12-18", "Pull Up", [set(5, 5)], "app"),
      workout("c", "2026-12-25", "Pull Up", [set(10, 5), set(null, 12)], "app"),
      workout("d", "2027-01-01", "Pull Up", [set(null, null)], "app"),
      workout("e", "2027-01-08", "Pull Up", [set(15, 6)], "app"),
    ]);
    // Adding weight for the first time sets the loaded mark; 10 kg then beats it, 12 reps beats 8, 15 kg beats 10.
    expect(events.map((e) => [e.workout_id, e.set.weight_kg, e.set.reps])).toEqual([["c", 10, 5], ["c", null, 12], ["e", 15, 6]]);
  });
  it("is not blocked by a long session logged under the same name as a hold", () => {
    const events = recordEvents([
      workout("a", "2025-01-01", "Plank", [set(null, null, 60)]),
      workout("b", "2025-01-02", "Plank", [set(null, null, 1200)]),
      workout("c", "2025-01-03", "Plank", [set(null, null, 90)]),
    ]);
    expect(events.map((e) => [e.workout_id, e.set.seconds])).toEqual([["c", 90]]);
  });
  it("ignores sessions from the watch", () => {
    expect(recordEvents([workout("a", "2025-01-01", "Run", [set(null, null, 600)], "watch"), workout("b", "2025-01-02", "Run", [set(null, null, 900)], "watch")])).toEqual([]);
  });
});

describe("activities from the watch", () => {
  const now = Date.parse("2026-12-12T12:00:00Z");
  const dateOf = (at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(at);
  const run = { id: "abc", type: "running", started_at: "2026-12-11T20:00:00Z", ended_at: "2026-12-11T20:32:00Z", distance_m: 5012.4 };
  it("dates a session by their timezone and names it when the watch did not", () => {
    expect(cleanActivity(run, now, dateOf)).toMatchObject({ date: "2026-12-12", title: "Run", minutes: 32, distance_m: 5012 });
    expect(cleanActivity({ ...run, title: " Evening run ", type: "rowing_machine" }, now, dateOf)).toMatchObject({ title: "Evening run" });
    expect(cleanActivity({ ...run, type: "rowing_machine" }, now, dateOf)!.title).toBe("Rowing machine");
  });
  it("refuses accidental starts, a watch left running, the future and anything malformed", () => {
    expect(cleanActivity({ ...run, ended_at: "2026-12-11T20:02:00Z" }, now, dateOf)).toBeNull();
    expect(cleanActivity({ ...run, ended_at: "2026-12-13T21:00:00Z" }, now, dateOf)).toBeNull();
    expect(cleanActivity({ ...run, started_at: "2026-12-13T20:00:00Z", ended_at: "2026-12-13T20:30:00Z" }, now, dateOf)).toBeNull();
    expect(cleanActivity({ ...run, type: "Run; DROP" }, now, dateOf)).toBeNull();
    expect(cleanActivity({ ...run, id: 7 }, now, dateOf)).toBeNull();
    expect(cleanActivity({ ...run, distance_m: -5 }, now, dateOf)!.distance_m).toBeNull();
  });
  it("ticks the matching planned item, once, and never a warm-up or a lift", () => {
    const plan = [{ name: "Warm-up: easy jog", sets: 1 }, { name: "Back squat", sets: 3 }, { name: "Easy run", sets: 1 }, { name: "20-minute walk", sets: 1 }];
    expect(matchPlanned("running", plan, new Set())).toBe(2);
    expect(matchPlanned("running", plan, new Set([2]))).toBeNull();
    expect(matchPlanned("walking", plan, new Set())).toBe(3);
    expect(matchPlanned("tennis", plan, new Set())).toBeNull();
    expect(matchPlanned("strength_training", plan, new Set())).toBeNull();
  });
  it("never mistakes a strength move for the run or walk it shares a word with", () => {
    const strength = [
      { name: "Walking lunges", sets: 3 },
      { name: "Farmer's walk", sets: 3 },
      { name: "Bear walk", sets: 1 },
      { name: "Tempo squat", sets: 3 },
      { name: "Hamstring stretch", sets: 1 },
      { name: "Walking lunges", sets: 1 },
    ];
    for (const type of ["walking", "hiking", "running", "yoga"]) expect(matchPlanned(type, strength, new Set())).toBeNull();
    expect(matchPlanned("walking", [{ name: "Walk", sets: 2 }], new Set())).toBeNull();
  });
});

describe("the weekly card", () => {
  const set = (weight_kg: number | null, reps: number | null, seconds: number | null = null, distance_m: number | null = null) => ({ weight_kg, reps, seconds, distance_m });
  const workouts: HistoryWorkout[] = [
    { id: "hevy:a", date: "2026-11-27", title: "Old", source: "hevy", exercises: [{ name: "Squat", sets: [set(60, 5)] }] },
    { id: "app:2026-12-15", date: "2026-12-15", title: "Heavy A", source: "app", exercises: [{ name: "Squat", sets: [set(62.5, 5), set(62.5, 5)] }] },
    { id: "watch:r", date: "2026-12-16", title: "Run", source: "watch", exercises: [{ name: "Run", sets: [set(null, null, 1800, 5200)] }] },
    { id: "app:2026-12-22", date: "2026-12-22", title: "Next week", source: "app", exercises: [{ name: "Squat", sets: [set(65, 5)] }] },
  ];
  const types = new Map<string, DayType>([["2026-12-14", "full"], ["2026-12-15", "full"], ["2026-12-17", "light"]]);
  const recap = buildRecap({
    monday: "2026-12-14",
    today: "2026-12-20",
    programStart: "2026-12-10",
    types,
    workouts,
    weights: [{ date: "2026-12-09", weight_kg: 95 }, { date: "2026-12-11", weight_kg: 94.6 }, { date: "2026-12-15", weight_kg: 94.2 }, { date: "2026-12-19", weight_kg: 93.8 }],
    streak: 2,
  });
  it("counts only this week's days, training and records", () => {
    expect([recap.kept, recap.missed, recap.practice]).toEqual([3, 2, false]);
    expect([recap.training_days, recap.sessions, recap.sets, recap.volume_kg]).toEqual([2, 1, 2, 625]);
    expect([recap.watch_minutes, recap.watch_km]).toEqual([30, 5.2]);
    expect(recap.records.map((r) => r.set.weight_kg)).toEqual([62.5]);
  });
  it("compares this week's average weight with last week's", () => {
    expect([recap.weight_avg_kg, recap.weight_change_kg]).toEqual([94, -0.8]);
  });
  it("says nothing about kept or missed while the week is all practice", () => {
    const early = buildRecap({ monday: "2026-11-30", today: "2026-12-06", programStart: "2026-12-10", types: new Map(), workouts: [], weights: [], streak: 0 });
    expect([early.practice, early.kept, early.missed, early.weight_change_kg]).toEqual([true, 0, 0, null]);
  });
});

describe("standing at a page door", () => {
  const at = (over: Partial<Parameters<typeof doorState>[0]> = {}) =>
    doorState({ codeOk: true, pinSet: true, openWithoutPin: false, remembered: false, wrongInWindow: 0, ...over });
  it("does not exist for a wrong code, whatever else is true", () => {
    expect(at({ codeOk: false, remembered: true })).toBe("not_found");
    expect(at({ codeOk: false, pinSet: false, openWithoutPin: true })).toBe("not_found");
  });
  it("asks for the PIN, and locks after five wrong ones", () => {
    expect(at()).toBe("needs_pin");
    expect(at({ wrongInWindow: 4 })).toBe("needs_pin");
    expect(at({ wrongInWindow: 5 })).toBe("locked");
  });
  it("lets a remembered phone in, even through a lock", () => {
    expect(at({ remembered: true })).toBe("open");
    expect(at({ remembered: true, wrongInWindow: 9 })).toBe("open");
  });
  it("serves a page with no PIN set only where that is allowed", () => {
    expect(at({ pinSet: false, openWithoutPin: true })).toBe("open");
    expect(at({ pinSet: false, openWithoutPin: false })).toBe("not_found");
  });
});

describe("supplements", () => {
  const list = {
    moments: [
      { key: "night", label: "Before bed", hour: 22, minute: 0 },
      { key: "am", label: "After training", hour: 8, minute: 0 },
    ],
    items: [
      { key: "vitc", name: "Vitamin C", dose: "1 tablet", moments: ["am"], days: [] },
      { key: "zinc", name: "Zinc", dose: "", moments: ["night"], days: [1, 4] },
      { key: "iron", name: "Iron", dose: "1 capsule", moments: ["night", "am"], days: [] },
    ],
  };
  it("lists a day's moments in time order with what is due, honouring days of the week", () => {
    // 2026-12-14 is a Monday, 2026-12-15 a Tuesday.
    const monday = daySupplements(list, "2026-12-14", []);
    expect(monday.moments.map((m) => [m.key, m.items.map((i) => i.key)])).toEqual([["am", ["vitc", "iron"]], ["night", ["zinc", "iron"]]]);
    expect([monday.due, monday.taken]).toEqual([4, 0]);
    expect(daySupplements(list, "2026-12-15", []).moments[1].items.map((i) => i.key)).toEqual(["iron"]);
  });
  it("counts a dose per moment, and a moment as taken only when everything in it is", () => {
    const day = daySupplements(list, "2026-12-14", [{ moment: "am", supplement: "iron" }, { moment: "night", supplement: "zinc" }, { moment: "night", supplement: "iron" }]);
    expect(day.moments.map((m) => m.taken)).toEqual([false, true]);
    expect(day.taken).toBe(3);
  });
  it("tells a skipped dose from one taken and from one not answered", () => {
    const day = daySupplements(list, "2026-12-14", [
      { moment: "night", supplement: "zinc", status: "skipped" },
      { moment: "night", supplement: "iron", status: "taken" },
      { moment: "am", supplement: "vitc" },
    ]);
    const night = day.moments[1];
    expect(night.items.map((i) => [i.key, i.taken, i.skipped])).toEqual([["zinc", false, true], ["iron", true, false]]);
    // Answered, so nothing is left to remind about; but not "taken", because one was skipped.
    expect([night.taken, night.answered]).toEqual([false, true]);
    expect([day.moments[0].taken, day.moments[0].answered]).toEqual([false, false]);
    expect([day.due, day.taken, day.skipped]).toEqual([4, 2, 1]);
    expect(dosesLine(day)).toBe("2 of 4, 1 skipped");
    expect(dosesLine({ due: 5, taken: 5, skipped: 0 })).toBe("5 of 5");
    expect(dosesLine({ due: 0, taken: 0, skipped: 0 })).toBeNull();
  });
  it("leaves out a moment with nothing due", () => {
    expect(daySupplements({ moments: list.moments, items: [list.items[1]] }, "2026-12-15", []).moments).toEqual([]);
  });
  it("cleans a list from Settings and keeps keys stable", () => {
    const cleaned = cleanSupplements({ moments: [{ key: "am", label: " Morning ", hour: 7, minute: 30 }], items: [{ key: "vitc", name: " Vitamin C ", dose: " 1 tablet ", moments: ["am", "am"], days: [0, 1, 2, 3, 4, 5, 6] }] });
    expect(cleaned).toEqual({ moments: [{ key: "am", label: "Morning", hour: 7, minute: 30 }], items: [{ key: "vitc", name: "Vitamin C", dose: "1 tablet", moments: ["am"], days: [] }] });
    const fresh = cleanSupplements({ moments: [{ label: "Noon", hour: 12, minute: 0, key: "noon" }], items: [{ name: "Zinc", moments: ["noon"] }] });
    expect(typeof fresh !== "string" && fresh.items[0].key).toMatch(/^supp_/);
  });
  it("refuses a list that cannot work", () => {
    const moment = { key: "am", label: "Morning", hour: 7, minute: 30 };
    expect(cleanSupplements(null)).toMatch(/Send/);
    expect(cleanSupplements({ moments: [], items: [] })).toMatch(/Between 1 and 8/);
    expect(cleanSupplements({ moments: [{ ...moment, hour: 24 }], items: [] })).toMatch(/valid time/);
    expect(cleanSupplements({ moments: [moment, moment], items: [] })).toMatch(/same key/);
    expect(cleanSupplements({ moments: [moment], items: [{ name: "Zinc", moments: ["nope"] }] })).toMatch(/Pick at least one moment/);
    expect(cleanSupplements({ moments: [moment], items: [{ name: "Zinc", moments: ["am"], days: [7] }] })).toMatch(/0 \(Sunday\) to 6/);
    expect(cleanSupplements({ moments: [moment], items: [{ name: "", moments: ["am"] }] })).toMatch(/needs a name/);
  });
  it("adds up each supplement over a run of days", () => {
    const history = supplementHistory(() => list, "2026-12-14", "2026-12-15", [
      { date: "2026-12-14", moment: "am", supplement: "vitc" },
      { date: "2026-12-14", moment: "night", supplement: "zinc" },
      { date: "2026-12-15", moment: "am", supplement: "iron" },
    ]);
    const by = Object.fromEntries(history.map((h) => [h.key, [h.due, h.taken, h.days.length]]));
    expect(by).toEqual({ vitc: [2, 1, 2], iron: [4, 1, 2], zinc: [1, 1, 1] });
    const skipped = supplementHistory(() => list, "2026-12-14", "2026-12-14", [{ date: "2026-12-14", moment: "night", supplement: "zinc", status: "skipped" }]);
    expect(skipped.find((h) => h.key === "zinc")).toMatchObject({ due: 1, taken: 0, skipped: 1 });
  });
});
