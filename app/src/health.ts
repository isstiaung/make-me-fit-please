import { Platform } from "react-native";
import { api, type Day } from "./api";
import { shift, toKey } from "./dates";
import type { HealthState } from "./watchLink";

// Sleep and steps come from the watch through Android Health Connect. Garmin Connect has to
// be set to share with Health Connect for anything to appear here.
type HealthConnect = typeof import("react-native-health-connect");

const PERMISSIONS = [
  { accessType: "read", recordType: "Steps" },
  { accessType: "read", recordType: "SleepSession" },
] as const;

/** Asked for separately, so sleep and steps keep working for someone who has not allowed these yet. */
const ACTIVITY_PERMISSIONS = [
  { accessType: "read", recordType: "ExerciseSession" },
  { accessType: "read", recordType: "Distance" },
] as const;

export type { HealthState };

function load(): HealthConnect | null {
  if (Platform.OS !== "android") return null;
  // Loaded lazily so the browser preview does not pull in Android-only code.
  return require("react-native-health-connect") as HealthConnect;
}

async function ready(hc: HealthConnect): Promise<boolean> {
  const status = await hc.getSdkStatus();
  if (status !== hc.SdkAvailabilityStatus.SDK_AVAILABLE) return false;
  return hc.initialize();
}

async function hasAccess(hc: HealthConnect, wanted: readonly { recordType: string }[] = PERMISSIONS): Promise<boolean> {
  const granted = await hc.getGrantedPermissions();
  return wanted.every((p) =>
    granted.some((g) => "recordType" in g && g.recordType === p.recordType && g.accessType === "read"),
  );
}

export async function healthState(): Promise<HealthState> {
  const hc = load();
  if (!hc) return "unsupported";
  try {
    if (!(await ready(hc))) return "unsupported";
    return (await hasAccess(hc)) ? "connected" : "needs_permission";
  } catch {
    return "unsupported";
  }
}

/** Shows the Health Connect permission screen. Returns true if both permissions were granted. */
export async function connectHealth(): Promise<boolean> {
  const hc = load();
  if (!hc || !(await ready(hc))) return false;
  await hc.requestPermission([...PERMISSIONS]);
  return hasAccess(hc);
}

const COVERS_GROUND = /^(running|walking|hiking|biking|rowing|swimming|skating|skiing|wheelchair)/;

/** Whether runs, walks and games from the watch can be read. Only meaningful once sleep and steps are connected. */
export async function activityState(): Promise<HealthState> {
  const hc = load();
  if (!hc) return "unsupported";
  try {
    if (!(await ready(hc))) return "unsupported";
    return (await hasAccess(hc, ACTIVITY_PERMISSIONS)) ? "connected" : "needs_permission";
  } catch {
    return "unsupported";
  }
}

/** Shows the Health Connect permission screen for workouts. Returns true if they were allowed. */
export async function connectActivities(): Promise<boolean> {
  const hc = load();
  if (!hc || !(await ready(hc))) return false;
  await hc.requestPermission([...PERMISSIONS, ...ACTIVITY_PERMISSIONS]);
  return hasAccess(hc, ACTIVITY_PERMISSIONS);
}

/**
 * Sends the last week of watch sessions to the backend, which keeps one copy of each. Returns
 * true if any ticked an item in a day's plan, so the day on screen should be reloaded.
 */
export async function syncActivities(): Promise<boolean> {
  const hc = load();
  if (!hc || !(await ready(hc)) || !(await hasAccess(hc, ACTIVITY_PERMISSIONS))) return false;
  const now = new Date();
  const { records } = await hc.readRecords("ExerciseSession", {
    timeRangeFilter: { operator: "between", startTime: new Date(now.getTime() - 7 * 86_400_000).toISOString(), endTime: now.toISOString() },
  });
  if (!records.length) return false;
  // The library names each kind of exercise by a number; the backend wants the name.
  const nameOf = new Map(Object.entries(hc.ExerciseType).map(([name, id]) => [id as number, name.toLowerCase()]));
  const activities = await Promise.all(
    records
      .filter((r) => r.metadata?.id)
      .map(async (r) => {
        const type = nameOf.get(r.exerciseType) ?? "other_workout";
        // Only sessions that are about covering ground get a distance; steps taken during a
        // strength session or a game are not one.
        const distance = COVERS_GROUND.test(type)
          ? await hc
              .aggregateRecord({ recordType: "Distance", timeRangeFilter: { operator: "between", startTime: r.startTime, endTime: r.endTime } })
              .then((d) => d.DISTANCE?.inMeters ?? null)
              .catch(() => null)
          : null;
        return {
          id: r.metadata!.id!,
          type,
          title: r.title ?? undefined,
          started_at: r.startTime,
          ended_at: r.endTime,
          distance_m: distance && distance > 0 ? distance : null,
          source: r.metadata?.dataOrigin ?? undefined,
        };
      }),
  );
  const result = await api.syncActivities(activities);
  // Only something new changes what is on screen.
  return result.added > 0 || result.ticked > 0;
}

