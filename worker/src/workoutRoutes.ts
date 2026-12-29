// The routes behind the workout screen: load a workout, change it one step at a time, start and
// finish it, add an extra workout, and save a workout as a routine. Also the exercise library
// and the training analytics. The rules for changes are in workouts.ts.
import { Hono } from "hono";
import { trainingAnalytics } from "./analytics";
import { plannedSets, type Brief } from "./brief";
import { Config, type Asked, kitNow, kitOn, type PlannedExercise, type PlannedSession, type Training } from "./config";
import { fitExercises } from "./swaps";
import { fetchHevyRoutines, routineFromHevy } from "./hevy";
import { aimsFrom, lastTimes, loadWorkouts } from "./history";
import {
  EQUIPMENT,
  exerciseById,
  KINDS,
  kindFor,
  LIBRARY_EXERCISES,
  loadCustoms,
  MUSCLES,
  resolveId,
  type Customs,
  type ExerciseKind,
} from "./library";
import { MAX_ROUTINES, sessionAt, sessionByKey } from "./plan";
import { cleanTraining } from "./settings";
import { isLocked, validDate } from "./status";
import { applyOp, differsFromRoutine, infoOf, type LoggedSet, type NewExercise, type Op, type SessionExercise, type WorkoutState } from "./workouts";

type Env = { DB: D1Database; HEVY_API_KEY?: string };
// The day as the app sees it; the workout routes hand it back so the rest of the screen keeps up.
type DayView = { plan: { round: number }; session_progress: { done: number; planned: number; needed_for_full: number } } & Record<string, unknown>;
type Deps = {
  todayKey: () => string;
  loadDay: (db: D1Database, date: string) => Promise<DayView>;
  reopenIfUnearned: (db: D1Database, date: string) => Promise<DayView>;
  ensurePlan: (db: D1Database, date: string) => Promise<void>;
};

/** The built-in exercises as they are sent, written out once when the server starts: it is most of a megabyte. */
const LIBRARY_TEXT = JSON.stringify(LIBRARY_EXERCISES).slice(1, -1);

const LOCKED = "That day is locked. Nothing on it can be changed after the end of the following day.";
const SET_COLUMNS = "exercise_idx, set_idx, exercise_name, exercise_id, set_type, reps, weight_kg, seconds, distance_m, took_seconds";

/** Where a workout is kept: the day's plan (brief, session_set, the day's clock) or an extra workout. */
type Stored = {
  wid: string;
  date: string;
  title: string;
  place: PlannedSession["place"];
  routine_key: string | null;
  started_at: string | null;
  finished_at: string | null;
  state: WorkoutState;
  brief: Brief | null;
};

const fromRow = (r: LoggedSet & { set_type: LoggedSet["set_type"] | null }): LoggedSet => ({ ...r, set_type: r.set_type ?? "normal" });

async function loadStored(db: D1Database, date: string, wid: string): Promise<Stored | null> {
  if (wid === "plan") {
    const [brief, day, sets] = await db.batch([
      db.prepare("SELECT body FROM brief WHERE date = ?").bind(date),
      db.prepare("SELECT session_started_at, session_finished_at FROM day WHERE date = ?").bind(date),
      db.prepare(`SELECT ${SET_COLUMNS} FROM session_set WHERE date = ? ORDER BY exercise_idx, set_idx`).bind(date),
    ]);
    const body = (brief.results[0] as { body: string } | undefined)?.body;
    if (!body) return null;
    const b = JSON.parse(body) as Brief;
    const d = day.results[0] as { session_started_at: string | null; session_finished_at: string | null } | undefined;
    return {
      wid,
      date,
      title: b.session.title,
      place: b.session.place,
      routine_key: b.key ?? null,
      started_at: d?.session_started_at ?? null,
      finished_at: d?.session_finished_at ?? null,
      // Plans from before the workout mode have no rest time.
      state: { exercises: b.session.exercises.map((e) => ({ ...e, rest_seconds: e.rest_seconds ?? (/rep/i.test(e.target) ? 90 : 0) })), sets: (sets.results as LoggedSet[]).map(fromRow) },
      brief: b,
    };
  }
  const [row, sets] = await db.batch([
    db.prepare("SELECT id, date, routine_key, title, place, exercises, started_at, finished_at FROM extra_workout WHERE id = ? AND date = ?").bind(wid, date),
    db.prepare(`SELECT ${SET_COLUMNS} FROM extra_set WHERE workout_id = ? ORDER BY exercise_idx, set_idx`).bind(wid),
  ]);
  const w = row.results[0] as
    | { id: string; date: string; routine_key: string | null; title: string; place: PlannedSession["place"]; exercises: string; started_at: string | null; finished_at: string | null }
    | undefined;
  if (!w) return null;
  return {
    wid,
    date,
    title: w.title,
    place: w.place,
    routine_key: w.routine_key,
    started_at: w.started_at,
    finished_at: w.finished_at,
    state: { exercises: JSON.parse(w.exercises), sets: (sets.results as LoggedSet[]).map(fromRow) },
    brief: null,
  };
}

