import { describe, expect, it } from "vitest";
import type { Day } from "../src/api";
import { briefPhase } from "../src/briefPhase";
import { guessChecklist, guessHabit, guessSet, guessSkip } from "../src/guess";
import { dataOf, errorOf, loadReducer, type Load } from "../src/load";
import { describeMeasure, describeSet, plot } from "../src/chart";
import { back, closeSettings, openAway, openExercise, openExercises, openSettings, openSettingsSection, openTab, openPlayer, openRoutine, openWorkout, openWorkouts, pageKey, START, tabOf } from "../src/nav";
import { actionReducer, canStart, IDLE, type Action } from "../src/action";
import { CIRCUIT_SECONDS, circuitLeft, circuitState, floorsLeft, minimum, minimumStage, type Minimum } from "../src/minimum";
import { categoryFor, dueOn, fromForm, supplementNudgeItems, laterId, momentPrefix, guessMoment, guessSupplement, momentOccurrences, momentText, readPress } from "../src/supplements";
import { watchLink } from "../src/watchLink";
import { DAYS_AHEAD, EVERY_MINUTES, NUDGE_EVERY_MINUTES, FULL_DAYS, isLoud, LOUD_MINUTES, nudgeId, nudges, nudgeText, quietAhead, quietDay, ringOn, ringTimes, SPARSE_DAYS, SUPPLEMENT_BUDGET, supplementDays, type OpenItem } from "../src/cadence";
import { closeCardOpen, minimumTime } from "../src/fold";
import { notificationData, readTap, REMINDER_LINK, SUPPLEMENT_LINK, TAP } from "../src/links";
import { nextStep } from "../src/next";
import { serial } from "../src/serial";

/** A weighed-in day with a plan and nothing else done. */
const day = (over: Partial<Day> = {}): Day =>
  ({
    date: "2026-12-10",
    weight_kg: 94,
    day_type: null,
    locked: false,
    targets: { kcal: 1900, protein_g: 150, steps: 8000 },
    totals: { kcal: 0, protein_g: 0 },
    checklist: [{ key: "whey_1", label: "Whey", quantity: "1 scoop", protein_g: 24, kcal: 120, done: false }],
    habits: [{ key: "stretching", label: "Stretching", detail: "", done: false, skipped: false }],
    skipped: [],
    brief: { key: "home_a", opening: "", protein_plan: "", focus: "", session: { title: "Heavy A", place: "gym", minutes: 60, exercises: [] } },
    plan: { key: "home_a", is_rest: false, next: { key: "home_a", title: "Heavy A" }, done_count: 0, round: 1, order_length: 8, label: "Block 1, week A", choices: [], ahead: [], days: [1, 2, 4, 6] },
    session_sets: [],
    session_progress: { done: 0, planned: 10, needed_for_full: 8 },
    workout: { status: "planned", started_at: null, finished_at: null, elapsed_seconds: 0 },
    ...over,
  }) as unknown as Day;

describe("loading a screen", () => {
  const loading: Load<number> = { status: "loading" };
  it("goes from loading to ready, and to failed when there is nothing to show", () => {
    expect(loadReducer(loading, { type: "loaded", data: 1 })).toEqual({ status: "ready", data: 1 });
    expect(loadReducer(loading, { type: "failed", error: "offline" })).toEqual({ status: "failed", error: "offline" });
  });
  it("keeps what is on screen when a refresh or a save fails", () => {
    const ready: Load<number> = { status: "ready", data: 1 };
    expect(loadReducer(ready, { type: "started" })).toBe(ready);
    const stale = loadReducer(ready, { type: "failed", error: "offline" });
    expect(stale).toEqual({ status: "stale", data: 1, error: "offline" });
    expect(dataOf(stale)).toBe(1);
    expect(errorOf(stale)).toBe("offline");
    expect(loadReducer(stale, { type: "loaded", data: 2 })).toEqual({ status: "ready", data: 2 });
  });
  it("retries a failed load from loading, and reset drops old data", () => {
    expect(loadReducer({ status: "failed", error: "x" }, { type: "started" })).toEqual({ status: "loading" });
    expect(loadReducer({ status: "ready", data: 1 }, { type: "reset" })).toEqual({ status: "loading" });
  });
  it("starts from what was last seen of the new thing, when there is any", () => {
    expect(loadReducer({ status: "ready", data: 1 }, { type: "reset", data: 7 })).toEqual({ status: "ready", data: 7 });
    expect(loadReducer({ status: "ready", data: 1 }, { type: "reset", data: null })).toEqual({ status: "loading" });
  });
});

describe("navigation", () => {
  it("opens Settings over a tab and returns to that tab", () => {
    const settings = openSettings(openTab("eat"));
    expect(settings).toEqual({ name: "settings", from: "eat" });
    expect(closeSettings(settings)).toEqual({ name: "tabs", tab: "eat" });
  });
  it("gives every page its own key, and one key to all of Settings", () => {
    const keys = [openWorkout(START, "a"), openWorkout(START, "b"), openExercise(START, "Squat", "s"), openExercise(START, "Squat"), openPlayer(START, "2026-12-10", "plan"), openRoutine(START, null), openRoutine(START, "home_a")].map(pageKey);
    expect(new Set(keys).size).toBe(keys.length);
    // Moving between the list and a section must not load the settings again.
    const settings = openSettings(START);
    expect(pageKey(openSettingsSection(settings, "rules"))).toBe(pageKey(settings));
  });
  it("back closes Settings, then goes Home, then leaves the app", () => {
    expect(back(openSettings(openTab("train")))).toEqual({ name: "tabs", tab: "train" });
    expect(back(openTab("train"))).toEqual(START);
    expect(back(START)).toBeNull();
  });
});

