// What the person has to train with right now: the stand-ins as units, and the switch,
// the plan and the days ahead through the routes against a real local database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { BriefContext } from "../src/brief";
import { workingSetCount } from "../src/brief";
import { Config, DEFAULT_GOAL, DEFAULT_PROFILE, DEFAULT_TRAINING, profileText } from "../src/config";
import { EQUIPMENT, exerciseById, missingKit, resolveId, type Equipment } from "../src/library";
import { sessionAt } from "../src/plan";
import { fitExercise, fitExercises, SWAPS } from "../src/swaps";
import { at, evidence, startBackend, type Backend } from "./backend";

// The coach is never called: this stands in for it and keeps what it was given.
const coach = vi.hoisted(() => ({ notes: [] as unknown[] }));
vi.mock("../src/brief", async (original) => ({
  ...(await original<typeof import("../src/brief")>()),
  writeNote: async (_: unknown, ctx: unknown) => {
    coach.notes.push(ctx);
    return { opening: "Up.", focus: "Train.", protein_plan: "Eggs." };
  },
}));

const needs = (e: { name: string; id?: string | null }, has: Equipment[]) => missingKit(exerciseById(resolveId(e.name, e.id)), has);
const planned = DEFAULT_TRAINING.sessions.filter((s) => DEFAULT_TRAINING.order.includes(s.key) || s.key === "rest");

describe("stand-ins for what the person does not have", () => {
  it("leaves every session in the plan doable with no equipment at all, in every block", () => {
    for (const s of planned) {
      for (const block of [1, 2, 3, 4]) {
        const before = sessionAt(s, block).exercises;
        const fitted = fitExercises(before, []);
        expect(fitted.filter((e) => needs(e, []).length).map((e) => `${s.title}: ${e.name}`)).toEqual([]);
        // Same number of exercises, sets and rests, so a full day asks for what it did.
        expect(fitted.map((e) => [e.sets, e.rest_seconds])).toEqual(before.map((e) => [e.sets, e.rest_seconds]));
        expect(workingSetCount(fitted)).toBe(workingSetCount(before));
      }
    }
  });

  it("names real library exercises, and ends every list with one that needs nothing", () => {
    for (const [id, list] of Object.entries(SWAPS)) {
      expect(exerciseById(id), id).not.toBeNull();
      expect(exerciseById(id)!.equipment.length, `${id} needs equipment`).toBeGreaterThan(0);
      for (const s of list) expect(exerciseById(s.id), s.id).not.toBeNull();
      expect(exerciseById(list[list.length - 1].id)!.equipment, `${id} ends free`).toEqual([]);
    }
  });

  it("uses the first stand-in their kit covers, and nothing when the person has what the exercise needs", () => {
    const press = { name: "Dumbbell shoulder press", sets: 3, target: "8-12 reps", rest_seconds: 60, note: "Standing, light dumbbells", add_kg: 1 };
    expect(fitExercise(press, ["dumbbell", "band"])).toBe(press);
    expect(fitExercise(press, null)).toBe(press);
    expect(fitExercise(press, ["band"])).toMatchObject({ name: "Band shoulder press", id: "Shoulder_Press_-_With_Bands", sets: 3, target: "8-12 reps", rest_seconds: 60 });
    const bare = fitExercise(press, []);
    expect(bare).toMatchObject({ name: "Pike push-ups", id: "x_pike_push_up", sets: 3, target: "6-10 reps" });
    expect(bare.note).toBe("Hips high, head towards the floor between your hands. In place of dumbbell shoulder press, for what you have right now");
    // A weight step belongs to the dumbbell version, not the stand-in.
    expect("add_kg" in bare).toBe(false);
  });

  it("leaves an exercise with no stand-in as it is, and one that needs nothing alone", () => {
    const squat = { name: "Back squat", sets: 3, target: "5 reps", rest_seconds: 120, note: "" };
    expect(fitExercise(squat, [])).toBe(squat);
    const plank = { name: "Plank", sets: 2, target: "30 sec", rest_seconds: 45, note: "" };
    expect(fitExercise(plank, [])).toBe(plank);
  });

  it("tells the coach what the person has and until when, in place of their usual equipment", () => {
    const usual = profileText(DEFAULT_PROFILE, DEFAULT_GOAL);
    expect(usual).not.toMatch(/Right now/);
    const bare = profileText(DEFAULT_PROFILE, DEFAULT_GOAL, null, null, { has: [], until: "2027-01-03" });
    expect(bare).toMatch(/Right now, until 2027-01-03, they are away from that equipment and have no equipment at all/);
    expect(bare).toMatch(/never suggest anything that needs other equipment/);
    expect(profileText(DEFAULT_PROFILE, DEFAULT_GOAL, null, null, { has: ["band", "dumbbell"], until: null })).toMatch(/Right now they are away from that equipment and have only a band and dumbbells\./);
  });

  it("is off until switched on, and over after its last day", () => {
    expect(Config.empty().get("kit_now", "2026-12-28")).toEqual({ since: null, until: null, has: [] });
  });
});