const setValues = (s: LoggedSet) => [s.exercise_idx, s.set_idx, s.exercise_name, s.exercise_id, s.set_type, s.reps, s.weight_kg, s.seconds, s.distance_m, s.took_seconds];
const UPSERT_TAIL = `DO UPDATE SET exercise_name = excluded.exercise_name, exercise_id = excluded.exercise_id, set_type = excluded.set_type,
  reps = excluded.reps, weight_kg = excluded.weight_kg, seconds = excluded.seconds, distance_m = excluded.distance_m, took_seconds = excluded.took_seconds`;

/**
 * Stores a workout after one change. Ticking a set writes only that set, so two quick ticks
 * can never undo each other; any other change rewrites the exercises and every set together.
 * `mark` is written in the same transaction: the record that this change has been made.
 */
async function saveStored(db: D1Database, w: Stored, next: WorkoutState, op: Op, mark: D1PreparedStatement[]) {
  const plan = w.wid === "plan";
  const setsTable = plan ? "session_set" : "extra_set";
  const owner = plan ? "date" : "workout_id";
  const ownerValue = plan ? w.date : w.wid;
  const insert = (s: LoggedSet) =>
    db
      .prepare(`INSERT INTO ${setsTable} (${owner}, ${SET_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (${owner}, exercise_idx, set_idx) ${UPSERT_TAIL}`)
      .bind(ownerValue, ...setValues(s));
  if (op.op === "set") {
    const row = next.sets.find((s) => s.exercise_idx === op.exercise && s.set_idx === op.set);
    await db.batch([
      ...mark,
      row ? insert(row) : db.prepare(`DELETE FROM ${setsTable} WHERE ${owner} = ? AND exercise_idx = ? AND set_idx = ?`).bind(ownerValue, op.exercise, op.set),
    ]);
    return;
  }
  const exercisesWrite = plan
    ? db.prepare("UPDATE brief SET body = ? WHERE date = ?").bind(
        JSON.stringify({
          ...w.brief!,
          // The first change fixes what a full day needs at what the plan asked for.
          planned_sets: plannedSets(w.brief!),
          session: { ...w.brief!.session, exercises: next.exercises },
        }),
        w.date,
      )
    : db.prepare("UPDATE extra_workout SET exercises = ? WHERE id = ?").bind(JSON.stringify(next.exercises), w.wid);
  await db.batch([...mark, exercisesWrite, db.prepare(`DELETE FROM ${setsTable} WHERE ${owner} = ?`).bind(ownerValue), ...next.sets.map(insert)]);
}

/** The id the phone gives a change, so one sent twice is made once. */
export const opId = (v: unknown): string | null => (typeof v === "string" && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null);
/** The end of a key for something new: from the request's id, so the same request makes the same key. */
const keyEnd = (id: string | null) => id?.replace(/[^A-Za-z0-9]/g, "").toLowerCase().slice(-12) || Date.now().toString(36);
export const wasApplied = async (db: D1Database, id: string) => !!(await db.prepare("SELECT 1 AS x FROM applied_op WHERE id = ?").bind(id).first());
/** Notes that a change was made, in the same batch as the change itself. */
export const markApplied = (db: D1Database, id: string) => [
  db.prepare("INSERT INTO applied_op (id) VALUES (?)").bind(id),
  // A change is only ever sent again within a day or so.
  db.prepare("DELETE FROM applied_op WHERE at < datetime('now', '-14 days')"),
];

