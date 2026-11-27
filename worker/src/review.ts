import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { makeClient, RefusedError, type Credentials } from "./claude";

import { KCAL_FLOOR } from "./budget";

export { KCAL_FLOOR };
export const KCAL_MAX_STEP = 200;

export const ReviewSchema = z.object({
  verdict: z
    .enum(["on_track", "too_slow", "too_fast", "stalled", "not_enough_data", "holding", "drifting_up", "drifting_down"])
    .describe("While the person is losing weight use the first five. Once the person is maintaining use holding, drifting_up, drifting_down or not_enough_data"),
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
  diet_break: z.boolean().describe("True if next week should be at maintenance calories. Always false once the person is maintaining"),
  next_week_focus: z.string().describe("The single thing that matters most next week, one sentence"),
  message_for_partner: z
    .string()
    .describe("A short, plain message the person sends to their partner: days kept and missed, weight change, money owed. Written in their voice, first person, no more than four short lines"),
});
export type Review = z.infer<typeof ReviewSchema>;

const SYSTEM = `(These instructions were written about one person, and are removed.)`;

export async function writeReview(creds: Credentials, data: unknown, profile: string): Promise<Review> {
  const response = await makeClient(creds).messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    system: `${SYSTEM}\n\n${profile}`,
    messages: [
      { role: "user", content: `Write this week's review.\n\n<data>\n${JSON.stringify(data, null, 1)}\n</data>` },
    ],
    output_config: { effort: "high", format: zodOutputFormat(ReviewSchema) },
  });
  if (response.stop_reason === "refusal") throw new RefusedError("The coach declined to write the review.");
  if (!response.parsed_output) throw new Error(`No review (stop_reason: ${response.stop_reason})`);
  return response.parsed_output;
}

/** Keeps the coach's proposed targets inside the guardrails, whatever it returned. */
export function clampTargets(
  current: { kcal: number; protein_g: number; steps: number },
  proposed: Review["targets"],
  dietBreak: boolean,
  /** True when last week was a maintenance week and this one is not. */
  leavingBreak = false,
) {
  const kcal = dietBreak
    ? Math.max(KCAL_FLOOR, Math.min(2700, proposed.kcal))
    : leavingBreak
      ? // Back to the deficit in one step, but never above where maintenance was.
        Math.max(KCAL_FLOOR, Math.min(current.kcal, proposed.kcal))
    : Math.max(
        KCAL_FLOOR,
        Math.min(current.kcal + KCAL_MAX_STEP, Math.max(current.kcal - KCAL_MAX_STEP, proposed.kcal)),
      );
  return {
    kcal: Math.round(kcal / 10) * 10,
    protein_g: Math.max(120, Math.min(160, Math.round(proposed.protein_g))),
    steps: Math.max(5000, Math.min(15000, Math.round(proposed.steps / 500) * 500)),
  };
}
