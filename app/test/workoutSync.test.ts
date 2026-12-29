// The sending of workout changes, with a stand-in for the network and the phone's files.
import { beforeEach, describe, expect, it, vi } from "vitest";

const phone = vi.hoisted(() => ({ files: new Map<string, string>() }));
vi.mock("../src/connection", () => ({ connection: () => ({ url: "http://server.test", key: "k" }), stillOn: () => true, rememberUnits: () => {} }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "doc" },
  File: class {
    constructor(_dir: string, public name: string) {}
    get exists() {
      return phone.files.has(this.name);
    }
    create() {
      phone.files.set(this.name, "");
    }
    writeSync(text: string) {
      phone.files.set(this.name, text);
    }
    delete() {
      phone.files.delete(this.name);
    }
    moveSync(to: { name: string }) {
      phone.files.set(to.name, phone.files.get(this.name)!);
      phone.files.delete(this.name);
    }
    textSync() {
      return phone.files.get(this.name)!;
    }
  },
}));

type Sent = { path: string; body: any };
/** A backend that makes each change once by its id, as the real one does. */
let sent: Sent[];
let made: string[];
let answer: (s: Sent) => "ok" | "offline" | "lost" | number;
beforeEach(() => {
  phone.files.clear();
  sent = [];
  made = [];
  answer = () => "ok";
  vi.useFakeTimers();
  vi.resetModules();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const s = { path: url.replace(/^.*\/workouts\//, ""), body: init.body ? JSON.parse(init.body as string) : null };
    const what = answer(s);
    if (what === "offline") throw new TypeError("Network request failed");
    sent.push(s);
    if (typeof what === "number") return new Response(JSON.stringify({ error: "No." }), { status: what });
    if (!s.body?.id || !made.includes(s.body.id)) made.push(s.body?.id ?? s.path);
    if (what === "lost") throw new TypeError("Network request failed");
    return new Response(JSON.stringify({ day: { date: "2026-12-22" }, workout: { id: "plan", date: "2026-12-22", status: "active", sets: [] } }));
  });
});
/** The app as freshly opened: its memory is new, the phone's files are not. */
const open = async () => {
  vi.resetModules();
  return import("../src/workoutSync");
};
const tick = (set: number) => ({ kind: "op", op: { op: "set", exercise: 0, set, done: true } }) as const;
const saved = () => JSON.parse(phone.files.get("workout-changes.json") ?? "[]") as { op?: { set: number }; kind: string }[];

describe("sending workout changes", () => {
  it("counts every refused change, not only the last, until the message is dismissed", async () => {
    answer = () => 409;
    const app = await open();
    for (const n of [0, 1, 2]) app.queueChange("2026-12-22", "plan", tick(n));
    await app.flush();
    expect(app.outbox.get().refused).toMatch(/^3 changes/);
    app.clearRefused();
    app.queueChange("2026-12-22", "plan", tick(3));
    await app.flush();
    expect(app.outbox.get().refused).toMatch(/^A change/);
  });

  it("finds its changes when the app was closed half way through saving them", async () => {
    answer = () => "offline";
    const before = await open();
    before.queueChange("2026-12-22", "plan", tick(0));
    await before.flush();
    phone.files.set("workout-changes.json.new", phone.files.get("workout-changes.json")!);
    phone.files.delete("workout-changes.json");
    expect((await open()).outbox.get().entries).toHaveLength(1);
  });

  it("asks for the same extra workout again after a lost answer, and for a new one after an answer", async () => {
    answer = () => "lost";
    const app = await open();
    await expect(app.startExtra("2026-12-22", null)).rejects.toThrow();
    answer = () => "ok";
    await app.startExtra("2026-12-22", null);
    await app.startExtra("2026-12-22", null);
    const ids = sent.map((s) => s.body.id);
    expect([ids[0] === ids[1], ids[1] === ids[2]]).toEqual([true, false]);
  });

  it("keeps nothing for a server the phone has left", async () => {
    answer = () => "offline";
    const app = await open();
    app.queueChange("2026-12-22", "plan", tick(0));
    await app.flush();
    app.forgetWorkouts();
    expect([app.outbox.get().entries, phone.files.size]).toEqual([[], 0]);
  });

  it("sends them in order, one at a time, and leaves nothing behind", async () => {
    const app = await open();
    for (const n of [0, 1, 2]) app.queueChange("2026-12-22", "plan", tick(n));
    expect(saved()).toHaveLength(3);
    expect(await app.flush()).toBe(true);
    expect(sent.map((s) => s.body.set)).toEqual([0, 1, 2]);
    expect([saved(), app.outbox.get().entries]).toEqual([[], []]);
  });

  it("keeps them through no signal and the app being closed, and dates the finish to when it was pressed", async () => {
    answer = () => "offline";
    const before = await open();
    before.queueChange("2026-12-22", "plan", tick(0));
    before.queueChange("2026-12-22", "plan", { kind: "finish" });
    expect(await before.flush()).toBe(false);
    expect(before.outbox.get().stuck).toBe(true);
    await expect(before.settled()).rejects.toThrow(/waiting for a connection/);

    vi.setSystemTime(Date.now() + 600_000);
    answer = () => "ok";
    const after = await open();
    expect(after.outbox.get().entries).toHaveLength(2);
    await after.settled();
    expect(sent.map((s) => s.path)).toEqual(["plan/op", "plan/finish"]);
    expect(sent[1].body.ago_seconds).toBe(600);
  });

  it("tries again by itself, with the same id when only the answer was lost", async () => {
    let first = true;
    answer = () => (first ? ((first = false), "lost") : "ok");
    const app = await open();
    app.queueChange("2026-12-22", "plan", tick(0));
    await app.flush();
    expect(app.outbox.get().entries).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(app.outbox.get()).toMatchObject({ entries: [], stuck: false });
    expect(sent).toHaveLength(2);
    expect(made).toHaveLength(1);
  });

  it("says what was refused and carries on with the rest", async () => {
    answer = (s) => (s.body.set === 0 ? 400 : "ok");
    const app = await open();
    const days: string[] = [];
    app.onWorkoutDay((d) => days.push(d.date));
    app.queueChange("2026-12-22", "plan", tick(0));
    app.queueChange("2026-12-22", "plan", tick(1));
    expect(await app.flush()).toBe(true);
    expect(app.outbox.get().refused).toBe("A change to your workout was not saved. No.");
    expect(sent.at(-1)!.body.set).toBe(1);
    expect(days).toEqual(["2026-12-22"]);
  });

  it("gives up waiting on a signal that is there but dead", async () => {
    vi.stubGlobal("fetch", (_: string, init: RequestInit) => new Promise((_done, fail) => init.signal!.addEventListener("abort", () => fail(new Error("aborted")))));
    const app = await open();
    app.queueChange("2026-12-22", "plan", tick(0));
    const done = app.flush();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await done).toBe(false);
    expect(app.outbox.get().entries).toHaveLength(1);
  });
});