const dayBounds = (key: string) => {
  const [y, m, d] = key.split("-").map(Number);
  return { start: new Date(y, m - 1, d), end: new Date(y, m - 1, d + 1) };
};

async function stepsOn(hc: HealthConnect, key: string): Promise<number | null> {
  const { start, end } = dayBounds(key);
  const result = await hc.aggregateRecord({
    recordType: "Steps",
    timeRangeFilter: { operator: "between", startTime: start.toISOString(), endTime: end.toISOString() },
  });
  // No records at all also comes back as zero, and a missing value must never be saved as zero.
  return typeof result.COUNT_TOTAL === "number" && result.COUNT_TOTAL > 0 ? result.COUNT_TOTAL : null;
}

/** The main sleep that ended on `key`: the longest session ending between 03:00 and 15:00 that day. */
async function sleepEndingOn(hc: HealthConnect, key: string) {
  const { start } = dayBounds(key);
  const from = new Date(start.getTime() - 8 * 3600_000); // 16:00 the day before
  const to = new Date(start.getTime() + 15 * 3600_000);
  const { records } = await hc.readRecords("SleepSession", {
    timeRangeFilter: { operator: "between", startTime: from.toISOString(), endTime: to.toISOString() },
  });
  const earliestEnd = start.getTime() + 3 * 3600_000;
  let best: { hours: number; lightsOut: string } | null = null;
  for (const r of records) {
    const begin = new Date(r.startTime).getTime();
    const finish = new Date(r.endTime).getTime();
    if (finish < earliestEnd) continue;
    const awake = (r.stages ?? [])
      .filter((s) => s.stage === hc.SleepStageType.AWAKE || s.stage === hc.SleepStageType.OUT_OF_BED)
      .reduce((ms, s) => ms + (new Date(s.endTime).getTime() - new Date(s.startTime).getTime()), 0);
    const hours = Math.round(((finish - begin - awake) / 3600_000) * 10) / 10;
    if (hours < 1) continue;
    if (!best || hours > best.hours) {
      const t = new Date(begin);
      best = {
        hours,
        lightsOut: `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`,
      };
    }
  }
  return best;
}

/**
 * Reads last night's sleep and the step counts for today and yesterday, and saves whatever
 * changed. Returns today's updated day, or null if there was nothing to save or no access.
 */
export async function syncHealth(today: Day): Promise<Day | null> {
  const hc = load();
  if (!hc || today.date !== toKey(new Date())) return null;
  if (!(await ready(hc)) || !(await hasAccess(hc))) return null;

  const yesterday = shift(today.date, -1);
  const [steps, sleep, stepsYesterday] = await Promise.all([
    stepsOn(hc, today.date),
    sleepEndingOn(hc, today.date),
    stepsOn(hc, yesterday),
  ]);

  // Yesterday's count is only final once the day is over, so it is written again today.
  if (stepsYesterday != null && stepsYesterday > 0) {
    await api.setHealth(yesterday, { steps: stepsYesterday }).catch(() => {});
  }

  const update: { steps?: number; sleep_hours?: number; lights_out?: string } = {};
  if (steps != null && steps !== today.steps) update.steps = steps;
  if (sleep && (sleep.hours !== today.sleep_hours || sleep.lightsOut !== today.lights_out)) {
    update.sleep_hours = sleep.hours;
    update.lights_out = sleep.lightsOut;
  }
  if (!Object.keys(update).length) return null;
  return api.setHealth(today.date, update);
}