describe("today's plan card", () => {
  it("covers every phase", () => {
    const none = day({ brief: null });
    expect(briefPhase(none, false, false)).toBe("hidden");
    expect(briefPhase(none, true, false)).toBe("loading");
    // The session never waits for the scale.
    expect(briefPhase(day({ weight_kg: null }), true, false)).toBe("ready");
    expect(briefPhase(day(), true, true)).toBe("changing");
    expect(briefPhase(day({ locked: true }), true, false)).toBe("final");
    expect(briefPhase(day({ day_type: "full" }), true, false)).toBe("final");
    expect(briefPhase(day(), false, false)).toBe("final");
  });
});

describe("the next thing to do", () => {
  const at = (hour: number) => new Date(2026, 11, 10, hour, 0);
  it("walks the day in order", () => {
    expect(nextStep(day({ weight_kg: null }), at(7))).toMatchObject({ text: "Weigh in", go: "home" });
    expect(nextStep(day({ weight_kg: null }), at(7)).detail).toBe("Then today: Heavy A");
    expect(nextStep(day({ brief: null }), at(7))).toMatchObject({ text: "See your plan", go: "train" });
    expect(nextStep(day(), at(7))).toMatchObject({ text: "Train", go: "train" });
    expect(nextStep(day(), at(14))).toMatchObject({ text: "150g protein", go: "eat" });
    expect(nextStep(day(), at(21))).toMatchObject({ text: "Close the day", go: "home" });
    expect(nextStep(day({ day_type: "light" }), at(22))).toMatchObject({ text: "Day kept", detail: "Light day" });
    // A day off asks for nothing, at any hour, even with no weigh-in.
    for (const hour of [5, 14, 22]) expect(nextStep(day({ day_type: "off", weight_kg: null }), at(hour))).toMatchObject({ text: "Day off", go: "home" });
  });
  it("a rest day asks for the walk, and stops once it is ticked", () => {
    const rest = day({ plan: { ...day().plan, key: "rest", is_rest: true }, session_progress: { done: 0, planned: 1, needed_for_full: 1 } });
    expect(nextStep(rest, at(7))).toMatchObject({ text: "Walk", go: "train" });
    const walked = { ...rest, session_progress: { done: 1, planned: 1, needed_for_full: 1 } } as Day;
    expect(nextStep(walked, at(7)).text).not.toBe("Walk");
  });
  it("keeps pointing at a workout that is in progress, whatever the time", () => {
    const active = day({ workout: { status: "active", started_at: "x", finished_at: null, elapsed_seconds: 60 } });
    expect(nextStep(active, at(15))).toMatchObject({ text: "Keep training", go: "train" });
  });
  it("keeps the headline short enough to fit one line", () => {
    for (const d of [day(), day({ brief: null }), day({ weight_kg: null }), day({ day_type: "full" })]) {
      for (const hour of [7, 14, 21]) expect(nextStep(d, at(hour)).text.length).toBeLessThanOrEqual(14);
    }
  });
});

describe("instant taps", () => {
  it("ticking a checklist item adds its protein and calories, and unticking removes them", () => {
    const on = guessChecklist(day(), "whey_1");
    expect(on.checklist[0].done).toBe(true);
    expect(on.totals).toEqual({ kcal: 120, protein_g: 24 });
    expect(guessChecklist(on, "whey_1").totals).toEqual({ kcal: 0, protein_g: 0 });
    expect(guessChecklist(day(), "missing")).toEqual(day());
  });
  it("ticks a habit and a set", () => {
    expect(guessHabit(day(), "stretching").habits[0].done).toBe(true);
    const one = guessSet(day(), { exercise: 1, set: 0, done: true, reps: 5, weight_kg: 40 });
    expect(one.session_progress.done).toBe(1);
    expect(one.session_sets).toEqual([{ exercise_idx: 1, set_idx: 0, reps: 5, weight_kg: 40 }]);
    expect(guessSet(one, { exercise: 1, set: 0, done: false }).session_progress.done).toBe(0);
  });
});

describe("past training screens", () => {
  const you = openTab("you");
  it("opens the lists over a tab and closes back to it", () => {
    expect(openWorkouts(you)).toEqual({ name: "workouts", from: "you" });
    expect(back(openWorkouts(you))).toEqual(you);
    expect(back(openExercises(you))).toEqual(you);
  });
  it("lets a workout and an exercise open each other and unwinds in order", () => {
    const list = openWorkouts(you);
    const workout = openWorkout(list, "hevy:a");
    const exercise = openExercise(workout, "Bench Press");
    const another = openWorkout(exercise, "hevy:b");
    expect(tabOf(another)).toBe("you");
    expect(back(another)).toEqual(exercise);
    expect(back(exercise)).toEqual(workout);
    expect(back(workout)).toEqual(list);
    expect(back(list)).toEqual(you);
  });
  it("opens a workout straight from a tab and returns to that tab", () => {
    expect(back(openWorkout(you, "app:2026-12-04"))).toEqual(you);
    expect(tabOf(openSettings(openTab("eat")))).toBe("eat");
  });
});

