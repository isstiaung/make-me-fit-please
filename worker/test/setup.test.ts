// A new server: what it is before setup, setting it up, and using it with no AI key and in any
// time zone, through the routes against a real local database. The sums are tested as units.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nightTime, setZone, todayKey, validZone } from "../src/clock";
import { DEFAULT_TRAINING } from "../src/config";
import { plainReview, type WeekFacts } from "../src/summary";
import { propose, proteinRange, targetsProblem, weeklyLoss } from "../src/targets";
import { evidence, startBackend, type Backend } from "./backend";

let b: Backend;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  b = await startBackend();
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
});
/** A server nobody has set up: no settings at all. */
beforeEach(async () => {
  await b.reset();
  await b.run("DELETE FROM config");
});
const utc = (iso: string) => vi.setSystemTime(new Date(iso));

const FOODS = [
  { label: "Tofu", quantity: "150g", protein_g: 20, kcal: 190 },
  { label: "Lentils", quantity: "200g cooked", protein_g: 18, kcal: 230 },
  { label: "Soy milk", quantity: "250ml", protein_g: 8, kcal: 100 },
];
const ANSWERS = {
  person: { name: "Mia", height_cm: 168, birth_year: 1992, sex: "female", time_zone: "America/New_York", currency: "USD" },
  weight_kg: 74,
  goal_kg: 64,
  pace: "steady",
  equipment: [],
  days: [1, 3, 5],
  foods: FOODS,
  wake: { hour: 6, minute: 30 },
};

describe("the person's clock", () => {
  it("decides the day by where they live, and knows when it is night there", () => {
    utc("2027-01-10T03:00:00Z");
    setZone("America/New_York");
    expect(todayKey()).toBe("2027-01-09");
    setZone("Asia/Kolkata");
    expect(todayKey()).toBe("2027-01-10");
    setZone("not a zone");
    expect(todayKey()).toBe("2027-01-10");
    expect([validZone("Europe/London"), validZone("Moon/Base"), validZone("")]).toEqual([true, false, false]);
  });
  it("does the night's work twice a night in every zone, on a trigger that fires every half hour", () => {
    for (const zone of ["America/New_York", "Asia/Kolkata", "Asia/Kathmandu", "Australia/Eucla", "Pacific/Chatham", "UTC", "Pacific/Kiritimati"]) {
      setZone(zone);
      let due = 0;
      for (let n = 0; n < 48; n++) if (nightTime(new Date(Date.UTC(2027, 0, 10, 0, 5 + n * 30)))) due++;
      expect(due, zone).toBe(2);
    }
  });
});

describe("starting targets", () => {
  it("come from the person's own numbers, and say how", () => {
    const p = propose(74, { height_cm: 168, birth_year: 1992, sex: "female" }, "steady", 2027);
    // 10 x 74 + 6.25 x 168 - 5 x 35 - 161 = 1,454 at rest; x 1.5 = 2,180; 0.4 kg a week is 440 a day.
    expect(p).toMatchObject({ weekly_loss_kg: 0.4, targets: { kcal: 1740, protein_g: 135, steps: 8000 } });
    expect(p.how.kcal).toMatch(/1,450 calories a day at rest.*2,180 to hold your weight.*440 fewer a day/);
    expect(p.how.protein_g).toMatch(/74 kg × 1.8/);
  });
  it("never go under the floor or faster than 1 kg a week, and hold the weight when asked", () => {
    const small = propose(48, { height_cm: 150, birth_year: 1960, sex: "female" }, "fast", 2027);
    expect(small.targets.kcal).toBe(1200);
    expect(small.how.kcal).toMatch(/never goes lower/);
    expect(propose(48, { height_cm: 150, birth_year: 1960, sex: null }, "fast", 2027).targets.kcal).toBe(1500);
    expect(weeklyLoss(180, "fast")).toBe(1);
    expect(propose(70, { height_cm: null, birth_year: null, sex: null }, null, 2027)).toMatchObject({ weekly_loss_kg: 0, targets: { kcal: 2100 } });
  });
});

