// Pounds and inches: what is typed comes back as typed, and nothing said mixes the two systems.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as app from "../../app/src/units";
import { DEFAULT_PERSON, profileText } from "../src/config";
import { aimFor } from "../src/progression";
import { reviewSystem } from "../src/review";
import { propose } from "../src/targets";
import { bodyWeight, distance, forCoach, height, heavier, inWords, load, setUnits, unitsRule } from "../src/units";
import { at, startBackend, type Backend } from "./backend";

const METRIC_WORD = /\d\s?(kg|cm|km)\b|kilogram|centimet/i;
/** The one sentence that names the metric words, to forbid them. */
const unitsRuleText = () => {
  setUnits("imperial");
  return unitsRule();
};
const use = (u: "metric" | "imperial") => {
  setUnits(u);
  app.setUnits(u);
};
afterEach(() => use("metric"));

describe("pounds in the app", () => {
  it("come back exactly as they were typed", () => {
    use("imperial");
    for (let lb = 66; lb <= 550; lb += 0.1) {
      const typed = String(Math.round(lb * 10) / 10);
      expect(app.weightText(app.readWeight(typed))).toBe(typed);
      expect(app.bodyNumber(app.readBodyWeight(typed)!)).toBe(Number(typed).toFixed(1));
    }
    for (let inches = 20; inches < 70; inches += 0.1) {
      const typed = String(Math.round(inches * 10) / 10);
      expect(app.lengthText(app.readLength(typed))).toBe(typed);
    }
    for (const miles of ["0.5", "1", "3.1", "13.1", "26.2"]) expect(app.distanceText(app.readDistance(miles))).toBe(miles);
  });
  it("read a height however people write it", () => {
    use("imperial");
    for (const text of ["5'7\"", "5'7", "5 7", "5 ft 7 in", "5 ft 7", "5’7”", "67"]) expect(app.readHeight(text), text).toBe(170.2);
    expect(app.readHeight("6 ft")).toBe(182.9);
    for (const text of ["", "tall", "5'13", "5'7'2"]) expect(app.readHeight(text), text).toBeNull();
    for (let cm = 100; cm <= 230; cm++) expect(app.heightText(app.readHeight(app.heightText(cm)))).toBe(app.heightText(cm));
  });
  it("leave kilograms as they were", () => {
    expect([app.weightText(22.5), app.volume(1500), app.volume(800), app.readBodyWeight("70,54"), app.heightText(170), app.distance(5000)]).toEqual(["22.5", "1.5 t", "800 kg", 70.5, "170", "5 km"]);
  });
  it("are guessed from the phone's region", () => {
    expect(["en-US", "es-US", "en-GB", "en-IN", "my-MM"].map(app.unitsFor)).toEqual(["imperial", "imperial", "metric", "metric", "imperial"]);
  });
});