describe("the exercise chart", () => {
  it("spreads the points across the width and puts the best at the top", () => {
    const drawn = plot([60, 70, 65], 200, 100);
    expect(drawn.points).toEqual([{ x: 0, y: 100 }, { x: 100, y: 0 }, { x: 200, y: 50 }]);
    expect([drawn.min, drawn.max]).toEqual([60, 70]);
    expect(drawn.segments).toHaveLength(2);
    expect(drawn.segments[0].length).toBeCloseTo(Math.hypot(100, 100));
    // Each piece is centred on the midpoint of the two points it joins.
    expect(drawn.segments[0].left + drawn.segments[0].length / 2).toBeCloseTo(50);
    expect(drawn.segments[0].top).toBeCloseTo(50);
  });
  it("draws a flat or single-point series on the middle line, and nothing before it is measured", () => {
    expect(plot([50, 50], 200, 100).points.map((p) => p.y)).toEqual([50, 50]);
    expect(plot([50], 200, 100).points).toEqual([{ x: 100, y: 50 }]);
    expect(plot([50, 60], 0, 100).points).toEqual([]);
    expect(plot([], 200, 100).segments).toEqual([]);
  });
  it("describes a set by what was recorded", () => {
    expect(describeSet({ weight_kg: 72.5, reps: 5 })).toBe("72.5 kg × 5");
    expect(describeSet({ weight_kg: null, reps: 24 })).toBe("24 reps");
    expect(describeSet({ weight_kg: null, reps: null, seconds: 90 })).toBe("1:30");
    expect(describeSet({ weight_kg: null, reps: null, seconds: 3600 })).toBe("1 h 0 min");
    expect(describeSet({ weight_kg: null, reps: null, seconds: 900, distance_m: 2500 })).toBe("2.5 km in 15:00");
    expect(describeSet({ weight_kg: null, reps: null })).toBe("Done");
    expect(describeMeasure("seconds", 45)).toBe("45 s");
  });
});

describe("settings pages", () => {
  it("opens a section from the list and backs out one step at a time", () => {
    const list = openSettings(openTab("eat"));
    const page = openSettingsSection(list, "rules");
    expect(page).toEqual({ name: "settings", from: "eat", section: "rules" });
    expect(back(page)).toEqual(list);
    expect(back(list)).toEqual(openTab("eat"));
    expect(closeSettings(page)).toEqual(openTab("eat"));
    expect(tabOf(page)).toBe("eat");
  });
  it("does nothing when Settings is not open", () => {
    expect(openSettingsSection(openTab("home"), "goal")).toEqual(openTab("home"));
  });
});

describe("the minimum day", () => {
  const floor = (allowed: boolean, blocked_by: string | null = null) => [{ type: "floor", allowed, blocked_by }];
  const base = { max_floors_per_week: 2, floor_ticks: 3, standing: { streak: 0, misses_before_today: 0, floors_this_week: 0, started: true } };
  it("stays out of the way on an ordinary morning", () => {
    expect(minimum(day({ ...base, close_options: floor(false) } as Partial<Day>), true, 9).offered).toBe(false);
    expect(minimum(day({ ...base, close_options: floor(false) } as Partial<Day>), true, 19).offered).toBe(true);
    expect(minimum(day({ ...base, standing: { ...base.standing, misses_before_today: 1 }, close_options: floor(false) } as Partial<Day>), true, 9).offered).toBe(true);
  });
  it("is offered on today's open day while a floor is left", () => {
    expect(minimum(day({ ...base, close_options: floor(false, "needs 3") } as Partial<Day>), true).offered).toBe(true);
    expect(minimum(day({ ...base, close_options: floor(true) } as Partial<Day>), false).offered).toBe(false);
    expect(minimum(day({ ...base, day_type: "light", close_options: floor(true) } as Partial<Day>), true).offered).toBe(false);
    expect(minimum(day({ ...base, locked: true, close_options: floor(true) } as Partial<Day>), true).offered).toBe(false);
    expect(minimum(day({ ...base, standing: { ...base.standing, floors_this_week: 2 }, close_options: floor(false) } as Partial<Day>), true).offered).toBe(false);
  });
  it("counts a day closed as a floor among the floors used", () => {
    const left = (over: Partial<Day>) => floorsLeft(day({ ...base, ...over } as Partial<Day>));
    expect([left({}), left({ day_type: "floor" }), left({ day_type: "full" })]).toEqual([2, 1, 2]);
    expect(left({ day_type: "floor", standing: { ...base.standing, floors_this_week: 1 } })).toBe(0);
    // The limit can be lowered in Settings after floors were used.
    expect(left({ day_type: "floor", max_floors_per_week: 1, standing: { ...base.standing, floors_this_week: 1 } })).toBe(0);
    // Practice floors do not use up the allowance.
    expect(left({ day_type: "floor", standing: { ...base.standing, started: false } })).toBe(2);
  });
  it("reports the steps and takes the backend's word on closing", () => {
    const m = minimum(day({ ...base, close_options: floor(false, "An emergency floor needs 3 items.") } as Partial<Day>), true);
    expect([m.weighed, m.ticks, m.ticksNeeded, m.floorsLeft, m.canClose, m.blockedBy]).toEqual([true, 0, 3, 2, false, "An emergency floor needs 3 items."]);
    expect(minimum(day({ ...base, close_options: floor(true) } as Partial<Day>), true).canClose).toBe(true);
  });
  it("counts the circuit down to zero and no further", () => {
    expect(circuitLeft(null, 0)).toBe(CIRCUIT_SECONDS);
    expect(circuitLeft(1_000, 61_000)).toBe(CIRCUIT_SECONDS - 60);
    expect(circuitLeft(0, 99_999_999)).toBe(0);
  });
});

