import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

export const FoodLogSchema = z.object({
  entries: z.array(
    z.object({
      description: z.string().describe("Short name of the food, e.g. 'Paneer bhurji'"),
      quantity: z.string().describe("Assumed amount, e.g. '1 katori (150g)' or '2 rotis'"),
      kcal: z.number().int(),
      protein_g: z.number(),
    }),
  ),
  note: z
    .string()
    .describe("One short sentence on the main assumption made, or an empty string if none"),
});
export type FoodLog = z.infer<typeof FoodLogSchema>;

export type FoodImage = {
  media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string;
};

const SYSTEM = `(These instructions were written about one person, and are removed.)`;

export type Credentials = { apiKey?: string; authToken?: string };

export class RefusedError extends Error {}

export function makeClient(creds: Credentials): Anthropic {
  return creds.apiKey
    ? new Anthropic({ apiKey: creds.apiKey })
    : new Anthropic({
        apiKey: null,
        authToken: creds.authToken,
        // OAuth tokens (local development only) need this header.
        defaultHeaders: { "anthropic-beta": "oauth-2025-04-20" },
      });
}

export async function estimateFood(
  creds: Credentials,
  input: { text?: string; image?: FoodImage },
  profile: string,
  /** What is already counted for this day, so the same food is not logged twice. */
  already: { ticked: string[]; logged: string[] } = { ticked: [], logged: [] },
): Promise<FoodLog> {
  const client = makeClient(creds);

  const content: Anthropic.ContentBlockParam[] = [];
  if (input.image) {
    content.push({
      type: "image",
      source: { type: "base64", media_type: input.image.media_type, data: input.image.data },
    });
  }
  const counted = [
    already.ticked.length
      ? `Already ticked on their checklist today and counted: ${already.ticked.join("; ")}.`
      : null,
    already.logged.length ? `Already logged today: ${already.logged.join("; ")}.` : null,
  ].filter(Boolean);
  content.push({
    type: "text",
    text:
      (input.text?.trim() || "Log the food in this photo.") +
      (counted.length ? `\n\n<already_counted>\n${counted.join("\n")}\n</already_counted>` : ""),
  });

  const response = await client.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    system: `${SYSTEM}\n\n${profile}`,
    messages: [{ role: "user", content }],
    output_config: {
      effort: "low",
      format: zodOutputFormat(FoodLogSchema),
    },
  });

  if (response.stop_reason === "refusal") {
    throw new RefusedError("The model declined to process this entry.");
  }
  if (!response.parsed_output) {
    throw new Error(`No parsed output (stop_reason: ${response.stop_reason})`);
  }
  return response.parsed_output;
}