describe("a new server", () => {
  it("counts nothing before it is set up", async () => {
    utc("2027-01-11T15:00:00Z");
    const day = await b.get("/v1/day/2027-01-11");
    expect([day.status, day.standing.misses_before_today, day.person.name, day.coach]).toEqual(["practice", 0, "", false]);
    expect((await b.get("/v1/settings")).person.set_up).toBeNull();
    expect((await b.get("/v1/progress")).stake).toEqual({ weeks: [], owed_inr: 0 });
  });

  it("is set up in one go: person, clock, goal, plan, foods, targets and the first weigh-in", async () => {
    // Eight in the morning in New York.
    utc("2027-01-11T13:00:00Z");
    const done = await b.send("POST", "/v1/setup", ANSWERS);
    expect(done.status).toBe(200);
    expect(done.body.person).toMatchObject({ name: "Mia", time_zone: "America/New_York", set_up: "2027-01-11" });
    expect(done.body.goal).toMatchObject({ weight_kg: 64, weekly_loss_kg: 0.4 });
    expect(done.body.targets).toMatchObject({ kcal: 1740, protein_g: 135 });
    expect(done.body.checklist.map((i: any) => i.label)).toEqual(["Tofu", "Lentils", "Soy milk"]);
    expect(done.body.reminders.wake).toEqual({ enabled: true, hour: 6, minute: 30 });
    expect(done.body.rules.stake_second_miss_inr).toBe(0);

    const day = await b.get("/v1/day/2027-01-11");
    expect([day.status, day.weight_kg, day.program_start]).toEqual(["open", 74, "2027-01-11"]);
    // Monday is a training day, and nothing in the plan needs what the person does not have.
    expect(day.brief.session.exercises.map((e: any) => e.name)).toContain("Bodyweight squat");
    expect(day.brief.session.exercises.every((e: any) => !/In place of/.test(e.note))).toBe(true);
    expect(done.body.kit_flags).toEqual({});
    expect(done.body.training.order).toEqual(DEFAULT_TRAINING.order);
    expect(done.body.training.optional).toEqual([]);

    // Midnight is hers, not the server's.
    utc("2027-01-12T04:30:00Z");
    expect((await b.get("/v1/progress")).today).toBe("2027-01-11");
    expect((await b.send("POST", "/v1/setup", ANSWERS)).status).toBe(409);
  });

  it("starts counting the next day when setup is done after midday", async () => {
    utc("2027-01-12T01:00:00Z");
    await b.send("POST", "/v1/setup", ANSWERS);
    expect((await b.get("/v1/settings")).program.start).toBe("2027-01-12");
    expect((await b.get("/v1/day/2027-01-11")).status).toBe("practice");
  });

  it("holds the weight when that is the aim", async () => {
    utc("2027-01-11T13:00:00Z");
    const { goal_kg: _, pace: __, ...hold } = ANSWERS;
    const s = (await b.send("POST", "/v1/setup", hold)).body;
    expect(s.maintenance).toMatchObject({ hold_kg: 74, low_kg: 73, high_kg: 75 });
    expect(s.targets.kcal).toBe(2180);
  });

  it("refuses unsafe or impossible answers and stores nothing", async () => {
    utc("2027-01-11T13:00:00Z");
    const bad = async (over: object) => {
      const r = await b.send("POST", "/v1/setup", { ...ANSWERS, ...over });
      expect(r.status, JSON.stringify(over)).toBe(400);
      return r.body.error as string;
    };
    expect(await bad({ person: { ...ANSWERS.person, birth_year: 2012 } })).toMatch(/adults only/);
    expect(await bad({ goal_kg: 48 })).toMatch(/below a healthy weight/);
    expect(await bad({ goal_kg: 80 })).toMatch(/below your weight now/);
    expect(await bad({ foods: FOODS.slice(0, 2) })).toMatch(/at least three/);
    expect(await bad({ targets: { kcal: 900, protein_g: 135, steps: 8000 } })).toMatch(/must be 1,200 to 5,000/);
    expect(await bad({ person: { ...ANSWERS.person, time_zone: "Moon/Base" } })).toMatch(/time zone/);
    expect(await bad({ weight_kg: 7 })).toMatch(/35 to 250/);
    expect(await bad({ days: [] })).toMatch(/training day/);
    expect((await b.get("/v1/settings")).person.set_up).toBeNull();
  });

  it("changes the person later in Settings, without losing the day they set up", async () => {
    utc("2027-01-11T13:00:00Z");
    await b.send("POST", "/v1/setup", ANSWERS);
    const saved = (await b.send("PUT", "/v1/settings/person", { ...ANSWERS.person, partner: "Leo", currency: "EUR", set_up: null })).body.person;
    expect(saved).toMatchObject({ partner: "Leo", currency: "EUR", set_up: "2027-01-11" });
    expect((await b.send("PUT", "/v1/settings/person", { ...ANSWERS.person, currency: "euros" })).status).toBe(400);
  });
});