describe("a button's action", () => {
  const running: Action = { status: "running", key: "2026-12-07" };
  it("runs one at a time: a second press while running changes nothing", () => {
    expect(actionReducer(IDLE, { type: "started", key: "a" })).toEqual({ status: "running", key: "a" });
    expect(actionReducer(running, { type: "started", key: "other" })).toBe(running);
    expect([canStart(IDLE), canStart(running), canStart({ status: "failed", error: "x" })]).toEqual([true, false, true]);
  });
  it("returns to idle when done, and keeps the reason when it fails until cleared or retried", () => {
    expect(actionReducer(running, { type: "done" })).toEqual(IDLE);
    const failed = actionReducer(running, { type: "failed", error: "No connection" });
    expect(failed).toEqual({ status: "failed", error: "No connection" });
    expect(actionReducer(failed, { type: "done" })).toBe(failed);
    expect(actionReducer(failed, { type: "cleared" })).toEqual(IDLE);
    expect(actionReducer(failed, { type: "started", key: "" })).toEqual({ status: "running", key: "" });
    expect(actionReducer(running, { type: "cleared" })).toBe(running);
  });
});

describe("the link to the watch", () => {
  it("asks for sleep and steps before workouts, and is connected only with both", () => {
    expect(watchLink("unsupported", "connected")).toBe("unsupported");
    expect(watchLink("needs_permission", "connected")).toBe("needs_basics");
    expect(watchLink("connected", "needs_permission")).toBe("needs_workouts");
    expect(watchLink("connected", "unsupported")).toBe("needs_workouts");
    expect(watchLink("connected", "connected")).toBe("connected");
  });
});

describe("the stages of the minimum day", () => {
  const m = (over: Partial<Minimum> = {}): Minimum => ({ offered: true, weighed: true, ticks: 3, ticksNeeded: 3, floorsLeft: 2, canClose: true, blockedBy: null, ...over });
  it("walks weigh-in, protein, circuit, then ready", () => {
    expect(minimumStage(m({ offered: false }), "done")).toBe("hidden");
    expect(minimumStage(m({ weighed: false, ticks: 0 }), "idle")).toBe("weigh_in");
    expect(minimumStage(m({ ticks: 2 }), "done")).toBe("protein");
    expect(minimumStage(m(), "idle")).toBe("circuit");
    expect(minimumStage(m(), "running")).toBe("circuit");
    expect(minimumStage(m(), "done")).toBe("ready");
  });
  it("is blocked, not ready, when the backend still refuses the floor", () => {
    expect(minimumStage(m({ canClose: false, blockedBy: "That day has not happened yet." }), "done")).toBe("blocked");
  });
  it("knows whether the circuit is idle, running or done", () => {
    expect(circuitState(null, 5)).toBe("idle");
    expect(circuitState(0, 1000)).toBe("running");
    expect(circuitState(0, CIRCUIT_SECONDS * 1000)).toBe("done");
  });
});

