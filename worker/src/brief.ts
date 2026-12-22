import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { RefusedError, type Credentials, makeClient } from "./claude";
import type { SessionExercise } from "./workouts";

/** What the coach writes each morning. The session itself comes from the plan (plan.ts), never from the coach. */
export const NoteSchema = z.object({
  opening: z
    .string()
    .describe("One or two sentences reacting to yesterday and this morning's numbers"),
  focus: z.string().describe("The single most important thing today, one sentence"),
  protein_plan: z
    .string()
    .describe("One or two sentences on how to hit today's protein target with their usual foods"),
});
export type Note = z.infer<typeof NoteSchema>;

/**
 * A day's plan as stored: the session (copied from the training plan when the day was first
 * opened, or chosen instead) and the coach's note, empty until it is written. Plans from before
 * the training plan have no key and were written whole by the coach.
 */
export type Brief = Note & {
  key?: string;
  /**
   * The sets the plan asked for, fixed when the plan was set, so changing the workout while
   * doing it never changes what a full day needs. Missing on older plans, where
   * the session's own sets are the count.
   */
  planned_sets?: number;
  session: { title: string; place: "gym" | "home" | "park" | "anywhere"; minutes: number; exercises: SessionExercise[] };
};

/** Working sets in a list of exercises: every set except those marked as warm-ups. */
export const workingSetCount = (exercises: { sets: number; types?: string[] }[]): number =>
  exercises.reduce((n, e) => n + Array.from({ length: e.sets }, (_, i) => e.types?.[i] ?? "normal").filter((t) => t !== "warmup").length, 0);

/** The sets a day's plan asks for, for the full-day rule. Warm-ups never count, so they are not asked for either. */
export const plannedSets = (b: Brief): number => b.planned_sets ?? workingSetCount(b.session.exercises);

const SYSTEM = `(These instructions were written about one person, and are removed.)`;

export type BriefContext = {
  date: string;
  weekday: string;
  weight_kg: number | null;
  weight_avg_7d: number | null;
  /** Calories across this week: what has carried over and what today's number should be. */
  week_budget: { target_kcal: number; carried_kcal: number; days_left: number; suggested_today_kcal: number };
  /** Who the person is, their goal, equipment, diet and schedule, from Settings. */
  profile: string;
  /** From the watch. Null when it has not synced yet. */
  last_night: { sleep_hours: number | null; lights_out: string | null };
  targets: { kcal: number; protein_g: number; steps: number };
  /** Set once the person is maintaining: the band their 7-day average should stay inside. Null while losing weight. */
  maintenance: { since: string; hold_kg: number; low_kg: number; high_kg: number; position: string } | null;
  /** What their watch has already recorded today, before this brief. */
  watch_today: string[];
  misses_before_today: number;
  floors_this_week: number;
  streak: number;
  /** Today's session from the plan, with what to aim for on each exercise. */
  session_today: { title: string; exercises: string[] };
  /** The next few days of the plan, as "Tuesday: Easy run". */
  coming_up: string[];
  history: {
    date: string;
    weekday: string;
    weight_kg: number | null;
    day_type: string;
    kcal: number;
    protein_g: number;
    planned_session: string | null;
    /** Daily habits the person ticked. */
    habits_done: string[];
    /** Supplement doses confirmed that day, as "4 of 5". Null when none were due. */
    supplements_taken: string | null;
    /** What the person chose to skip that day, in words. */
    skipped: string[];
    steps: number | null;
    sleep_hours: number | null;
    lights_out: string | null;
    sets_done: number;
    sets_planned: number;
    /** The plan's working sets as logged, exercise by exercise. */
    logged: string[];
    /** Workouts besides the plan, each with its sets. */
    extra_workouts: string[];
    /** Runs, walks and games their watch recorded that day. */
    from_watch: string[];
  }[];
};

export async function writeNote(creds: Credentials, ctx: BriefContext): Promise<Note> {
  const client = makeClient(creds);
  const response = await client.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    system: `${SYSTEM}\n\n${ctx.profile}`,
    messages: [
      {
        role: "user",
        content: `Write today's note.\n\n<today>\n${JSON.stringify(
          {
            date: ctx.date,
            weekday: ctx.weekday,
            weight_kg: ctx.weight_kg,
            weight_avg_7d: ctx.weight_avg_7d,
            last_night_sleep_hours: ctx.last_night.sleep_hours,
            last_night_lights_out: ctx.last_night.lights_out,
            targets: ctx.targets,
            ...(ctx.watch_today.length ? { already_done_today_from_watch: ctx.watch_today } : {}),
            ...(ctx.maintenance ? { maintenance: ctx.maintenance } : {}),
            calories_this_week: ctx.week_budget,
            todays_session: ctx.session_today,
            coming_up: ctx.coming_up,
            streak_days: ctx.streak,
            consecutive_misses_before_today: ctx.misses_before_today,
            emergency_floors_used_this_week: ctx.floors_this_week,
          },
          null,
          1,
        )}\n</today>\n\n<last_7_days>\n${
          ctx.history.length ? JSON.stringify(ctx.history, null, 1) : "No history yet. This is their first day."
        }\n</last_7_days>`,
      },
    ],
    output_config: { effort: "medium", format: zodOutputFormat(NoteSchema) },
  });
  if (response.stop_reason === "refusal") throw new RefusedError("The coach declined to write the note.");
  if (!response.parsed_output) throw new Error(`No note (stop_reason: ${response.stop_reason})`);
  return response.parsed_output;
}

