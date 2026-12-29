// A real local D1 database and R2 bucket (run by wrangler, from test/wrangler.jsonc), with every
// migration applied, for tests of the routes and the nightly job. Nothing here can reach the
// live backend or the local one: `persist: false` keeps both in memory, made fresh each run.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { getPlatformProxy } from "wrangler";
import worker from "../src/index";

const TOKEN = "test-token";
/** Who the tests are about: made up, set up, and living in India so that days do not follow the server's clock. */
export const PERSON = { name: "Sam", height_cm: 180, birth_year: 1990, sex: "male", time_zone: "Asia/Kolkata", currency: "INR", partner: "Alex", paid_to: "Alex", set_up: "2026-12-01" };
const MIGRATIONS = new URL("../migrations/", import.meta.url);

/** A moment in India, as the backend judges days. */
export const at = (date: string, time: string) => vi.setSystemTime(new Date(`${date}T${time}:00+05:30`));

/**
 * `coach` sets a key, for files that stand in for the coach. Without one, nothing can call it.
 * `vars` are further settings the Worker is given, such as the pages' codes and PINs.
 */
export async function startBackend({ coach = false, vars = {} as Record<string, string> } = {}) {
  const proxy = await getPlatformProxy<{ DB: D1Database; BACKUPS: R2Bucket }>({
    configPath: fileURLToPath(new URL("./wrangler.jsonc", import.meta.url)),
    persist: false,
    remoteBindings: false,
  });
  const { DB, BACKUPS } = proxy.env;
  for (const file of readdirSync(MIGRATIONS).sort()) {
    const sql = readFileSync(new URL(file, MIGRATIONS), "utf8").replace(/--.*$/gm, "");
    const statements = sql.split(";").map((s) => s.trim()).filter(Boolean);
    await DB.batch(statements.map((s) => DB.prepare(s)));
  }
  const env: Record<string, unknown> = { DB, BACKUPS, APP_TOKEN: TOKEN, ...(coach ? { ANTHROPIC_API_KEY: "never-used" } : {}), ...vars };
  const tables = (await DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all<{ name: string }>()).results.map((r) => r.name);

  const ctx = () => {
    const waiting: Promise<unknown>[] = [];
    return { waiting, ctx: { waitUntil: (p: Promise<unknown>) => void waiting.push(p), passThroughOnException: () => {}, props: {} } as unknown as ExecutionContext };
  };
  const send = async (method: string, path: string, body?: unknown) => {
    const response = await worker.fetch(
      new Request(`http://local${path}`, {
        method,
        headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      env,
      ctx().ctx,
    );
    return { status: response.status, body: (await response.json()) as any };
  };

  return {
    env,
    /** A request as a browser would make it: any address, any headers, and the response as it comes. */
    raw: (url: string, init: RequestInit = {}) => worker.fetch(new Request(url, { redirect: "manual", ...init }), env as never, ctx().ctx),
    DB,
    BACKUPS,
    send,
    get: (path: string) => send("GET", path).then((r) => r.body),
    run: (sql: string, ...values: unknown[]) => DB.prepare(sql).bind(...values).run(),
    /** What the cron does at the current moment, finished before this returns. */
    async cron() {
      const { waiting, ctx: c } = ctx();
      await worker.scheduled({ cron: "", scheduledTime: Date.now(), noRetry: () => {} } as unknown as ScheduledController, env, c);
      await Promise.all(waiting);
    },
    /** An empty database again, with the starting targets and counting from `start`. */
    async reset(start = "2026-12-14") {
      await DB.batch([
        ...tables.map((t) => DB.prepare(`DELETE FROM ${t}`)),
        DB.prepare("INSERT INTO target_set (effective_from, kcal, protein_g, steps, reason) VALUES ('2026-12-01', 1900, 150, 8000, 'Starting targets')"),
        DB.prepare("INSERT INTO config (key, effective_from, body) VALUES ('program', '2026-12-01', ?)").bind(JSON.stringify({ start })),
        DB.prepare("INSERT INTO config (key, effective_from, body) VALUES ('rules', '2026-12-01', ?)").bind(JSON.stringify({ protein_floor_g: 90, stake_second_miss_inr: 400, stake_weekly_cap_inr: 2400 })),
        DB.prepare("INSERT INTO config (key, effective_from, body) VALUES ('person', '2026-12-01', ?)").bind(JSON.stringify(PERSON)),
      ]);
      for (const o of (await BACKUPS.list()).objects) await BACKUPS.delete(o.key);
    },
    stop: () => proxy.dispose(),
  };
}
export type Backend = Awaited<ReturnType<typeof startBackend>>;

/** Evidence on a day, written straight to the database. */
export const evidence = (b: Backend) => ({
  weigh: (date: string, kg = 92) => b.run("INSERT INTO day (date, weight_kg) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET weight_kg = excluded.weight_kg", date, kg),
  eat: (date: string, protein: number, key: string | null = null) =>
    b.run("INSERT INTO food_entry (date, description, quantity, kcal, protein_g, source, checklist_key) VALUES (?, 'Food', '', 400, ?, ?, ?)", date, protein, key ? "checklist" : "manual", key),
  steps: (date: string, n: number) => b.run("UPDATE day SET steps = ? WHERE date = ?", n, date),
});
