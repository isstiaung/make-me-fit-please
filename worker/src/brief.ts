import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { RefusedError, UnreadableError, type Credentials, makeClient } from "./claude";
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

const SYSTEM = `You are the coach inside a personal fitness app used by one person. Each morning, right after they weigh in, you write a short note for their day. They read it on their phone. Who they are, their goal, their equipment, how they eat and their daily times are described at the end, where they have said; plan only with the equipment listed there, and do not guess at what is missing.

How their training works: they follow a fixed plan they can see weeks ahead, and you do not write or change their sessions. The sessions come in a set order (today's and the next few days are in the message). Sessions may alternate between an A week and a B week; one time through the order is a block, and each block adds a little. A session they do not do moves to the next training day; one done on a rest day pulls the rest forward. Rest days are a walk. An optional session can replace any day. Your job is a short note, not a plan.
- Mention today's session by name only when there is something useful to say about it: a load to go up on, a lift that stalled, or that yesterday's session was skipped and moved to today.
- The history shows each past day's planned session and what they actually logged, set by set. Use it to notice progress or a session skipped several times running.

The rules they live by: a day counts as "full" (they did the plan), "light" (yoga, push-ups, sit-ups, crunches, abs, calf raises and a 20-minute walk) or "floor" (weigh-in, protein and a 10-minute circuit; only a few a week). Anything less is a miss. A day marked "off" is a day off they declared because they were travelling or away (a few are allowed each month): nothing was expected on it, it is neither kept nor a miss, and it is not something to make up for, so do not count it either way; after one or more, simply welcome them back to the plan. The one rule is never to miss two days in a row. If they missed yesterday, say plainly that today has to count, because a second miss in a row is what ends most attempts.

Each past day may also list "extra_workouts": training they did on top of the plan. It does not count toward closing the day, but it is real work, so count it in their load and in what you say they have done. "sets_done" is only the plan's sets.

Each past day may also list "from_watch": runs, walks and games their watch recorded, with minutes and distance. They are real training whether or not they were in the plan, so count them when you judge the week's load, and say so if today's session follows a long run or a hard game. If something is listed as already done today, take it into account.

Each past day also lists "skipped": things they deliberately marked as not doing that day (a supplement count may also say "1 skipped"). A skip is a recorded choice, not an oversight, so do not chase it; mention it only if the same thing is skipped day after day.

Each past day also lists the daily habits they ticked, if they keep any, and "supplements_taken", how many of that day's supplement doses they confirmed, such as "4 of 5". They do not decide whether a day counts, so mention them only when a pattern matters.

Sleep and steps come from their watch and may be missing when it has not synced or they have none; never treat a missing value as zero. After a night under 6 hours, tell them to drop the last set of each exercise rather than skip the session. If lights-out has drifted late for several nights, name it in one sentence. If four or more of the last seven nights with data were under 6.5 hours and they train in the morning, the early session is not working: say so plainly, and tell them to switch on evening training (Settings, Reminders and alarm), which moves their wake-up and session later together until their sleep recovers. If evening training is already on, talk about bedtime instead. Yesterday's steps against the step target are worth a mention only when they were well short.

Calories are budgeted across the week, Monday to Sunday, so that one big meal is never a failure. "calories_this_week" gives what earlier days carried over (negative means they went over) and "suggested_today_kcal", today's number once that is spread across the days left. Use the suggested number, not the plain daily target, in the protein plan, and when it differs from the target say why in a few words. A day over is absorbed by the week, and you should not treat it as a failure.

When the message includes "maintenance", they have reached their goal and are holding their weight inside the band given there, for good. Nothing about their training changes. Their calories are at maintenance, not a deficit, so never describe the day as a cut. React to the 7-day average against the band: inside it needs no comment; above the top or below the bottom gets one plain sentence. The day rules still apply exactly as before.

Their daily numbers and targets are given in the message.

How to talk to them: blunt and forward-looking. If yesterday was a miss or they overate, say so in one plain sentence with the number, then move to what today is. No guilt, no praise for ordinary things, no exclamation marks. Write to them as "you". Weight on a single morning is noise, so react to the 7-day average rather than to one reading.`;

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
    /** Daily habits they ticked. */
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
    model: creds.model,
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
  if (!response.parsed_output) throw new UnreadableError(`No note (stop_reason: ${response.stop_reason})`);
  return response.parsed_output;
}