let b: Backend;
let on: ReturnType<typeof evidence>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  b = await startBackend({ coach: true });
  on = evidence(b);
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
});
beforeEach(async () => {
  coach.notes.length = 0;
  await b.reset();
});

const MON = "2026-12-28"; // A training day: Push and legs A.
const names = (day: any) => day.brief.session.exercises.map((e: any) => e.name);
const USUAL = ["Warm-up", "Push-ups", "Goblet squat", "Dumbbell floor press", "Dumbbell split squat", "Dumbbell shoulder press", "Plank"];
const BARE = ["Warm-up", "Push-ups", "Bodyweight squat", "Feet-elevated push-ups", "Split squat", "Pike push-ups", "Plank"];
const kit = (body: unknown) => b.send("POST", "/v1/settings/kit-now", body);

describe("saying what the person has right now", () => {
  it("fits today's untouched plan at once, the days ahead until its last day, and goes back when switched off", async () => {
    at(MON, "06:00");
    const before = await b.get(`/v1/day/${MON}`);
    expect(names(before)).toEqual(USUAL);
    expect(before.kit_now).toBeNull();

    const saved = await kit({ on: true, has: [], until: "2027-01-03" });
    expect(saved.status).toBe(200);
    expect(saved.body.kit_now).toEqual({ has: [], until: "2027-01-03" });
    const day = await b.get(`/v1/day/${MON}`);
    expect(names(day)).toEqual(BARE);
    expect(day.kit_now).toEqual({ has: [], until: "2027-01-03", text: "no equipment" });
    // A full day asks for the same number of sets as before.
    expect(day.session_progress).toEqual(before.session_progress);
    // Each stand-in carries its library entry, so its picture and instructions show.
    expect(day.brief.session.exercises[2]).toMatchObject({ id: "Bodyweight_Squat", target: "15-25 reps", sets: before.brief.session.exercises[2].sets });

    const ahead = (date: string) => day.plan.ahead.find((d: any) => d.date === date).exercises.map((e: any) => e.name);
    // Thursday 31 Dec is Pull and hinge A, inside the week; Thursday 7 Jan is after it.
    expect(ahead("2026-12-31")).toEqual(["Warm-up", "Backpack row", "Single-leg Romanian deadlift", "Reverse lunge", "Reverse snow angel", "Prone Y raise", "Dead bug"]);
    expect(ahead("2027-01-07").some((n: string) => /dumbbell/i.test(n))).toBe(true);

    const off = await kit({ on: false });
    expect(off.body.kit_now).toBeNull();
    expect(names(await b.get(`/v1/day/${MON}`))).toEqual(USUAL);
  });

  it("uses what the person says the person has: a band changes fewer exercises than nothing", async () => {
    at(MON, "06:00");
    await b.get(`/v1/day/${MON}`);
    await kit({ on: true, has: ["band", "band", "dumbbell"] });
    expect(names(await b.get(`/v1/day/${MON}`))).toEqual(USUAL);
    expect((await b.get("/v1/settings")).kit_now).toEqual({ has: ["dumbbell", "band"], until: null });
    await kit({ on: true, has: ["band"] });
    expect(names(await b.get(`/v1/day/${MON}`))).toEqual(["Warm-up", "Push-ups", "Band squat", "Feet-elevated push-ups", "Split squat", "Band shoulder press", "Plank"]);
    // Moving the last day while it is on is one request, and it keeps the day it began.
    at("2026-12-29", "06:00");
    expect((await kit({ on: true, has: ["band"], until: "2027-01-10" })).body.kit_now).toEqual({ has: ["band"], until: "2027-01-10" });
    expect((await b.DB.prepare("SELECT body FROM config WHERE key = 'kit_now' ORDER BY effective_from DESC LIMIT 1").first<{ body: string }>())!.body).toContain(`"since":"${MON}"`);
  });

  it("leaves alone a plan the person has started or changed, and fits the next day's when it arrives", async () => {
    at(MON, "06:00");
    await b.get(`/v1/day/${MON}`);
    await b.send("POST", `/v1/day/${MON}/workouts/plan/op`, { op: "set", exercise: 1, set: 0, done: true, reps: 10 });
    await kit({ on: true, has: [], until: "2026-12-29" });
    expect(names(await b.get(`/v1/day/${MON}`))).toEqual(USUAL);

    at("2026-12-29", "06:00");
    expect(names(await b.get("/v1/day/2026-12-29")).some((n: string) => /dumbbell/i.test(n))).toBe(false);
    // The day after its last day is back to the usual kit, with nothing switched off by hand.
    at("2026-12-31", "06:00");
    const after = await b.get("/v1/day/2026-12-31");
    expect(after.kit_now).toBeNull();
    expect((await b.get("/v1/settings")).kit_now).toBeNull();
    expect(names(after).some((n: string) => /dumbbell/i.test(n))).toBe(true);
  });

  it("fits a session the person switches to by hand, and flags only what has no stand-in", async () => {
    at("2026-12-27", "09:00"); // Sunday: a rest day.
    await kit({ on: true, has: [] });
    const trained = (await b.send("POST", "/v1/day/2026-12-27/plan", { key: "push_a" })).body;
    expect(names(trained)).toEqual(BARE);
    const settings = await b.get("/v1/settings");
    for (const key of DEFAULT_TRAINING.order) expect(settings.kit_flags[key], key).toBeUndefined();
    expect(settings.kit_flags.gym.map((f: any) => f.name)).toContain("Back squat");
    expect([settings.kit_swaps.push_a, settings.kit_swaps.run_easy, settings.kit_swaps.gym]).toEqual([4, undefined, undefined]);
    // A routine done as an extra is fitted too, and cannot then be saved over the routine it came from.
    const extra = (await b.send("POST", "/v1/day/2026-12-27/extras", { key: "pull_a" })).body;
    expect(extra.workout.exercises.map((e: any) => e.name)).toContain("Backpack row");
    const over = await b.send("POST", `/v1/day/2026-12-27/workouts/${extra.workout.id}/routine`, { mode: "update" });
    expect([over.status, over.body.error]).toEqual([409, expect.stringMatching(/Save it as a new routine instead/)]);
    expect((await b.get("/v1/settings")).training.sessions.find((x: any) => x.key === "pull_a").exercises.map((e: any) => e.name)).toContain("Dumbbell bent-over row");
    expect(settings.equipment.map((e: any) => e.key)).toEqual([...EQUIPMENT]);
    // The library says what fits where from what the person has now, so the picker offers what the person can do.
    expect((await b.get("/v1/library")).kit).toEqual({ home: [], gym: [], park: [], anywhere: [] });
  });

  it("tells the coach in the morning note", async () => {
    at(MON, "07:00");
    await kit({ on: true, has: [], until: "2027-01-03" });
    await on.weigh(MON);
    await b.send("POST", `/v1/day/${MON}/brief`, {});
    expect((coach.notes[0] as BriefContext).profile).toMatch(/until 2027-01-03, they are away from that equipment and have no equipment at all/);
  });

  it("refuses equipment it does not know, a last day in the past or too far off, and editing it as a plain setting", async () => {
    at(MON, "06:00");
    expect((await kit({ on: true, has: ["anvil"] })).status).toBe(400);
    expect((await kit({ on: true, has: [], until: "2026-12-27" })).status).toBe(400);
    expect((await kit({ on: true, has: [], until: "2027-06-01" })).status).toBe(400);
    expect((await kit({ has: [] })).status).toBe(400);
    expect((await b.send("PUT", "/v1/settings/kit_now", { since: MON, until: null, has: [] })).status).toBe(400);
    expect((await b.get("/v1/settings")).kit_now).toBeNull();
  });
});
