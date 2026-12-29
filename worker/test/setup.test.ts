// A new server: what it is before setup, setting it up, and using it with no AI key and in any
// time zone, through the routes against a real local database. The sums are tested as units.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { nightTime, setZone, todayKey, validZone } from "../src/clock";
import { DEFAULT_TRAINING } from "../src/config";
import { plainReview, type WeekFacts } from "../src/summary";
import { propose, weeklyLoss } from "../src/targets";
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
    expect(await bad({ targets: { kcal: 900, protein_g: 135, steps: 8000 } })).toMatch(/at least 1200/);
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
