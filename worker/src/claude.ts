import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";

export const FoodLogSchema = z.object({
  entries: z.array(
    z.object({
      description: z.string().describe("Short name of the food, e.g. 'Scrambled eggs'"),
      quantity: z.string().describe("Assumed amount, e.g. '1 bowl (150g)' or '2 slices'"),
      kcal: z.number().int(),
      protein_g: z.number(),
    }),
  ),
  note: z
    .string()
    .describe("One short sentence on the main assumption made, or an empty string if none"),
});
/** More than anyone eats in one message. */
const MOST_ENTRIES = 30;
export type FoodLog = z.infer<typeof FoodLogSchema>;

export type FoodImage = {
  media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string;
};

const SYSTEM = `You turn what one person says or photographs about their food into log entries with estimated calories and protein.

They are watching their weight. What they eat and who they are are described at the end, where they have said.

How to estimate:
- Return one entry per distinct food or drink. Skip water, black coffee and plain tea.
- When no amount is given, assume an ordinary single home serving and say what you assumed in "quantity".
- Home and restaurant cooking carries oil, butter or ghee that cannot be seen. Include it in the estimate rather than assuming lean preparation, because under-counting is what breaks a deficit.
- Give your single best estimate as a whole number of kcal and protein to the nearest gram. Do not give ranges.
- If the message contains nothing about food or drink, return no entries and say so in "note".
- The message may end with an "already_counted" block listing what they have ticked on their checklist or logged earlier today. Those are in their totals already. When what they describe or photograph is clearly one of those same items (the eggs they ticked, the protein powder they ticked), leave it out so it is not counted twice, and say in "note" what you left out and why. Log it only when it is plainly an additional serving, such as a later meal or a larger amount than the ticked item. When you cannot tell, leave it out and say so, because they can add it with one more message.

They read the result on their phone straight after eating, so keep descriptions short and plain, and write the note to them as "you".`;

export type Credentials = { apiKey?: string; authToken?: string; model: string };

export class RefusedError extends Error {}
/** The coach answered, but not with something the app can use. */
export class UnreadableError extends Error {}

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
      ? `Already ticked on the checklist today and counted: ${already.ticked.join("; ")}.`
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
    model: creds.model,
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
    throw new UnreadableError(`No parsed output (stop_reason: ${response.stop_reason})`);
  }
  // A slip by the model, or words in a photo meant to steer it, must not get past what a person may type.
  const { entries, note } = response.parsed_output;
  if (entries.length > MOST_ENTRIES || entries.some((e) => !(e.kcal >= 0 && e.kcal <= 5000) || !(e.protein_g >= 0 && e.protein_g <= 300) || !e.description.trim())) {
    throw new UnreadableError("Food numbers out of range");
  }
  return { entries: entries.map((e) => ({ ...e, description: e.description.trim().slice(0, 120), quantity: e.quantity.trim().slice(0, 60) })), note: note.slice(0, 400) };
}