describe("pounds on the server", () => {
  it("go up by plates that exist, and the app shows the round number", () => {
    use("imperial");
    const now = app.readWeight("135")!;
    expect([2.5, 5, 1].map((add) => app.weightText(heavier(now, add)))).toEqual(["140", "145", "137.5"]);
    const aim = aimFor({ sets: 3, target: "5-8 reps", add_kg: 2.5 }, { date: "2027-01-01", sets: [8, 8, 8].map((reps) => ({ reps, weight_kg: now })) })!;
    expect(aim.text).toBe("Last time 8, 8, 8 at 135lb. Every set hit 8: go up to 140lb.");
    // Ten steps later it is still a number that can be put on a bar.
    let kg = now;
    for (let i = 0; i < 10; i++) kg = heavier(kg, 2.5);
    expect(app.weightText(kg)).toBe("185");
  });
  it("say the same as the app", () => {
    for (const u of ["metric", "imperial"] as const) {
      use(u);
      for (const kg of [35, 70.5, 83.915, 102.3]) {
        expect(bodyWeight(kg)).toBe(app.bodyWeight(kg));
        expect(load(kg)).toBe(app.load(kg).replace(" ", ""));
      }
    }
    expect([height(170), distance(5000)]).toEqual(["5 ft 7 in", "3.1 mi"]);
  });
  it("reach the coach already converted, however deep, and no kilogram is left in what it is told", () => {
    use("imperial");
    expect(forCoach({ weight_kg: 80, weight_avg_7d: 80.5, maintenance: { low_kg: 79, position: "inside" }, days: [{ waist_cm: 85, weight_kg: null, run_km: 5, protein_g: 120, steps: 9000 }], logged: ["Deadlift: 135lb x 5"] })).toEqual({
      weight_lb: 176.4,
      weight_avg_7d_lb: 177.5,
      maintenance: { low_lb: 174.2, position: "inside" },
      days: [{ waist_in: 33.5, weight_lb: null, run_miles: 3.11, protein_g: 120, steps: 9000 }],
      logged: ["Deadlift: 135lb x 5"],
    });
    const person = { ...DEFAULT_PERSON, height_cm: 170, birth_year: 1990 };
    const told = [
      reviewSystem(person, { floor: 1500, low: 100, high: 160 }),
      profileText({ about: "", equipment: "", diet: "", schedule: "", notes: "" }, { weight_kg: 70, body_fat_pct: null, weekly_loss_kg: 0.5, date: null }, null, null, null, person),
      profileText({ about: "", equipment: "", diet: "", schedule: "", notes: "" }, { weight_kg: 70, body_fat_pct: null, weekly_loss_kg: 0.5, date: null }, { low_kg: 69, high_kg: 71 }, null, null, person),
      ...Object.values(propose(80, person, "steady", 2027).how),
      ...Object.values(propose(80, { ...person, height_cm: null }, "steady", 2027).how),
      inWords("60kg x 5"),
    ];
    for (const text of told) expect(text).not.toMatch(METRIC_WORD);
    expect(unitsRule()).toContain("pounds");
  });
  it("change nothing for someone on kilograms", () => {
    const data = { weight_kg: 80, avg_7d: 80.4 };
    expect(forCoach(data)).toBe(data);
    expect([unitsRule(), heavier(60, 2.5), inWords("60kg x 5")]).toEqual(["", 62.5, "60kg x 5"]);
  });
});

describe("a server set to pounds", () => {
  let b: Backend;
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    b = await startBackend();
  }, 30_000);
  afterAll(async () => {
    await b?.stop();
    vi.useRealTimers();
  });
  beforeEach(() => b.reset());
  it("keeps the choice, says so with every day, and answers in pounds", async () => {
    at("2027-01-11", "08:00");
    expect((await b.get("/v1/day/2027-01-11")).person.units).toBe("metric");
    expect((await b.send("PUT", "/v1/settings/person", { units: "stone" })).status).toBe(400);
    expect((await b.send("PUT", "/v1/settings/person", { units: "imperial" })).body.person.units).toBe("imperial");
    // An app from before the choice does not send it, and must not undo it.
    expect((await b.send("PUT", "/v1/settings/person", { name: "Mia" })).body.person.units).toBe("imperial");
    app.setUnits("imperial");
    const day = (await b.send("PUT", "/v1/day/2027-01-11", { weight_kg: app.readBodyWeight("165.5") })).body;
    expect([app.bodyNumber(day.weight_kg), app.bodyNumber(day.weight_avg_7d), day.person.units]).toEqual(["165.5", "165.5", "imperial"]);
    const bad = await b.send("PUT", "/v1/day/2027-01-11", { weight_kg: 900 });
    expect(bad.body.error).toBe("Enter a weight from 66 to 551 lb.");
    for (const part of ["note", "review", "about"]) expect((await b.get("/v1/coach/told"))[part].replace(unitsRuleText(), "")).not.toMatch(METRIC_WORD);
  });
});
