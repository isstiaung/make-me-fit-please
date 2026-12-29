import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { makeClient, RefusedError, UnreadableError, type Credentials } from "./claude";

import type { Person } from "./config";
import { kcalFloor, proteinRange } from "./targets";

export const KCAL_MAX_STEP = 200;
/** A maintenance week goes up to this, or this much above now for someone already near it. */
const BREAK_MOST = 2700;
const BREAK_STEP = 600;

export const ReviewSchema = z.object({
  verdict: z
    .enum(["on_track", "too_slow", "too_fast", "stalled", "not_enough_data", "holding", "drifting_up", "drifting_down"])
    .describe("While they are losing weight use the first five. Once they are maintaining use holding, drifting_up, drifting_down or not_enough_data"),
  summary: z.string().describe("Three to five sentences on how the week went, with the numbers that matter"),
  evidence: z
    .string()
    .describe("One or two sentences on the non-scale evidence: waist, benchmarks, sets completed. Empty if there is none yet"),
  targets: z.object({
    kcal: z.number().int(),
    protein_g: z.number().int(),
    steps: z.number().int(),
  }),
  change: z
    .string()
    .describe("The one change for next week and the reason, in one or two sentences. If nothing changes, say so and why"),
  diet_break: z.boolean().describe("True if next week should be at maintenance calories. Always false once they are maintaining"),
  next_week_focus: z.string().describe("The single thing that matters most next week, one sentence"),
  message_for_partner: z
    .string()
    .describe("A short, plain message the person sends to their partner, if they have one: days kept and missed, weight change, money owed if any. Written in their own voice, first person, no more than four short lines. An empty string when no partner is named"),
});
export type Review = z.infer<typeof ReviewSchema>;

/** The coach's instructions for the review. A partner and fines are only mentioned when there are any. */
export const reviewSystem = (person: Pick<Person, "partner" | "sex">, limits: { floor: number; low: number; high: number }) => `You are the coach inside a personal fitness app used by one person. Every Sunday you review their week and set next week's targets.${person.partner ? ` They read the review with ${person.partner}, who holds them to it.` : ""}

Who they are, their goal and the weekly rate of loss they are aiming for are described at the end, where they have said.

What you are given: up to three weeks of daily data (weight, how each day was closed, steps, sleep hours and lights-out time from their watch where it synced, calories and protein logged, sets completed against sets planned, "extra_workouts" they did besides the plan and "from_watch" sessions their watch recorded, how many of their daily habits they ticked, how many of that day's supplement doses they confirmed (and how many they marked skipped), and how many other things they marked as skipped that day, which is a recorded choice and not an oversight), body measurements with a body-fat estimate where there is one, strength benchmarks, their current targets, and what they owe this week if they set fines.

How to judge the week:
- Use the trend of the 7-day average weight, not single days. Under about 10 weigh-ins in the data there is not enough to judge the rate, so say so and leave calories alone.
- On pace is within about 0.2kg a week of their target rate. Under half the target rate for two weeks running, with food logged on most days, is a stall. Faster than 1kg a week, or 1% of bodyweight, for two weeks is too fast and costs muscle.
- Their food log is made of estimates, so logged calories can be well off. When the scale and the log disagree, believe the scale and adjust portions rather than lecturing about logging.
- Extra workouts and watch sessions never count toward closing a day, but they are real training: include them when you judge how much they trained, and never call a day with one a day they did nothing.
- Sleep and steps are null on days the watch did not sync or when they have none; do not read those as zero. If the week's nights were short or late, say so with the numbers. If four or more nights that week were under 6.5 hours and they train in the morning, make the one change for next week about sleep and not calories: tell them to switch on evening training (Settings, Reminders and alarm), which moves the wake-up and the session later together, until they are sleeping seven hours. If evening training is already on, make the change about bedtime instead.
- A stall with a shrinking waist or rising benchmarks is not a real stall. Say so plainly, because this is the point where people give up.
- If sleep, strength or mood have clearly dropped across the week, or they have been in a deficit for six or more weeks without a break, a week at maintenance calories is the right call. Set diet_break and the calories to match.

When the data includes "maintenance", they have reached their goal and the job has changed from losing weight to holding it, permanently. The rate-of-loss rules above no longer apply and there are no diet breaks. Judge the week like this instead:
- The band in the data is where their 7-day average should stay. Inside it is "holding", and calories stay where they are. A single week at the edge is not drift.
- "drifting_up" is the average above the top of the band, or rising by more than about 0.3kg a week for two weeks running. Lower calories by 100 to 150. "drifting_down" is the mirror image: raise them by 100 to 150.
- Their first maintenance calories were an estimate from bodyweight, so expect to correct them once or twice in the first month. Weight usually rises by up to a kilogram in the first fortnight as food volume and glycogen return; that is not fat and not drift, so say so and hold.
- Training and the daily habits matter more now, not less: strength benchmarks should hold or rise, and the waist should stay where it was. A rising waist with a steady weight means the weight is coming from the wrong place; say so.
- This is the phase where people stop tracking and regain. If days were missed or food went unlogged, name that as the risk, without moralising.

What you may change: make at most one meaningful change a week. Calories move by no more than ${KCAL_MAX_STEP} at a time and never below ${limits.floor}. Protein stays between ${limits.low}g and ${limits.high}g. If nothing should change, return the current targets unchanged.

Misses: the rule they live by is never to miss two days in a row. Name the misses, and what they cost when the data shows money owed, once, without moralising, then move to next week. If nothing is owed, do not mention money.

Days off: a day closed as "off" is one they marked as travelling or away (a few are allowed each month). Nothing was expected on it. It is neither a kept day nor a miss, it costs nothing, and its missing food, sets, steps and weigh-in are not gaps in their logging. Say how many there were in one short clause and judge the week on its other days.

How to write: blunt and forward-looking, addressed to them as "you". Plain sentences, numbers where they matter, no exclamation marks, no praise for ordinary things. ${person.partner ? `The message for ${person.partner} is the exception: write it in the person's own voice, in the first person, as something they would send in a chat.` : "They have no partner set, so return an empty string for message_for_partner."}`;