describe("supplement reminders", () => {
  const list = {
    moments: [
      { key: "am", label: "After training", hour: 8, minute: 0 },
      { key: "night", label: "Before bed", hour: 22, minute: 30 },
    ],
    items: [
      { key: "vitc", name: "Vitamin C", dose: "1 tablet", moments: ["am"], days: [] },
      { key: "zinc", name: "Zinc", dose: "", moments: ["night"], days: [1, 4] },
      { key: "iron", name: "Iron", dose: "1 capsule", moments: ["night"], days: [] },
    ],
  };
  it("lists what is due on a date, honouring days of the week", () => {
    // 2026-12-07 is a Monday, 2026-12-08 a Tuesday.
    expect(dueOn(list, "2026-12-07").map((m) => [m.key, m.items.map((i) => i.name)])).toEqual([["am", ["Vitamin C"]], ["night", ["Zinc", "Iron"]]]);
    expect(dueOn(list, "2026-12-08").find((m) => m.key === "night")!.items.map((i) => i.name)).toEqual(["Iron"]);
    expect(dueOn({ moments: list.moments, items: [] }, "2026-12-07")).toEqual([]);
  });
  it("rings once on its own at the moment's time, with a stable id", () => {
    const night = momentOccurrences("2026-12-07", { key: "night", hour: 22, minute: 30 });
    expect(night.map((o) => o.id)).toEqual(["2026-12-07:supp:night:0"]);
    expect(night.map((o) => `${o.at.getDate()} ${o.at.getHours()}:${o.at.getMinutes()}`)).toEqual(["7 22:30"]);
  });
  it("says what to take, with the dose where there is one", () => {
    expect(momentText(dueOn(list, "2026-12-07")[1])).toEqual({ title: "Before bed", body: "Zinc, Iron 1 capsule" });
  });
  it("offers Took all, not Taken, when a press would confirm more than one", () => {
    const [one, two] = dueOn(list, "2026-12-07");
    expect([categoryFor(one), categoryFor(two)]).toEqual(["supplements", "supplements_many"]);
  });
  it("reads a press on Taken or Later and ignores everything else", () => {
    const press = (actionIdentifier: string, data: unknown) => ({ actionIdentifier, notification: { request: { identifier: "2026-12-07:supp:am:0", content: { data } } } });
    const data = { kind: "supplement", date: "2026-12-07", moment: "am", label: "After training", body: "Vitamin C 1 tablet", category: "supplements" };
    expect(readPress(press("taken", data))).toEqual({ action: "taken", id: "2026-12-07:supp:am:0", data });
    expect(readPress(press("later", data))?.action).toBe("later");
    expect(readPress(press("expo.modules.notifications.actions.DEFAULT", data))).toBeNull();
    expect(readPress(press("taken", { kind: "other" }))).toBeNull();
    expect(readPress(press("taken", { ...data, date: 7 }))).toBeNull();
    expect(readPress(null)).toBeNull();
    expect(readPress({ data: { dataString: "{}" }, notification: null })).toBeNull();
  });
  const dose = (key: string, name: string) => ({ key, name, dose: "", taken: false, skipped: false });
  const withDay = () =>
    day({
      skipped: [],
      supplements: {
        due: 3,
        taken: 0,
        skipped: 0,
        moments: [
          { key: "am", label: "After training", hour: 8, minute: 0, taken: false, answered: false, items: [dose("vitc", "Vitamin C")] },
          { key: "night", label: "Before bed", hour: 22, minute: 0, taken: false, answered: false, items: [dose("zinc", "Zinc"), dose("iron", "Iron")] },
        ],
      },
    } as Partial<Day>);
  it("shows a tick at once: one supplement, then the whole moment", () => {
    const one = guessSupplement(withDay(), "night", "zinc", "taken");
    expect([one.supplements.taken, one.supplements.moments[1].taken, one.supplements.moments[1].items.map((i) => i.taken)]).toEqual([1, false, [true, false]]);
    const all = guessMoment(one, "night", "taken");
    expect([all.supplements.taken, all.supplements.moments[1].taken, all.supplements.moments[0].taken]).toEqual([2, true, false]);
    expect(guessSupplement(all, "night", "zinc", "none").supplements.moments[1].taken).toBe(false);
  });
  it("shows a skip at once: answered, not taken, and a whole-moment skip leaves what was taken", () => {
    const one = guessSupplement(withDay(), "night", "zinc", "skipped");
    expect([one.supplements.skipped, one.supplements.moments[1].answered, one.supplements.moments[1].taken]).toEqual([1, false, false]);
    const mixed = guessMoment(guessSupplement(withDay(), "night", "iron", "taken"), "night", "skipped");
    expect(mixed.supplements.moments[1].items.map((i) => [i.taken, i.skipped])).toEqual([[false, true], [true, false]]);
    expect([mixed.supplements.moments[1].answered, mixed.supplements.moments[1].taken, mixed.supplements.taken, mixed.supplements.skipped]).toEqual([true, false, 1, 1]);
  });
  it("turns the Settings form into the stored list, or says what is wrong", () => {
    const moments = [{ key: "am", label: " Morning ", time: "7.30" }];
    const items = [{ key: "", name: " Vitamin C ", dose: " 1 tablet ", moments: ["am", "gone"], days: [1] }];
    expect(fromForm(moments, items)).toEqual({ moments: [{ key: "am", label: "Morning", hour: 7, minute: 30 }], items: [{ key: "", name: "Vitamin C", dose: "1 tablet", moments: ["am"], days: [1] }] });
    expect(fromForm([{ key: "am", label: "Morning", time: "25:00" }], items)).toMatch(/time like/);
    expect(fromForm(moments, [{ ...items[0], moments: ["gone"] }])).toMatch(/Pick when/);
    expect(fromForm(moments, [{ ...items[0], name: " " }])).toMatch(/needs a name/);
    expect(fromForm([], [])).toMatch(/at least one moment/);
  });
});

describe("tapping a notification", () => {
  const tap = (go: unknown, actionIdentifier = TAP) => ({ actionIdentifier, notification: { request: { identifier: "2026-12-07:close:0", content: { data: { go } } } } });
  it("leads to the tab and card where the reminder's job is done", () => {
    expect(readTap(tap(REMINDER_LINK.close))).toEqual({ id: "2026-12-07:close:0", at: 0, link: { tab: "home", focus: "close" } });
    expect(readTap(tap(REMINDER_LINK.meal))?.link).toEqual({ tab: "eat", focus: "log" });
    expect(readTap(tap(REMINDER_LINK.sunday))?.link).toEqual({ tab: "progress" });
    expect(readTap(tap(SUPPLEMENT_LINK))?.link).toEqual({ tab: "home", focus: "supplements" });
  });
  it("gives every reminder somewhere to go", () => {
    expect(Object.keys(REMINDER_LINK).sort()).toEqual(["check", "close", "meal", "session", "sunday", "wake", "whey", "window"]);
  });
  it("ignores button presses, notifications with no link, and anything malformed", () => {
    expect(readTap(tap(SUPPLEMENT_LINK, "taken"))).toBeNull();
    expect(readTap(tap(undefined))).toBeNull();
    expect(readTap(tap({ tab: "settings" }))).toBeNull();
    expect(readTap(tap({ tab: "home", focus: "nope" }))?.link).toEqual({ tab: "home" });
    expect(readTap(null)).toBeNull();
    expect(readTap({ actionIdentifier: TAP, notification: { request: { content: { data: null } } } })).toBeNull();
  });
});

