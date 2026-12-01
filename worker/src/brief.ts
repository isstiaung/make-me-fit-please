import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { RefusedError, type Credentials, makeClient } from "./claude";

export const BriefSchema = z.object({
  session: z.object({
    title: z.string().describe("e.g. 'Heavy strength A', 'Bodyweight pull and core', 'Easy run'"),
    place: z.enum(["gym", "home", "park", "anywhere"]),
    minutes: z.number().int(),
    exercises: z.array(
      z.object({
        name: z.string().describe("Exercise name only, e.g. 'Back squat' or 'Warm-up: easy bike'"),
        sets: z.number().int().describe("Number of sets the person ticks off. Use 1 for a warm-up, run or walk"),
        target: z.string().describe("Per-set target, e.g. '6 reps', '30 sec', '20 min easy'"),
        rest_seconds: z
          .number()
          .int()
          .describe("Rest after each set, in seconds. About 120 to 180 for heavy lifts, 60 to 90 for accessories and abs, 0 for a warm-up, run or walk"),
        note: z
          .string()
          .describe("Load or form cue in a few words, e.g. 'a weight you could lift 9 times'. Empty if none"),
      }),
    ),
  }),
  protein_plan: z
    .string()
    .describe("One or two sentences on how to hit today's protein target with their usual foods"),
  focus: z.string().describe("The single most important thing today, one sentence"),
  opening: z
    .string()
    .describe("One or two sentences reacting to yesterday and this morning's numbers"),
});
export type Brief = z.infer<typeof BriefSchema>;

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
  /** Set when the person asks for a different session than the one first written. */
  swap?: { place?: "gym" | "home" | "park"; short?: boolean; rewrite: boolean };
  /** Per-exercise history imported from their old training log, or null if none. */
  past_training?: unknown | null;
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
    logged: string[];
    /** Runs, walks and games their watch recorded that day. */
    from_watch: string[];
  }[];
};

function swapNote(swap: BriefContext["swap"]): string {
  if (!swap) return "";
  const parts = [
    swap.place ? `the person is training at ${swap.place === "gym" ? "the gym" : swap.place === "home" ? "home" : "the park"} today` : null,
    swap.short ? "the person has only 30 minutes" : null,
  ].filter(Boolean);
  if (!parts.length) return "";
  if (!swap.rewrite) {
    return `\n\nThe person has told you that ${parts.join(" and ")}. Plan the session for that.`;
  }
  return `\n\nThe person has asked you to rewrite today's session because ${parts.join(" and ")}. Write a session that fits that, as demanding as the circumstances allow. Say in the opening what you changed.`;
}

export async function writeBrief(creds: Credentials, ctx: BriefContext): Promise<Brief> {
  const client = makeClient(creds);
  const response = await client.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    system: `${SYSTEM}\n\n${ctx.profile}`,
    messages: [
      {
        role: "user",
        content: `Write today's brief.\n\n<today>\n${JSON.stringify(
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
            streak_days: ctx.streak,
            consecutive_misses_before_today: ctx.misses_before_today,
            emergency_floors_used_this_week: ctx.floors_this_week,
          },
          null,
          1,
        )}\n</today>\n\n<last_7_days>\n${
          ctx.history.length ? JSON.stringify(ctx.history, null, 1) : "No history yet. This is their first day."
        }\n</last_7_days>${
          ctx.past_training
            ? `\n\n<past_training_log>\n${JSON.stringify(ctx.past_training, null, 1)}\n</past_training_log>`
            : ""
        }${swapNote(ctx.swap)}`,
      },
    ],
    output_config: { effort: "medium", format: zodOutputFormat(BriefSchema) },
  });
  if (response.stop_reason === "refusal") throw new RefusedError("The coach declined to write the brief.");
  if (!response.parsed_output) throw new Error(`No brief (stop_reason: ${response.stop_reason})`);
  return response.parsed_output;
}

