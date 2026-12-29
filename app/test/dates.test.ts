import { afterEach, describe, expect, it } from "vitest";
import { setZone, todayKey, toKey } from "../src/dates";

afterEach(() => setZone(null));

describe("today", () => {
  // Half past six in the evening in London on the 29th.
  const now = new Date("2026-12-29T18:30:00Z");
  it("is the day where the person lives, wherever the phone is", () => {
    const seen = ["Asia/Tokyo", "Europe/London", "America/New_York", "Pacific/Kiritimati"].map((zone) => {
      setZone(zone);
      return todayKey(now);
    });
    expect(seen).toEqual(["2026-12-30", "2026-12-29", "2026-12-29", "2026-12-30"]);
  });
  it("goes by the phone when no zone is known, or it is not one", () => {
    expect(todayKey(now)).toBe(toKey(now));
    setZone("Moon/Base");
    expect(todayKey(now)).toBe(toKey(now));
  });
});