describe("what is folded away on Home", () => {
  const options = (allowed: boolean) => [{ type: "full", allowed, blocked_by: null }, { type: "floor", allowed: false, blocked_by: "x" }];
  const standing = (misses: number) => ({ streak: 0, misses_before_today: misses, floors_this_week: 0, started: true });
  it("folds the close card on a fresh morning and opens it when there is something to do or see", () => {
    const fresh = day({ close_options: options(false), reopened_note: null } as Partial<Day>);
    expect(closeCardOpen(fresh, true, 9)).toBe(false);
    expect(closeCardOpen(fresh, true, 18)).toBe(true);
    expect(closeCardOpen(fresh, false, 9)).toBe(true);
    expect(closeCardOpen(day({ close_options: options(true), reopened_note: null } as Partial<Day>), true, 9)).toBe(true);
    expect(closeCardOpen(day({ close_options: options(false), day_type: "light" } as Partial<Day>), true, 9)).toBe(true);
    expect(closeCardOpen(day({ close_options: options(false), reopened_note: "Reopened." } as Partial<Day>), true, 9)).toBe(true);
    expect(closeCardOpen(day({ close_options: options(false), locked: true } as Partial<Day>), true, 9)).toBe(true);
  });
  it("offers the minimum day in the evening, or all day after a miss", () => {
    expect(minimumTime(day({ standing: standing(0) } as Partial<Day>), 9)).toBe(false);
    expect(minimumTime(day({ standing: standing(0) } as Partial<Day>), 18)).toBe(true);
    expect(minimumTime(day({ standing: standing(1) } as Partial<Day>), 9)).toBe(true);
  });
  it("points the Next headline at the card on Home where the step is done", () => {
    expect(nextStep(day({ weight_kg: null }), new Date(2026, 11, 10, 7))).toMatchObject({ go: "home", focus: "weigh_in" });
    expect(nextStep(day(), new Date(2026, 11, 10, 21, 30))).toMatchObject({ go: "home", focus: "close" });
    expect(nextStep(day(), new Date(2026, 11, 10, 7)).focus).toBeUndefined();
  });
});

describe("a notification's data, however it arrives", () => {
  const data = { kind: "supplement", date: "2026-12-07", moment: "am", label: "After training", body: "Vitamin C 1 tablet", category: "supplements", go: SUPPLEMENT_LINK };
  // What a background task is handed for a scheduled notification: the data as JSON text.
  const raw = (actionIdentifier: string) => ({ actionIdentifier, notification: { date: 1765100000000, request: { identifier: "2026-12-07:supp:am:0", content: { title: "After training", dataString: JSON.stringify(data) } } } });
  it("reads a button press when the app was not running", () => {
    expect(readPress(raw("taken"))).toMatchObject({ action: "taken", id: "2026-12-07:supp:am:0", data: { date: "2026-12-07", moment: "am" } });
    expect(readPress(raw("later"))?.action).toBe("later");
  });
  it("reads a tap the same way, and tells two notifications with one id apart by when they were shown", () => {
    expect(readTap(raw(TAP))).toEqual({ id: "2026-12-07:supp:am:0", at: 1765100000000, link: { tab: "home", focus: "supplements" } });
  });
  it("prefers the object, and survives text that is not JSON", () => {
    expect(notificationData({ data: { a: 1 }, dataString: '{"a":2}' })).toEqual({ a: 1 });
    expect(notificationData({ dataString: "not json" })).toBeNull();
    expect(notificationData({ dataString: '"just text"' })).toBeNull();
    expect(notificationData(null)).toBeNull();
  });
  it("gives every Later re-ask its own id under the moment's prefix", () => {
    expect(laterId("2026-12-07", "am", 1)).not.toBe(laterId("2026-12-07", "am", 2));
    expect(laterId("2026-12-07", "am", 1).startsWith(momentPrefix("2026-12-07", "am"))).toBe(true);
    expect("2026-12-07:supp:am:0".startsWith(momentPrefix("2026-12-07", "am"))).toBe(true);
    expect("2026-12-07:supp:amber:0".startsWith(momentPrefix("2026-12-07", "am"))).toBe(false);
  });
  it("never writes sixty minutes", () => {
    expect(describeSet({ weight_kg: null, reps: null, seconds: 7170 })).toBe("2 h 0 min");
    expect(describeSet({ weight_kg: null, reps: null, seconds: 5400 })).toBe("1 h 30 min");
  });
});

