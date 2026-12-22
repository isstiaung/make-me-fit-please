// Backups: everything on record as one document, for the Export button, the restore script and
// the copy kept every week in Cloudflare R2. Photos are never part of it: they
// do not leave the phone.
import { Hono } from "hono";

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