/**
 * When something the phone is only now able to send happened. The phone says how many seconds
 * ago, never a time, so a phone clock that is off cannot move it. At most a day back.
 */
const happenedAt = (ago: unknown, now = Date.now()): string =>
  new Date(now - (typeof ago === "number" && ago > 0 ? Math.min(ago, 86_400) * 1000 : 0)).toISOString();

const elapsed = (start: string | null, end: string | null) =>
  start ? Math.max(0, Math.round(((end ? Date.parse(end) : Date.now()) - Date.parse(start)) / 1000)) : 0;

/** What the workout screen shows: the workout, each exercise with its library facts, last time and today's aim. */
async function view(db: D1Database, w: Stored, day: DayView, today: string, customs: Customs) {
  const cfg = await Config.load(db);
  const exercises = w.state.exercises.map((e) => {
    const id = resolveId(e.name, e.id, customs);
    return { ...e, id, kind: kindFor(e, customs), info: infoOf(exerciseById(id, customs)) };
  });
  const previous = lastTimes(await loadWorkouts(db), exercises, w.date, w.wid === "plan" ? `app:${w.date}` : `extra:${w.wid}`, customs);
  const aims = aimsFrom(exercises, previous);
  const routine = w.routine_key ? sessionByKey(cfg.get("training", today), w.routine_key) : null;
  const locked = isLocked(w.date, today);
  const status = w.finished_at ? "finished" : w.started_at ? (locked ? "finished" : "active") : "planned";
  return {
    id: w.wid,
    date: w.date,
    title: w.title,
    place: w.place,
    is_plan: w.wid === "plan",
    routine_key: routine ? w.routine_key : null,
    routine_title: routine?.title ?? null,
    /** The workout no longer matches its routine, so finishing can offer to update the routine. */
    changed_from_routine: routine ? differsFromRoutine(w.state.exercises, sessionAt(routine, day.plan.round).exercises) : false,
    status,
    locked,
    started_at: w.started_at,
    finished_at: w.finished_at,
    elapsed_seconds: elapsed(w.started_at, w.finished_at),
    exercises,
    sets: w.state.sets,
    previous,
    aims,
    /** Toward a full day; only the day's plan counts. */
    progress: w.wid === "plan" ? day.session_progress : null,
  };
}
export type LiveWorkout = Awaited<ReturnType<typeof view>>;

/** A routine as saved in the plan, built from a workout as it was done. */
function asPlanned(e: SessionExercise): PlannedExercise {
  return {
    name: e.name,
    sets: e.sets,
    target: e.target,
    rest_seconds: e.rest_seconds,
    note: e.note,
    ...(e.add_kg ? { add_kg: e.add_kg } : {}),
    ...(e.id ? { id: e.id } : {}),
    ...(e.kind ? { kind: e.kind } : {}),
    ...(e.types?.some((t) => t !== "normal") ? { types: e.types } : {}),
  };
}

/**
 * The routine updated with how the workout was done. An exercise kept from the routine keeps
 * its ramp when its sets and target are still what the ramp gave for this block; changing them
 * fixes them from then on.
 */
export function updatedRoutine(routine: PlannedSession, done: SessionExercise[], block: number): PlannedSession {
  const asDone = sessionAt(routine, block).exercises;
  const exercises = done.map((e) => {
    const j = routine.exercises.findIndex((o) => o.name === e.name);
    const fresh = asPlanned(e);
    if (j === -1) return fresh;
    const orig = routine.exercises[j];
    const keepSets = asDone[j].sets === e.sets && orig.ramp?.sets;
    const keepTarget = asDone[j].target === e.target && orig.ramp?.target;
    const ramp = { ...(keepSets ? { sets: orig.ramp!.sets } : {}), ...(keepTarget ? { target: orig.ramp!.target } : {}) };
    return {
      ...fresh,
      sets: keepSets ? orig.sets : e.sets,
      target: keepTarget ? orig.target : e.target,
      ...(orig.add_kg && !fresh.add_kg ? { add_kg: orig.add_kg } : {}),
      ...(keepSets || keepTarget ? { ramp } : {}),
    };
  });
  return { ...routine, exercises };
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24) || "x";