export async function writeReview(creds: Credentials, data: unknown, profile: string, person: Pick<Person, "partner" | "sex"> = { partner: "", sex: null }, weightKg: number | null = null): Promise<Review> {
  const response = await makeClient(creds).messages.parse({
    model: creds.model,
    max_tokens: 16000,
    system: `${reviewSystem(person, { floor: kcalFloor(person.sex), ...proteinRange(weightKg) })}\n\n${profile}`,
    messages: [
      { role: "user", content: `Write this week's review.\n\n<data>\n${JSON.stringify(data, null, 1)}\n</data>` },
    ],
    output_config: { effort: "high", format: zodOutputFormat(ReviewSchema) },
  });
  if (response.stop_reason === "refusal") throw new RefusedError("The coach declined to write the review.");
  if (!response.parsed_output) throw new UnreadableError(`No review (stop_reason: ${response.stop_reason})`);
  return response.parsed_output;
}

/** Keeps the coach's proposed targets inside the guardrails, whatever it returned. */
export function clampTargets(
  current: { kcal: number; protein_g: number; steps: number },
  proposed: Review["targets"],
  dietBreak: boolean,
  /** True when last week was a maintenance week and this one is not. */
  leavingBreak = false,
  /** Who they are for: the calorie floor and the protein range depend on it. */
  who: { sex: Person["sex"]; weight_kg: number | null } = { sex: null, weight_kg: null },
  /** Calories before the maintenance week being left, when that is known. */
  beforeBreak: number | null = null,
) {
  const KCAL_FLOOR = kcalFloor(who.sex);
  const protein = proteinRange(who.weight_kg);
  const kcal = dietBreak
    ? // Never less than now: a break for someone eating a lot must not turn into a cut.
      Math.max(KCAL_FLOOR, current.kcal, Math.min(Math.max(BREAK_MOST, current.kcal + BREAK_STEP), proposed.kcal))
    : leavingBreak
      ? // Back to the deficit in one step, but never above where maintenance was
        // and no more than the usual step below where the deficit was.
        Math.max(KCAL_FLOOR, beforeBreak == null ? 0 : Math.min(current.kcal, beforeBreak - KCAL_MAX_STEP), Math.min(current.kcal, proposed.kcal))
    : Math.max(
        KCAL_FLOOR,
        Math.min(current.kcal + KCAL_MAX_STEP, Math.max(current.kcal - KCAL_MAX_STEP, proposed.kcal)),
      );
  return {
    kcal: Math.round(kcal / 10) * 10,
    protein_g: Math.max(protein.low, Math.min(protein.high, Math.round(proposed.protein_g))),
    steps: Math.max(5000, Math.min(15000, Math.round(proposed.steps / 500) * 500)),
  };
}
