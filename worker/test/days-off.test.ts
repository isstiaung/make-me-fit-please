// Days off: marking, the month's allowance, and what the streak and fines do
// with them, against a real local database.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { at, evidence, startBackend, type Backend } from "./backend";

let b: Backend;
let on: ReturnType<typeof evidence>;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  b = await startBackend();
  on = evidence(b);
}, 30_000);
afterAll(async () => {
  await b?.stop();
  vi.useRealTimers();
});
beforeEach(async () => {
  await b.reset();
});

const D = "2026-12-23";
const NEXT = "2026-12-24";
const off = (date: string) => b.send("PUT", `/v1/day/${date}`, { day_type: "off" });
const typeOf = async (date: string) => {
  const d = await b.get(`/v1/day/${date}`);
  return [d.day_type, d.status, d.closed_by];
};
const mark = (...dates: string[]) => Promise.all(dates.map((d) => b.run("INSERT INTO day (date, day_type, closed_by) VALUES (?, 'off', 'hand')", d)));

describe("a day off", () => {
  it("needs nothing logged, can be marked today or the day after, and can be undone", async () => {
    at(D, "05:00");
    const before = await b.get(`/v1/day/${D}`);
    expect(before.day_off).toEqual({ allowed: true, blocked_by: null, used_this_month: 0, max_per_month: 4 });
    // Not one of the ways to keep a day, and never what a day closes itself as.
    expect(before.close_options.map((o: any) => o.type)).toEqual(["full", "light", "floor"]);

    const marked = await off(D);
    expect([marked.status, marked.body.day_type, marked.body.status, marked.body.closed_by]).toEqual([200, "off", "off", "hand"]);
    expect(marked.body.week.find((d: any) => d.date === D)).toMatchObject({ day_type: "off", status: "off" });

    const undone = (await b.send("PUT", `/v1/day/${D}`, { day_type: null })).body;
    expect([undone.day_type, undone.status]).toEqual([null, "open"]);

    at(NEXT, "22:00");
    expect((await off(D)).body.status).toBe("off");
    expect((await b.get(`/v1/day/${NEXT}`)).day_off.used_this_month).toBe(1);
  });

  it("can be marked ahead for a trip the person knows is coming, and is a day off when it arrives", async () => {
    at(D, "20:00");
    const ahead = await off("2026-12-26");
    expect([ahead.status, ahead.body.day_type, ahead.body.status]).toEqual([200, "off", "off"]);
    const today = await b.get(`/v1/day/${D}`);
    expect(today.week.find((d: any) => d.date === "2026-12-26")).toMatchObject({ status: "off" });
    expect(today.week.find((d: any) => d.date === "2026-12-25")).toMatchObject({ status: "future" });
    expect(today.away).toMatchObject({ until: "2027-01-13", days_off: ["2026-12-26"], kept: [], max_days_off_per_month: 4 });
    // It counts against the month it is in, and can be undone before it comes.
    expect(today.day_off.used_this_month).toBe(1);
    expect((await b.send("PUT", "/v1/day/2026-12-26", { day_type: null })).body.status).toBe("future");
    await off("2026-12-26");
    // No other kind of day can be claimed ahead.
    expect((await b.send("PUT", "/v1/day/2026-12-25", { day_type: "light" })).body.error).toBe("That day has not happened yet.");

    at("2026-12-26", "06:00");
    const arrived = await b.get("/v1/day/2026-12-26");
    expect([arrived.day_type, arrived.status]).toEqual(["off", "off"]);
    // It still gets its plan, so undoing the day off leaves a normal Saturday.
    expect(arrived.brief.session.title).toBe("Push and legs A");
    at("2026-12-27", "00:05");
    await b.cron();
    expect(await typeOf("2026-12-26")).toEqual(["off", "off", "hand"]);
  });

  it("tells the Away screen which days are already kept, so it does not offer to turn them off", async () => {
    at(NEXT, "21:00");
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES (?, 92, 'light', 'hand'), ('2026-12-17', 92, 'full', 'hand'), ('2026-12-16', 92, 'full', 'hand')", D);
    // Only as far back as a day off can be marked.
    expect((await b.get(`/v1/day/${NEXT}`)).away.kept.sort()).toEqual(["2026-12-17", D]);
  });

  it("can be marked and undone for a week after a missed day, which takes the miss and its fine away", async () => {
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES ('2026-12-21', 92, 'full', 'hand'), ('2026-12-24', 92, 'light', 'hand')");
    at("2026-12-29", "10:00");
    const week = async () => (await b.get("/v1/progress")).stake.weeks.find((w: any) => w.week_start === "2026-12-21");
    const before = await week();
    expect((await b.get("/v1/day/2026-12-22")).day_off.allowed).toBe(true);
    for (const date of ["2026-12-22", D]) expect((await off(date)).body).toMatchObject({ day_type: "off", status: "off", locked: true });
    expect((await week()).misses).toBe(before.misses - 2);
    expect((await b.get("/v1/day/2026-12-24")).standing.streak).toBe(2);
    expect((await b.send("PUT", "/v1/day/2026-12-22", { day_type: null })).body.status).toBe("miss");
    expect((await week()).misses).toBe(before.misses - 1);
  });

  it("changes nothing else on a locked day, and never one that was kept", async () => {
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES (?, 92, 'light', 'hand')", D);
    at("2026-12-29", "10:00");
    expect(await off(D)).toMatchObject({ status: 409, body: { error: "That day is locked and already kept, so it needs no day off." } });
    expect((await b.send("PUT", `/v1/day/${D}`, { day_type: null })).status).toBe(409);
    for (const body of [{ day_type: "light" }, { day_type: null }, { weight_kg: 90 }, { day_type: "off", weight_kg: 90 }]) {
      expect((await b.send("PUT", `/v1/day/${NEXT}`, body)).status).toBe(409);
    }
    expect(await typeOf(D)).toEqual(["light", "kept", "hand"]);
    expect(await b.get(`/v1/day/${NEXT}`)).toMatchObject({ day_type: null, weight_kg: null, status: "miss" });
  });

  it("tells the Away screen where the days start and which allowance is in force on each", async () => {
    at("2026-12-29", "10:00");
    const rules = (await b.get("/v1/settings")).rules;
    await b.send("PUT", "/v1/settings/rules", { ...rules, max_days_off_per_month: 8 });
    const { away } = await b.get("/v1/day/2026-12-29");
    expect(away).toMatchObject({ from: "2026-12-22", until: "2027-01-19", limits: [{ from: "2026-12-22", max: 4 }, { from: "2027-01-04", max: 8 }] });
    // Practice days are never offered, and today always is.
    await b.reset("2026-12-27");
    expect((await b.get("/v1/day/2026-12-29")).away.from).toBe("2026-12-27");
    await b.reset("2027-01-01");
    expect((await b.get("/v1/day/2026-12-29")).away.from).toBe("2026-12-29");
  });

  it("is refused more than 7 days back, more than 21 ahead, and on a practice day", async () => {
    at("2026-12-29", "00:01");
    expect((await off("2026-12-22")).status).toBe(200);
    expect(await off("2026-12-21")).toMatchObject({ status: 409, body: { error: "A day off can be marked or undone up to 7 days back." } });
    expect((await off("2027-01-19")).status).toBe(200);
    expect(await off("2027-01-20")).toMatchObject({ status: 409, body: { error: "A day off can be marked up to 21 days ahead." } });
    at("2026-12-25", "00:01");
    await b.reset("2026-12-26");
    expect(await off(NEXT)).toMatchObject({ status: 409, body: { error: "Counting has not started, so this day needs no day off." } });
    expect((await typeOf(NEXT))[0]).toBeNull();
  });

  it("is limited by the month, even when two arrive together, and starts afresh the next month", async () => {
    at(NEXT, "10:00");
    await mark("2026-12-15", "2026-12-16", "2026-12-17");
    // A day off from before counting began is practice and uses nothing up.
    await mark("2026-12-10");
    expect((await b.get(`/v1/day/${NEXT}`)).day_off).toMatchObject({ allowed: true, used_this_month: 3 });
    const both = await Promise.all([D, NEXT].map(off));
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const refused = both.find((r) => r.status === 409)!;
    expect(refused.body.error).toBe("You have used all 4 days off this month.");

    at("2027-01-01", "10:00");
    expect((await b.get("/v1/day/2027-01-01")).day_off).toMatchObject({ allowed: true, used_this_month: 0 });
    expect((await off("2027-01-01")).status).toBe(200);
  });

  it("follows the number in the rules, and 0 switches it off", async () => {
    at(D, "10:00");
    await b.run("UPDATE config SET body = ? WHERE key = 'rules'", JSON.stringify({ protein_floor_g: 90, max_days_off_per_month: 0 }));
    expect(await off(D)).toMatchObject({ status: 409, body: { error: "Days off are switched off. Settings, Rules, has the number allowed each month." } });
    await b.run("UPDATE config SET body = ? WHERE key = 'rules'", JSON.stringify({ protein_floor_g: 90, max_days_off_per_month: 1 }));
    expect((await off(D)).status).toBe(200);
    at(NEXT, "10:00");
    expect((await off(NEXT)).body.error).toBe("You have used all 1 days off this month.");
  });

  it("saves the number from Settings, keeps it when an older app leaves it out, and refuses a silly one", async () => {
    at(D, "10:00");
    const rules = (await b.get("/v1/settings")).rules;
    expect(rules.max_days_off_per_month).toBe(4);
    expect((await b.send("PUT", "/v1/settings/rules", { ...rules, max_days_off_per_month: 11 })).status).toBe(400);
    const { max_days_off_per_month: _, ...old } = rules;
    expect((await b.send("PUT", "/v1/settings/rules", old)).body.rules_pending.rules.max_days_off_per_month).toBe(4);
    expect((await b.send("PUT", "/v1/settings/rules", { ...rules, max_days_off_per_month: 2 })).status).toBe(200);
    // A rule change starts on the following Monday, so the days until then keep the old number.
    expect((await b.get(`/v1/day/${D}`)).day_off.max_per_month).toBe(4);
    at("2026-12-28", "10:00");
    expect((await b.get("/v1/day/2026-12-28")).day_off.max_per_month).toBe(2);
  });

  it("is stepped over by the streak: it neither adds a day nor breaks the run", async () => {
    at(NEXT, "21:00");
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES ('2026-12-21', 92, 'full', 'hand'), ('2026-12-22', 92, 'light', 'hand')");
    await off(D);
    expect((await b.get(`/v1/day/${NEXT}`)).standing).toMatchObject({ streak: 2, misses_before_today: 0 });
    await on.weigh(NEXT);
    await on.eat(NEXT, 95);
    const kept = (await b.send("PUT", `/v1/day/${NEXT}`, { day_type: "light" })).body;
    expect(kept.standing).toMatchObject({ streak: 3, misses_before_today: 0 });
  });

  it("is stepped over by the fines: no charge, and the run of misses waits where it was", async () => {
    // Mon 21 kept, Tue and Wed missed, Thu and Fri off, Sat missed.
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES ('2026-12-21', 92, 'full', 'hand')");
    at("2026-12-29", "10:00");
    const without = (await b.get("/v1/progress")).stake;
    // Free, 400, 800, 1,600 and on: capped at 2,400.
    expect(without.weeks.find((w: any) => w.week_start === "2026-12-21")).toMatchObject({ misses: 6, owed_inr: 2400 });

    await mark("2026-12-24", "2026-12-25");
    const stake = (await b.get("/v1/progress")).stake;
    // Tue free, Wed 400, then Sat and Sun are the third and fourth in the run: 800 and 1,600, capped.
    expect(stake.weeks.find((w: any) => w.week_start === "2026-12-21")).toMatchObject({ misses: 4, owed_inr: 2400 });
    await b.run("INSERT INTO day (date, weight_kg, day_type, closed_by) VALUES ('2026-12-26', 92, 'floor', 'hand'), ('2026-12-27', 92, 'floor', 'hand')");
    expect((await b.get("/v1/progress")).stake.weeks.find((w: any) => w.week_start === "2026-12-21")).toMatchObject({ misses: 2, owed_inr: 400 });
    // On the day itself the misses before the days off are still counted.
    await b.run("DELETE FROM day WHERE date IN ('2026-12-26', '2026-12-27')");
    expect((await b.get("/v1/day/2026-12-26")).standing.misses_before_today).toBe(2);
  });

  it("stays a day off whatever is logged or removed on it, and the night's close leaves it alone", async () => {
    at(D, "09:00");
    await off(D);
    await on.weigh(D);
    await b.send("POST", `/v1/day/${D}/checklist/eggs`);
    await b.send("PUT", `/v1/day/${D}`, { steps: 9000 });
    expect(await typeOf(D)).toEqual(["off", "off", "hand"]);
    await b.send("PUT", `/v1/day/${D}`, { weight_kg: null });
    expect(await typeOf(D)).toEqual(["off", "off", "hand"]);
    at(NEXT, "00:05");
    await b.cron();
    at(NEXT, "23:30");
    await b.cron();
    expect(await typeOf(D)).toEqual(["off", "off", "hand"]);
  });

  it("is never what a day left open becomes, and can replace a kept type until the day locks", async () => {
    at(NEXT, "00:05");
    await b.cron();
    expect((await typeOf(D))[0]).toBeNull();
    await on.weigh(D);
    await on.eat(D, 95);
    await b.send("PUT", `/v1/day/${D}`, { day_type: "light" });
    expect((await off(D)).body.day_type).toBe("off");
    expect((await b.send("PUT", `/v1/day/${D}`, { day_type: "light" })).body.day_type).toBe("light");
  });
});