export function workoutRoutes(deps: Deps) {
  const app = new Hono<{ Bindings: Env; Variables: Asked }>();

  const respond = async (db: D1Database, date: string, wid: string | null, reopen: boolean) => {
    const day = reopen ? await deps.reopenIfUnearned(db, date) : await deps.loadDay(db, date);
    const stored = wid ? await loadStored(db, date, wid) : null;
    return { day, workout: stored ? await view(db, stored, day, deps.todayKey(), await loadCustoms(db)) : null };
  };

  app.get("/day/:date/workouts/:wid", async (c) => {
    const { date, wid } = c.req.param();
    if (!validDate(date)) return c.json({ error: "bad date" }, 400);
    await deps.ensurePlan(c.env.DB, date);
    const stored = await loadStored(c.env.DB, date, wid);
    if (!stored) return c.json({ error: "No such workout." }, 404);
    const day = await deps.loadDay(c.env.DB, date);
    return c.json(await view(c.env.DB, stored, day, deps.todayKey(), await loadCustoms(c.env.DB)));
  });

  // One change to a workout: tick a set, add or swap an exercise, and so on (workouts.ts).
  app.post("/day/:date/workouts/:wid/op", async (c) => {
    const { date, wid } = c.req.param();
    if (!validDate(date)) return c.json({ error: "bad date" }, 400);
    if (isLocked(date, deps.todayKey())) return c.json({ error: LOCKED }, 409);
    if (date > deps.todayKey()) return c.json({ error: "That day has not come yet." }, 409);
    const op = await c.req.json<Op & { id?: unknown }>().catch(() => null);
    if (!op) return c.json({ error: "Say what to change." }, 400);
    // The phone sends a change again when it lost the answer; it may already have been made.
    const id = opId(op.id);
    if (id && (await wasApplied(c.env.DB, id))) return c.json(await respond(c.env.DB, date, wid, wid === "plan"));
    const stored = await loadStored(c.env.DB, date, wid);
    if (!stored) return c.json({ error: "No such workout." }, 404);
    const customs = await loadCustoms(c.env.DB);
    // Every exercise carries its library id, so sets are stored with it (older plans name them only).
    const withIds = { ...stored.state, exercises: stored.state.exercises.map((e) => (e.id ? e : { ...e, id: resolveId(e.name, null, customs) })) };
    const next = applyOp(withIds, op, (e: NewExercise) => kindFor(e, customs));
    if (typeof next === "string") return c.json({ error: next }, 400);
    const mark = id ? markApplied(c.env.DB, id) : [];
    try {
      await saveStored(c.env.DB, stored, { ...next, exercises: next.exercises.map((e) => (e.id ? e : { ...e, id: resolveId(e.name, null, customs) })) }, op, mark);
    } catch (error) {
      // Both copies arrived at once: the other one was saved and this one changed nothing.
      if (!id || !(await wasApplied(c.env.DB, id))) throw error;
    }
    // A closed day whose sets no longer earn it is reopened.
    return c.json(await respond(c.env.DB, date, wid, wid === "plan"));
  });

  // Starts a workout, or resumes a finished one with the clock carrying on from where it stopped.
  app.post("/day/:date/workouts/:wid/:action{start|finish}", async (c) => {
    const { date, wid, action } = c.req.param();
    if (!validDate(date)) return c.json({ error: "bad date" }, 400);
    if (isLocked(date, deps.todayKey())) return c.json({ error: LOCKED }, 409);
    if (date > deps.todayKey()) return c.json({ error: "That day has not happened yet." }, 409);
    const stored = await loadStored(c.env.DB, date, wid);
    if (!stored) return c.json({ error: "No such workout." }, 404);
    const body = await c.req.json<{ ago_seconds?: unknown }>().catch(() => null);
    const now = happenedAt(body?.ago_seconds);
    const db = c.env.DB;
    if (action === "start") {
      const { started_at, finished_at } = stored;
      // The gap while it sat finished is not counted as training.
      const start = started_at && finished_at ? new Date(Date.parse(started_at) + Math.max(0, Date.parse(now) - Date.parse(finished_at))).toISOString() : (started_at ?? now);
      await (wid === "plan"
        ? db
            .prepare(
              `INSERT INTO day (date, session_started_at) VALUES (?1, ?2)
               ON CONFLICT (date) DO UPDATE SET session_started_at = ?2, session_finished_at = NULL, updated_at = datetime('now')`,
            )
            .bind(date, start)
        : db.prepare("UPDATE extra_workout SET started_at = ?, finished_at = NULL WHERE id = ?").bind(start, wid)
      ).run();
    } else {
      if (!stored.started_at) return c.json({ error: "The workout has not been started." }, 409);
      // Finished already: this is the same press sent again, and the first time stands.
      if (stored.finished_at) return c.json(await respond(db, date, wid, false));
      // A finish worked out from "seconds ago" can never land before the start.
      const end = now > stored.started_at ? now : stored.started_at;
      if (wid !== "plan" && !stored.state.sets.length) {
        // An extra workout finished with nothing logged was never done.
        await db.batch([db.prepare("DELETE FROM extra_workout WHERE id = ?").bind(wid), db.prepare("DELETE FROM extra_set WHERE workout_id = ?").bind(wid)]);
        return c.json(await respond(db, date, null, false));
      }
      await (wid === "plan"
        ? db.prepare("UPDATE day SET session_finished_at = ?, updated_at = datetime('now') WHERE date = ?").bind(end, date)
        : db.prepare("UPDATE extra_workout SET finished_at = ? WHERE id = ?").bind(end, wid)
      ).run();
    }
    return c.json(await respond(db, date, wid, false));
  });

  // Throws away an extra workout and its sets. The day's plan is changed on the plan route instead.
  app.delete("/day/:date/workouts/:wid", async (c) => {
    const { date, wid } = c.req.param();
    if (!validDate(date)) return c.json({ error: "bad date" }, 400);
    if (wid === "plan") return c.json({ error: "Today's plan is changed, not deleted." }, 409);
    if (isLocked(date, deps.todayKey())) return c.json({ error: LOCKED }, 409);
    // Sets go only with a workout of this day, so naming another day's workout deletes nothing.
    const gone = await c.env.DB.prepare("DELETE FROM extra_workout WHERE id = ? AND date = ?").bind(wid, date).run();
    if (gone.meta.changes) await c.env.DB.prepare("DELETE FROM extra_set WHERE workout_id = ?").bind(wid).run();
    return c.json(await respond(c.env.DB, date, null, false));
  });

  // An extra workout, from a routine or empty, started straight away. It never counts toward closing the day.
  app.post("/day/:date/extras", async (c) => {
    const date = c.req.param("date");
    if (!validDate(date)) return c.json({ error: "bad date" }, 400);
    const today = deps.todayKey();
    if (isLocked(date, today)) return c.json({ error: LOCKED }, 409);
    if (date > today) return c.json({ error: "That day has not happened yet." }, 409);
    const body = await c.req.json<{ key?: unknown; id?: unknown }>().catch(() => null);
    // The phone names the workout, so one asked for again after a lost answer is not a second one.
    const named = opId(body?.id);
    const made = async () => !!named && !!(await c.env.DB.prepare("SELECT 1 AS x FROM extra_workout WHERE id = ? AND date = ?").bind(named, date).first());
    if (await made()) return c.json(await respond(c.env.DB, date, named, false));
    const cfg = c.get("cfg");
    const routine = typeof body?.key === "string" ? sessionByKey(cfg.get("training", today), body.key) : null;
    if (body?.key != null && !routine) return c.json({ error: "No such routine." }, 404);
    const day = await deps.loadDay(c.env.DB, date);
    const id = named ?? crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    // A routine done as an extra is fitted to what the person has on that day, as the plan's sessions are.
    const now = kitNow(cfg, date);
    const exercises = routine ? fitExercises(sessionAt(routine, day.plan.round).exercises, now?.has ?? null, now ? await loadCustoms(c.env.DB) : undefined) : [];
    await c.env.DB.prepare(
      "INSERT INTO extra_workout (id, date, routine_key, title, place, exercises, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(id, date, routine?.key ?? null, routine?.title ?? "Workout", routine?.place ?? "anywhere", JSON.stringify(exercises), new Date().toISOString())
      .run()
      .catch(async (error) => {
        // Both copies arrived at once: the other one made it.
        if (!(await made())) throw error;
      });
    return c.json(await respond(c.env.DB, date, id, false));
  });

  // Saves a workout as it was done: over the routine it came from, or as a new routine.
  app.post("/day/:date/workouts/:wid/routine", async (c) => {
    const { date, wid } = c.req.param();
    if (!validDate(date)) return c.json({ error: "bad date" }, 400);
    const body = await c.req.json<{ mode?: unknown; title?: unknown; id?: unknown }>().catch(() => null);
    const stored = await loadStored(c.env.DB, date, wid);
    if (!stored) return c.json({ error: "No such workout." }, 404);
    if (!stored.state.exercises.length) return c.json({ error: "Add an exercise first." }, 409);
    const today = deps.todayKey();
    const cfg = c.get("cfg");
    const training = cfg.get("training", today);
    const day = await deps.loadDay(c.env.DB, date);
    let next: Training;
    let key: string;
    if (body?.mode === "update") {
      const routine = stored.routine_key ? sessionByKey(training, stored.routine_key) : null;
      if (!routine) return c.json({ error: "This workout did not come from a routine." }, 409);
      // Its exercises may be stand-ins, which must not replace the routine's own.
      if (kitNow(cfg, date)) return c.json({ error: "This workout was fitted to what you have right now, so saving it over the routine would replace your usual exercises. Save it as a new routine instead." }, 409);
      key = routine.key;
      next = { ...training, sessions: training.sessions.map((s) => (s.key === key ? updatedRoutine(s, stored.state.exercises, day.plan.round) : s)) };
    } else if (body?.mode === "new") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      if (!title || title.length > 60) return c.json({ error: "Give the routine a name of up to 60 characters." }, 400);
      const named = opId(body.id);
      key = `r_${slug(title)}_${keyEnd(named)}`;
      // Asked for again because the answer was lost: it is there already.
      if (named && training.sessions.some((s) => s.key === key)) return c.json({ key, ...(await respond(c.env.DB, date, wid, false)) });
      // How long it takes is the routine it came from, else about two and a half minutes a set;
      // never this session's clock, which a workout cut short would set far too low.
      const source = stored.routine_key ? sessionByKey(training, stored.routine_key) : null;
      const sets = stored.state.exercises.reduce((n, e) => n + e.sets, 0);
      const minutes = source?.minutes ?? Math.min(180, Math.max(10, Math.round((sets * 2.5) / 5) * 5));
      next = { ...training, sessions: [...training.sessions, { key, title, place: stored.place, minutes, exercises: stored.state.exercises.map(asPlanned) }] };
    } else {
      return c.json({ error: "Say whether to update the routine or save a new one." }, 400);
    }
    const cleaned = cleanTraining(next);
    if (typeof cleaned === "string") return c.json({ error: cleaned }, 400);
    await c.env.DB.prepare(
      "INSERT INTO config (key, effective_from, body) VALUES ('training', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')",
    )
      .bind(today, JSON.stringify(cleaned))
      .run();
    return c.json({ key, ...(await respond(c.env.DB, date, wid, false)) });
  });

  // Copies their Hevy routines into their own routines. A routine imported before is updated in
  // place (its key comes from Hevy's id); one deleted in Hevy stays here. Never touches the order.
  app.post("/hevy/routines/import", async (c) => {
    if (!c.env.HEVY_API_KEY) return c.json({ error: "No Hevy key is set." }, 503);
    let found: Awaited<ReturnType<typeof fetchHevyRoutines>>;
    try {
      found = await fetchHevyRoutines(c.env.HEVY_API_KEY);
    } catch (e) {
      return c.json({ error: `Hevy did not answer: ${(e as Error).message}` }, 502);
    }
    const today = deps.todayKey();
    const cfg = c.get("cfg");
    const training = cfg.get("training", today);
    const sessions = [...training.sessions];
    const added: string[] = [];
    const updated: string[] = [];
    const skipped: string[] = [];
    for (const { routine, folder } of found) {
      const r = routineFromHevy(routine, folder);
      if (!r) continue;
      const at = sessions.findIndex((s) => s.key === r.key);
      if (at >= 0) {
        sessions[at] = r;
        updated.push(r.title);
      } else if (sessions.length < MAX_ROUTINES) {
        sessions.push(r);
        added.push(r.title);
      } else {
        skipped.push(r.title);
      }
    }
    if (added.length || updated.length) {
      const cleaned = cleanTraining({ ...training, sessions });
      if (typeof cleaned === "string") return c.json({ error: cleaned }, 400);
      await c.env.DB.prepare(
        "INSERT INTO config (key, effective_from, body) VALUES ('training', ?, ?) ON CONFLICT (key, effective_from) DO UPDATE SET body = excluded.body, updated_at = datetime('now')",
      )
        .bind(today, JSON.stringify(cleaned))
        .run();
    }
    return c.json({ found: found.length, added, updated, skipped });
  });

  // The whole library with their own exercises, and what the person has at each place.
  app.get("/library", async (c) => {
    const customs = await loadCustoms(c.env.DB);
    const cfg = c.get("cfg");
    const mine = [...customs.values()].map((e) => `,${JSON.stringify(e)}`).join("");
    return c.body(`{"exercises":[${LIBRARY_TEXT}${mine}],"kit":${JSON.stringify(kitOn(cfg, deps.todayKey()))}}`, 200, { "Content-Type": "application/json" });
  });

  app.post("/library/custom", async (c) => {
    const v = await c.req.json<{ id?: unknown; name?: unknown; kind?: unknown; equipment?: unknown; primary?: unknown; secondary?: unknown }>().catch(() => null);
    const name = typeof v?.name === "string" ? v.name.trim() : "";
    const list = <T extends string>(x: unknown, allowed: readonly T[]): x is T[] => Array.isArray(x) && x.length <= allowed.length && x.every((y) => allowed.includes(y));
    if (!name || name.length > 60) return c.json({ error: "Give the exercise a name of up to 60 characters." }, 400);
    if (!KINDS.includes(v!.kind as ExerciseKind)) return c.json({ error: "Say how it is logged." }, 400);
    if (!list(v!.equipment, EQUIPMENT) || !list(v!.primary, MUSCLES) || !list(v!.secondary ?? [], MUSCLES)) return c.json({ error: "Pick equipment and muscles from the lists." }, 400);
    if (!(v!.primary as string[]).length) return c.json({ error: "Pick at least one muscle it mainly works." }, 400);
    const id = `c_${slug(name)}_${keyEnd(opId(v!.id))}`;
    await c.env.DB.prepare("INSERT INTO custom_exercise (id, name, kind, equipment, primary_muscles, secondary_muscles) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING")
      .bind(id, name, v!.kind, JSON.stringify(v!.equipment), JSON.stringify(v!.primary), JSON.stringify(v!.secondary ?? []))
      .run();
    return c.json({ exercise: (await loadCustoms(c.env.DB)).get(id) });
  });

  app.get("/analytics", async (c) => {
    const weeks = Math.max(1, Math.min(Math.floor(Number(c.req.query("weeks") ?? 12)) || 12, 52));
    return c.json(trainingAnalytics(await loadWorkouts(c.env.DB), deps.todayKey(), weeks, await loadCustoms(c.env.DB)));
  });

  return app;
}