describe("when reminders ring", () => {
  const hhmm = (t: number) => `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
  it("rings at its time, then every 30 minutes, and never after 23:00", () => {
    expect(EVERY_MINUTES).toBe(30);
    expect(ringTimes(21, 30, "full").map(hhmm)).toEqual(["21:30", "22:00", "22:30", "23:00"]);
    expect(ringTimes(22, 45, "full").map(hhmm)).toEqual(["22:45"]);
    expect(ringTimes(6, 45, "full")).toHaveLength(33);
    expect(ringTimes(8, 0, "full").at(-1)).toBe(23 * 60);
  });
  it("still rings once when set later than 23:00, and once only when asked", () => {
    expect(ringTimes(23, 30, "full").map(hhmm)).toEqual(["23:30"]);
    expect(ringTimes(8, 0, "once").map(hhmm)).toEqual(["8:00"]);
  });
  it("sounds the wake-up as an alarm for four hours, then as an ordinary notification", () => {
    const loud = ringTimes(7, 0, "full").filter((t) => isLoud(7, 0, t)).map(hhmm);
    expect([loud[0], loud.at(-1), loud.length]).toEqual(["7:00", "11:00", 9]);
    expect(isLoud(7, 0, 11 * 60 + 30)).toBe(false);
    // It follows the wake time the person sets, not the clock.
    expect(isLoud(8, 0, 12 * 60)).toBe(true);
    expect(isLoud(8, 0, 12 * 60 + 30)).toBe(false);
  });
  it("schedules five days in full and the two after with first rings only", () => {
    expect([0, 4, 5, 6].map(ringOn)).toEqual(["full", "full", "once", "once"]);
  });

  const link = (name: string) => ({ tab: "home", name });
  const item = (label: string, hour: number, minute: number, over: Partial<OpenItem> = {}): OpenItem => ({ label, from: hour * 60 + minute, done: false, link: link(label), ...over });
  // An untouched day at the default times.
  const wake = item("Weigh in", 6, 45, { ownUntil: 6 * 60 + 45 + LOUD_MINUTES });
  const untouched = [wake, item("Whey", 8, 0), item("After training supplements", 8, 0), item("Log your first meal", 12, 0), item("With first meal supplements", 12, 15), item("Protein target", 16, 0), item("Close the day", 21, 30), item("Before bed supplements", 22, 0)];
  it("gathers everything still open into one nudge every two hours, to 23:00", () => {
    expect(NUDGE_EVERY_MINUTES).toBe(120);
    const all = nudges(untouched);
    expect(all.map((n) => hhmm(n.at))).toEqual(["10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00"]);
    // One nudge, however much is open.
    expect(all.at(-1)!.labels).toHaveLength(7);
    expect(nudgeText(all.at(-1)!.labels).title).toBe("7 things still to do");
  });
  it("adds something only after its own reminder has rung, and the wake-up only after its alarm hours", () => {
    const at = (time: string) => nudges(untouched).find((n) => hhmm(n.at) === time)!.labels;
    expect(at("10:00")).toEqual(["Whey", "After training supplements"]);
    expect(at("12:00")).not.toContain("Log your first meal");
    expect(at("12:00")[0]).toBe("Weigh in");
    expect(at("14:00")).toContain("Log your first meal");
    expect(at("14:00")).toContain("With first meal supplements");
  });
  it("makes a sound only when something new has joined the list", () => {
    const quiet = Object.fromEntries(nudges(untouched).map((n) => [hhmm(n.at), n.quiet]));
    // 12:00 adds the weigh-in, 14:00 the meal, 16:00 nothing new, 18:00 the protein check.
    expect(quiet).toEqual({ "10:00": false, "12:00": false, "14:00": false, "16:00": true, "18:00": false, "20:00": true, "22:00": false });
    // Finishing something does not make the next one ring.
    const fewer = untouched.map((i) => (i.label === "Whey" ? { ...i, done: true } : i));
    expect(nudges(fewer).find((n) => hhmm(n.at) === "16:00")!.quiet).toBe(true);
  });
  it("drops what is done, and stops altogether when nothing is left", () => {
    const done = untouched.map((i) => ({ ...i, done: i.label !== "Close the day" }));
    expect(nudges(done).map((n) => hhmm(n.at))).toEqual(["22:00"]);
    expect(nudges(done)[0].labels).toEqual(["Close the day"]);
    expect(nudgeText(["Close the day"])).toEqual({ title: "Still to do", body: "Close the day" });
    expect(nudges(untouched.map((i) => ({ ...i, done: true })))).toEqual([]);
  });
  it("leads to the first thing on its list when tapped, and has an id per slot", () => {
    expect(nudges(untouched)[0].link).toEqual(link("Whey"));
    expect(nudgeId("2026-12-07", 8 * 60 + 30)).toBe("2026-12-07:open:0830");
  });
  it("stays well under Android's limit of about 500 alarms", () => {
    // A full day: the loud wake-up, one ring for each of the six other daily reminders (training at a set time included), and the nudges.
    const loudWake = ringTimes(7, 0, "full").filter((t) => isLoud(7, 0, t)).length;
    const fullDay = loudWake + 6 + nudges(untouched).length;
    const sundayExtra = 1 + 26;
    const anchors = FULL_DAYS * fullDay + sundayExtra + (DAYS_AHEAD - FULL_DAYS) * 7 + SPARSE_DAYS * 2;
    const supplements = 3 * supplementDays(3);
    expect(fullDay).toBe(22);
    expect(supplementDays(3)).toBe(7);
    expect(8 * supplementDays(8)).toBeLessThanOrEqual(SUPPLEMENT_BUDGET);
    expect(anchors + supplements).toBeLessThan(350);
  });
});

describe("a day off", () => {
  it("is the only kind of day that quiets its reminders", () => {
    expect(quietDay(day({ day_type: "off" }))).toBe(true);
    for (const type of ["full", "light", "floor", null] as const) expect(quietDay(day({ day_type: type }))).toBe(false);
    // A day ahead, about which nothing is known yet, rings as usual.
    expect(quietDay(null)).toBe(false);
  });
  it("rings nothing on a day off marked ahead, and only on those", () => {
    const today = day({ date: "2026-12-10", away: { from: "2026-12-09", until: "2027-01-09", days_off: ["2026-12-12", "2026-12-09", "2026-12-10", "2026-12-11"], kept: [], max_days_off_per_month: 4 } });
    expect(quietAhead(today)).toEqual(["2026-12-11", "2026-12-12"]);
    // An older backend sends nothing about being away.
    expect(quietAhead(day({ date: "2026-12-10" }))).toEqual([]);
  });
  it("has one page, which opens from Home and goes straight back there", () => {
    const away = openAway({ name: "tabs", tab: "home" });
    expect(away).toEqual({ name: "settings", from: "home", section: "away", direct: true });
    expect(back(away)).toEqual({ name: "tabs", tab: "home" });
    // Opened from the Settings list, the same page goes back to the list.
    expect(back(openSettingsSection(openSettings({ name: "tabs", tab: "home" }), "away"))).toEqual({ name: "settings", from: "home" });
  });
  it("shows the close card open, where it can be undone", () => {
    expect(closeCardOpen(day({ day_type: "off", status: "off" }), true, 9)).toBe(true);
  });
});

describe("skipping", () => {
  const start = () => day({ skipped: [], habits: [{ key: "stretching", label: "Stretching", detail: "", done: false, skipped: false }] } as Partial<Day>);
  it("records a reminder's job as skipped, and takes it back", () => {
    const skipped = guessSkip(start(), "whey", true);
    expect(skipped.skipped).toEqual(["whey"]);
    expect(guessSkip(skipped, "whey", true).skipped).toEqual(["whey"]);
    expect(guessSkip(skipped, "whey", false).skipped).toEqual([]);
  });
  it("marks a habit skipped, and ticking it replaces the skip", () => {
    const skipped = guessSkip(start(), "habit:stretching", true);
    expect([skipped.habits[0].skipped, skipped.skipped]).toEqual([true, ["habit:stretching"]]);
    const ticked = guessHabit(skipped, "stretching");
    expect([ticked.habits[0].done, ticked.habits[0].skipped, ticked.skipped]).toEqual([true, false, []]);
  });
  it("reads a press on the Skip button of a supplement reminder", () => {
    const data = { kind: "supplement", date: "2026-12-07", moment: "am", label: "After training", body: "Vitamin C", category: "supplements" };
    expect(readPress({ actionIdentifier: "skip", notification: { request: { identifier: "2026-12-07:supp:am:0", content: { data } } } })?.action).toBe("skip");
  });
});

describe("supplements in the still-to-do nudge", () => {
  const moment = (answered: boolean, taken: boolean) => ({ label: "With first meal", hour: 12, minute: 30, answered, taken });
  it("drops a moment once everything in it is skipped, not only once it is all taken", () => {
    // Every dose skipped: answered, not taken. This was listed until 2 Dec 2026.
    expect(supplementNudgeItems([moment(true, false)])).toEqual([{ label: "With first meal supplements", from: 750, done: true }]);
    expect(supplementNudgeItems([moment(true, true)])[0].done).toBe(true);
    expect(supplementNudgeItems([moment(false, false)])[0].done).toBe(false);
  });
  it("leaves a skipped moment out of every nudge", () => {
    const items: OpenItem[] = supplementNudgeItems([moment(true, false)]).map((i) => ({ ...i, link: null }));
    expect(nudges(items)).toEqual([]);
  });
});

describe("rebuilding reminders one at a time", () => {
  it("never runs two at once, and always finishes on the newest input", async () => {
    const order: string[] = [];
    let active = 0;
    let most = 0;
    const run = serial(async (input: string) => {
      active++;
      most = Math.max(most, active);
      await new Promise((done) => setTimeout(done, 5));
      order.push(input);
      active--;
    });
    // A slow first run from the app's launch, then three quick skips.
    await Promise.all([run("launch"), run("skip 1"), run("skip 2"), run("skip 3")]);
    expect(most).toBe(1);
    // The skips in between are dropped; the newest is always the last to run.
    expect(order).toEqual(["launch", "skip 3"]);
  });
  it("keeps going after a run that fails", async () => {
    const seen: number[] = [];
    const run = serial(async (n: number) => {
      seen.push(n);
      if (n === 1) throw new Error("no connection");
    });
    await Promise.all([run(1), run(2)]);
    await run(3);
    expect(seen).toEqual([1, 2, 3]);
  });
});

describe("the workout screen", () => {
  it("opens over the tab it was started from and minimises back to it", async () => {
    const { openPlayer, openRoutine } = await import("../src/nav");
    const train = openTab("train");
    const player = openPlayer(train, "2026-12-15", "plan");
    expect(tabOf(player)).toBe("train");
    expect(back(player)).toEqual(train);
    // Opening it again from itself changes nothing.
    expect(openPlayer(player, "2026-12-15", "plan")).toBe(player);
    expect(back(openRoutine(train, null))).toEqual(train);
  });

  it("guesses a change the way the backend makes it: logged sets stay with their exercise", async () => {
    const { guessOp } = await import("../src/workoutGuess");
    const ex = (name: string) => ({ name, sets: 2, target: "8-12 reps", note: "", rest_seconds: 60, id: null, kind: "reps" as const, info: null });
    const set = (exercise_idx: number, set_idx: number) => ({ exercise_idx, set_idx, exercise_name: "", exercise_id: null, set_type: "normal" as const, reps: 8, weight_kg: null, seconds: null, distance_m: null, took_seconds: null });
    const w = {
      id: "plan", date: "2026-12-15", title: "", place: "home" as const, is_plan: true, routine_key: null, routine_title: null, changed_from_routine: false,
      status: "active" as const, locked: false, started_at: null, finished_at: null, elapsed_seconds: 0,
      exercises: [ex("A"), ex("B"), ex("C")], sets: [set(0, 0), set(2, 1)], previous: [null, null, null], aims: [null, null, null],
      progress: { done: 2, planned: 6, needed_for_full: 5 },
    };
    const moved = guessOp(w, { op: "move_exercise", exercise: 2, to: 0 });
    expect(moved.exercises.map((e) => e.name)).toEqual(["C", "A", "B"]);
    expect(moved.sets.map((s) => `${moved.exercises[s.exercise_idx].name}#${s.set_idx}`).sort()).toEqual(["A#0", "C#1"]);
    const removed = guessOp(w, { op: "remove_exercise", exercise: 0 });
    expect(removed.sets).toEqual([{ ...set(1, 1) }]);
    const ticked = guessOp(w, { op: "set", exercise: 1, set: 0, done: true, reps: 10 });
    expect(ticked.progress?.done).toBe(3);
  });
});
