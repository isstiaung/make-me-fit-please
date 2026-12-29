// Backups: everything on record as one document, for the Export button, the restore script and
// the copy kept every week in Cloudflare R2. Photos are never part of it: they
// do not leave the phone.
import { Hono } from "hono";
import { validZone } from "./clock";
import { DEFAULTS } from "./config";

/** Every table that holds their data. Export writes them all; restore replaces them all. */
export const BACKUP_TABLES = [
  "day",
  "food_entry",
  "habit_tick",
  "brief",
  "session_set",
  "measurement",
  "benchmark",
  "review",
  "target_set",
  "stake_settlement",
  "config",
  "summary",
  "hevy_workout",
  "activity",
  "supplement_dose",
  "skip",
  "extra_workout",
  "extra_set",
  "custom_exercise",
  "fast",
];

type Row = Record<string, unknown>;
const read = (v: unknown): unknown => {
  try {
    return typeof v === "string" ? JSON.parse(v) : undefined;
  } catch {
    return undefined;
  }
};
const isObject = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown) => Array.isArray(read(v));
const object = (v: unknown) => isObject(read(v));
/** A plan for a day, which every screen reads the exercises of. */
const plan = (v: unknown) => {
  const session = (read(v) as { session?: Row } | null | undefined)?.session;
  return isObject(session) && Array.isArray(session.exercises);
};
/** A setting has to be the same kind of thing as its default: a list, or an object whose parts match. */
const setting = (v: unknown, row: Row) => {
  const value = read(v);
  const usual = (DEFAULTS as Record<string, unknown>)[String(row.key)];
  // One from a version that knew more is kept and never read.
  if (usual === undefined) return value !== undefined;
  if (Array.isArray(usual)) return Array.isArray(value);
  if (!isObject(value)) return false;
  if (row.key === "person" && value.time_zone !== undefined && !validZone(value.time_zone)) return false;
  return Object.entries(usual as Row).every(([k, d]) => value[k] === undefined || d === null || value[k] === null || (typeof value[k] === typeof d && Array.isArray(value[k]) === Array.isArray(d)));
};

/** The columns that hold JSON, and whether a value in one can be read. */
export const BACKUP_JSON: Record<string, Record<string, (value: unknown, row: Row) => boolean>> = {
  brief: { body: plan },
  review: { body: object },
  config: { body: setting },
  summary: { body: (v) => read(v) !== undefined },
  hevy_workout: { exercises: list },
  extra_workout: { exercises: list },
  custom_exercise: { equipment: list, primary_muscles: list, secondary_muscles: list },
};

/** Where weekly copies live: one file per Monday, never overwritten by another week and never deleted by the app. */
const PREFIX = "weekly/";

/** Everything on record. All tables are read in one transaction, so the copy is of one moment. */
export async function exportAll(db: D1Database) {
  const results = await db.batch(BACKUP_TABLES.map((t) => db.prepare(`SELECT * FROM ${t}`)));
  const data = Object.fromEntries(BACKUP_TABLES.map((t, n) => [t, results[n].results]));
  return { exported_at: new Date().toISOString(), version: 1, ...data };
}

/** Saves this week's copy, in the same form the restore script reads. Returns its name and size. */
export async function saveBackup(db: D1Database, bucket: R2Bucket, today: string): Promise<{ key: string; size: number }> {
  const key = `${PREFIX}fit-${today}.json`;
  const saved = await bucket.put(key, JSON.stringify(await exportAll(db)), { httpMetadata: { contentType: "application/json" } });
  return { key, size: saved.size };
}

type Env = { DB: D1Database; BACKUPS?: R2Bucket };

export function backupRoutes() {
  const app = new Hono<{ Bindings: Env }>();

  // When the last weekly copy was made, so Settings can show that it is still happening.
  app.get("/backups", async (c) => {
    if (!c.env.BACKUPS) return c.json({ on: false, count: 0, last: null });
    const found: R2Object[] = [];
    let cursor: string | undefined;
    do {
      const page = await c.env.BACKUPS.list({ prefix: PREFIX, cursor });
      found.push(...page.objects);
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
    // Named by date, so the last name is the newest.
    const last = found.sort((a, b) => a.key.localeCompare(b.key)).at(-1);
    return c.json({ on: true, count: found.length, last: last ? { saved_at: last.uploaded.toISOString(), size: last.size } : null });
  });

  return app;
}