describe("targets and goals set by hand", () => {
  const SMALL = { ...ANSWERS, person: { ...ANSWERS.person, height_cm: 158 }, weight_kg: 48, goal_kg: 47, targets: undefined };
  const put = (key: string, body: unknown) => b.send("PUT", `/v1/settings/${key}`, body);
  beforeEach(async () => {
    utc("2027-01-11T13:00:00Z");
    expect((await b.send("POST", "/v1/setup", SMALL)).status).toBe(200);
  });

  it("go by the person's own weight, so what setup gave can be saved again", async () => {
    const { targets, limits } = await b.get("/v1/settings");
    expect(targets.protein_g).toBeLessThan(100);
    expect((await put("targets", { kcal: targets.kcal, protein_g: targets.protein_g, steps: 9000 })).status).toBe(200);
    const high = await put("targets", { kcal: targets.kcal, protein_g: 220, steps: 9000 });
    expect([high.status, high.body.error]).toEqual([400, expect.stringContaining(`${limits.protein.low} to ${limits.protein.high}g`)]);
    expect((await put("targets", { kcal: 1190, protein_g: targets.protein_g, steps: 9000 })).status).toBe(400);
  });

  it("let through a number already in force when the weight has moved since", async () => {
    const { targets } = await b.get("/v1/settings");
    await evidence(b).weigh("2027-02-20", 70);
    utc("2027-02-20T13:00:00Z");
    expect((await put("targets", { ...targets, steps: 7000 })).status).toBe(200);
    expect((await put("targets", { ...targets, protein_g: targets.protein_g + 1, steps: 7000 })).status).toBe(400);
  });

  it("refuse a goal under a healthy weight, or a loss too fast for the person, as setup does", async () => {
    const goal = { weight_kg: 47, body_fat_pct: null, date: null, weekly_loss_kg: 0.3 };
    expect((await put("goal", goal)).status).toBe(200);
    expect((await put("goal", { ...goal, weight_kg: 40 })).body.error).toMatch(/below a healthy weight/);
    expect((await put("goal", { ...goal, weekly_loss_kg: 1 })).body.error).toMatch(/at most 0.48 kg a week/);
  });
});

describe("any weight setup takes", () => {
  it("has targets that can be set, and the proposal is one of them", () => {
    const people = [{ height_cm: null, birth_year: null, sex: null }, { height_cm: 200, birth_year: 1996, sex: "male" }, { height_cm: 150, birth_year: 1950, sex: "female" }] as const;
    for (let kg = 35; kg <= 250; kg += 0.5) {
      const { low, high } = proteinRange(kg);
      expect(low, `${kg} kg`).toBeLessThan(high);
      for (const person of people) for (const pace of [null, "gentle", "steady", "fast"] as const) expect(targetsProblem(propose(kg, person, pace, 2027).targets, person.sex, kg), `${kg} kg, ${pace}`).toBeNull();
    }
  });
});

describe("moving to another time zone", () => {
  const LATER = { ...ANSWERS.person, time_zone: "Asia/Tokyo" };
  const settings = () => b.get("/v1/settings");

  it("keeps the last thing changed before and after, when it is yesterday again", async () => {
    utc("2027-01-11T13:00:00Z");
    await b.send("POST", "/v1/setup", { ...ANSWERS, person: LATER });
    const goal = (weight_kg: number) => b.send("PUT", "/v1/settings/goal", { weight_kg, body_fat_pct: null, date: null, weekly_loss_kg: 0.3 });
    utc("2027-01-23T22:00:00Z");
    expect((await goal(70)).status).toBe(200);
    await b.send("PUT", "/v1/settings/person", { ...LATER, time_zone: "America/Los_Angeles" });
    expect((await settings()).goal.weight_kg).toBe(70);
    expect((await goal(71)).status).toBe(200);
    utc("2027-01-25T20:00:00Z");
    expect((await settings()).goal.weight_kg).toBe(71);
  });

  it("keeps everything from setup, when that was the same day", async () => {
    utc("2027-01-11T22:00:00Z");
    await b.send("POST", "/v1/setup", { ...ANSWERS, person: LATER });
    const { today: was, ...before } = await settings();
    await b.send("PUT", "/v1/settings/person", { ...LATER, time_zone: "America/Los_Angeles" });
    const { today, ...after } = await settings();
    expect([was, today, after.person.set_up, after.program.start]).toEqual(["2027-01-12", "2027-01-11", "2027-01-11", "2027-01-11"]);
    expect(after.targets).toEqual({ ...before.targets, effective_from: today });
    for (const part of ["goal", "checklist", "training", "kit", "reminders"]) expect(after[part], part).toEqual(before[part]);
  });

  it("is in force at once, also when it is yesterday again there", async () => {
    const move = async (time_zone: string) => (await b.send("PUT", "/v1/settings/person", { ...ANSWERS.person, time_zone })).body.person.time_zone;
    utc("2027-01-11T13:00:00Z");
    await b.send("POST", "/v1/setup", { ...ANSWERS, person: { ...ANSWERS.person, time_zone: "Asia/Tokyo" } });
    // Seven in the morning on the 24th in Tokyo; the evening of the 23rd in New York.
    utc("2027-01-23T22:00:00Z");
    expect(await move("America/New_York")).toBe("America/New_York");
    expect((await b.get("/v1/progress")).today).toBe("2027-01-23");
    expect(await move("Europe/London")).toBe("Europe/London");
    expect((await b.get("/v1/settings")).person.time_zone).toBe("Europe/London");
  });
});

