// What is left to ring: abroad, where the phone's date is not the person's own, and after leaving a server.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPhone, day, phone, REMINDERS, SUPPLEMENTS } from "./phone";
vi.mock("react-native", () => ({ Platform: { OS: "android" }, Vibration: { vibrate() {} } }));
vi.mock("expo-notifications", async () => (await import("./phone")).notifications);
vi.mock("expo-task-manager", () => ({ defineTask() {} }));
vi.mock("expo-file-system", async () => (await import("./phone")).files);
vi.mock("expo-secure-store", async () => (await import("./phone")).secureStore);
vi.mock("../src/widget/task-handler", () => ({ clearWidget() {} }));

const homeZone = process.env.TZ;
const load = async () => ({
  ...(await import("../src/api")),
  ...(await import("../src/connection")),
  ...(await import("../src/dates")),
  ...(await import("../src/exerciseLibrary")),
  ...(await import("../src/leave")),
  ...(await import("../src/notifications")),
  ...(await import("../src/supplementReminders")),
  ...(await import("../src/workoutSync")),
});
beforeEach(() => {
  vi.resetModules();
  clearPhone();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (homeZone === undefined) delete process.env.TZ;
  else process.env.TZ = homeZone;
});

describe("abroad", () => {
  /** The app opened at `before`, then again at `now` with `more` done. What rings in the hours after. */
  const ringing = async (home: string, here: string, before: string, now: string, more: object, hours: number) => {
    process.env.TZ = here;
    vi.useFakeTimers({ toFake: ["Date"] });
    const app = await load();
    app.setZone(home);
    vi.setSystemTime(new Date(before));
    await app.applyReminderSettings(REMINDERS);
    await app.applySupplementSettings(SUPPLEMENTS);
    await app.syncReminders(day(app.todayKey()));
    vi.setSystemTime(new Date(now));
    await app.syncReminders(day(app.todayKey(), more));
    return [...phone.scheduled.values()].filter((n) => +n.trigger.date > Date.now() && +n.trigger.date < Date.now() + hours * 3_600_000);
  };
  const alarms = (list: any[]) => list.filter((n) => n.trigger.channelId === "wake_alarm").length;
  const WEIGHED = { weight_kg: 80 };

  it("a weigh-in stops this morning's alarm, although at home it is still yesterday", async () => {
    // Five past seven on the 30th in India; the evening of the 29th in New York.
    const [evening, morning] = ["2026-12-29T15:00:00Z", "2026-12-30T01:35:00Z"];
    const after = await ringing("America/New_York", "Asia/Kolkata", evening, morning, WEIGHED, 5);
    expect(alarms(after)).toBe(0);
    expect(after.map((n) => n.content.body).join()).not.toMatch(/weigh in/i);
  });
  it("without a weigh-in it goes on ringing", async () => {
    expect(alarms(await ringing("America/New_York", "Asia/Kolkata", "2026-12-29T15:00:00Z", "2026-12-30T01:35:00Z", {}, 5))).toBeGreaterThan(3);
  });
  it("opening the app in the night does not switch off the morning's alarm", async () => {
    // Half past midnight on the 30th in India, with the 29th's weigh-in done.
    expect(alarms(await ringing("America/New_York", "Asia/Kolkata", "2026-12-29T15:00:00Z", "2026-12-29T19:00:00Z", WEIGHED, 11))).toBeGreaterThan(3);
  });
  it("a day that has ended at home says nothing more, and tomorrow morning still rings", async () => {
    // Two in the afternoon on the 29th in New York; already the 30th in India.
    const [morning, afternoon] = ["2026-12-29T12:30:00Z", "2026-12-29T19:00:00Z"];
    const after = await ringing("Asia/Kolkata", "America/New_York", morning, afternoon, {}, 21);
    expect(after.filter((n) => n.identifier.startsWith("2026-12-29"))).toEqual([]);
    expect(alarms(after)).toBeGreaterThan(3);
  });
});

describe("after leaving a server", () => {
  const OLD = { url: "https://old.example", key: "old-key-1" };
  const NEW = { url: "https://new.example", key: "new-key-1" };
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
  let asked: { url: string; reply: (body: unknown) => void }[] = [];
  beforeEach(() => {
    asked = [];
    vi.stubGlobal("fetch", (url: string) => new Promise((ok) => asked.push({ url, reply: (body) => ok(new Response(JSON.stringify(body))) })));
  });

  it.each([0, 20, 60, 150])("no reminder is left, even %i ms into laying them down", async (ms) => {
    const app = await load();
    app.connect(OLD);
    phone.delay = 3;
    await app.applyReminderSettings(REMINDERS);
    await app.applySupplementSettings(SUPPLEMENTS);
    const rebuild = app.syncReminders(day(app.todayKey()));
    await pause(ms);
    if (ms >= 20) expect(phone.scheduled.size).toBeGreaterThan(0);
    await app.leaveServer();
    await rebuild;
    await pause(30);
    expect([...phone.scheduled.keys()]).toEqual([]);
  });

  it("nothing it still answers is taken for the next server's", async () => {
    const app = await load();
    app.connect(OLD);
    const before = app.api.settings().catch((e: Error) => e.message);
    void app.loadLibrary();
    app.queueChange("2026-12-29", "plan", { kind: "start" });
    await pause(5);
    await app.leaveServer();
    app.connect(NEW);
    const now = app.api.settings();
    void app.loadLibrary();
    await pause(5);
    expect(asked.filter((x) => x.url.startsWith(NEW.url))).toHaveLength(2);
    for (const x of asked) x.reply({ from: x.url.startsWith(OLD.url) ? "old" : "new", exercises: [], kit: null, day: {}, workout: { id: "plan", date: "2026-12-29" } });
    expect(await now).toMatchObject({ from: "new" });
    expect(await before).toMatch(/has left/);
    await pause(5);
    expect(app.outbox.get()).toMatchObject({ entries: [], seen: {}, stuck: false });
  });
});