describe("without an AI key", () => {
  beforeEach(async () => {
    utc("2027-01-11T13:00:00Z");
    await b.send("POST", "/v1/setup", ANSWERS);
  });
  it("takes food typed in by hand and says plainly why an estimate is not possible", async () => {
    const eaten = await b.send("POST", "/v1/day/2027-01-11/food", { description: "Bean chilli", quantity: "1 bowl", kcal: 480.4, protein_g: 26.25 });
    expect(eaten.body.entries[0]).toMatchObject({ description: "Bean chilli", quantity: "1 bowl", kcal: 480, protein_g: 26.3, source: "manual" });
    for (const wrong of [{ description: "", kcal: 1, protein_g: 1 }, { description: "x", kcal: -1, protein_g: 1 }, { description: "x", kcal: 100 }, null]) {
      expect((await b.send("POST", "/v1/day/2027-01-11/food", wrong)).status).toBe(400);
    }
    expect((await b.send("POST", "/v1/day/2027-01-12/food", { description: "x", kcal: 1, protein_g: 1 })).status).toBe(409);
    const log = await b.send("POST", "/v1/day/2027-01-11/log", { text: "two eggs" });
    expect([log.status, log.body.error]).toEqual([503, expect.stringMatching(/typed in by hand/)]);
  });
  it("still reviews the week, in plain numbers, and leaves the targets alone", async () => {
    const on = evidence(b);
    for (const [d, kg] of [["2027-01-12", 73.8], ["2027-01-13", 73.7], ["2027-01-14", 73.5]] as const) {
      await on.weigh(d, kg);
      await on.eat(d, 110);
      await b.run("UPDATE day SET day_type = 'light', closed_by = 'hand' WHERE date = ?", d);
    }
    // Half past eleven on Sunday night in New York.
    utc("2027-01-18T04:35:00Z");
    await b.cron();
    const p = await b.get("/v1/progress");
    expect(p.reviews[0]).toMatchObject({ week_start: "2027-01-11", verdict: "not_enough_data", message_for_partner: "" });
    expect(p.reviews[0].summary).toMatch(/You kept 3 days/);
    expect(p.targets[0]).toMatchObject({ effective_from: "2027-01-18", kcal: 1740, protein_g: 135 });
  });
  it("keeps targets set by hand, however often the review is asked for", async () => {
    await evidence(b).weigh("2027-01-16", 73.8);
    // Sunday morning in New York: the change starts on Monday, the day the review sets.
    utc("2027-01-17T15:00:00Z");
    expect((await b.send("PUT", "/v1/settings/targets", { kcal: 2300, protein_g: 140, steps: 9000 })).status).toBe(200);
    const monday = () => b.DB.prepare("SELECT kcal, protein_g, steps FROM target_set WHERE effective_from = '2027-01-18'").first();
    for (let n = 0; n < 3; n++) {
      expect((await b.send("POST", "/v1/review", {})).status).toBe(200);
      expect(await monday()).toEqual({ kcal: 2300, protein_g: 140, steps: 9000 });
    }
  });
  it("says what the week shows", () => {
    const week: WeekFacts = { kept: 6, missed: 1, off: 0, weight_change_kg: -0.5, weigh_ins: 6, protein_avg_g: 130, sets: 40, weekly_loss_kg: 0.5, maintaining: false, owed: null, partner: "" };
    const t = { kcal: 1900, protein_g: 130, steps: 8000 };
    expect(plainReview(week, t)).toMatchObject({ verdict: "on_track", targets: t, message_for_partner: "" });
    expect(plainReview({ ...week, weight_change_kg: -1.4 }, t).verdict).toBe("too_fast");
    expect(plainReview({ ...week, weight_change_kg: 0.1 }, t).verdict).toBe("too_slow");
    expect(plainReview({ ...week, weight_change_kg: 0.1, maintaining: true }, t).verdict).toBe("holding");
    expect(plainReview({ ...week, partner: "Leo", owed: "$20" }, t).message_for_partner).toBe("This week: 6 days kept, 1 missed. My average weight went down 0.5 kg. I owe $20.");
  });
});
