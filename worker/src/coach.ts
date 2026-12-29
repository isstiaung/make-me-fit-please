// The one place that talks to an AI. Claude is asked through Anthropic's own library. Any other
// provider is asked in the request format they share (OpenAI's chat completions), at the address the
// person gave. Either way the answer has to fit the shape asked for, or it is thrown away.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Credentials } from "./server";

export type { Credentials };

export class RefusedError extends Error {}
/** The coach answered, but not with something the app can use. */
export class UnreadableError extends Error {}
/** Another provider said no. The reason is ours: theirs can repeat part of the key. */
class ProviderError extends Error {
  constructor(
    readonly reason: "access" | "credit" | "busy" | "photo" | "failed",
    readonly status: number,
  ) {
    super(`The AI provider answered ${status || "nothing"}`);
  }
}

export type FoodImage = {
  media_type: "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  data: string;
};

type Job<T extends z.ZodType> = {
  /** A short name for the answer's shape: letters and underscores. */
  name: string;
  system: string;
  text: string;
  image?: FoodImage;
  schema: T;
  /** How hard Claude should think. Other providers have no common word for it. */
  effort: "low" | "medium" | "high";
  /** What to say when the model declines. */
  refused: string;
};

export const ask = <T extends z.ZodType>(creds: Credentials, job: Job<T>): Promise<z.infer<T>> => (creds.url ? askOther(creds, creds.url, job) : askClaude(creds, job));

// --- Claude -----------------------------------------------------------------------------------

function makeClient(creds: Credentials): Anthropic {
  return creds.apiKey
    ? new Anthropic({ apiKey: creds.apiKey })
    : new Anthropic({
        apiKey: null,
        authToken: creds.authToken,
        // OAuth tokens (local development only) need this header.
        defaultHeaders: { "anthropic-beta": "oauth-2025-04-20" },
      });
}

async function askClaude<T extends z.ZodType>(creds: Credentials, { system, text, image, schema, effort, refused }: Job<T>): Promise<z.infer<T>> {
  const content: Anthropic.ContentBlockParam[] = [];
  if (image) content.push({ type: "image", source: { type: "base64", media_type: image.media_type, data: image.data } });
  content.push({ type: "text", text });
  const response = await makeClient(creds).messages.parse({
    model: creds.model,
    max_tokens: 16000,
    system,
    messages: [{ role: "user", content }],
    output_config: { effort, format: zodOutputFormat(schema) },
  });
  if (response.stop_reason === "refusal") throw new RefusedError(refused);
  if (!response.parsed_output) throw new UnreadableError(`No parsed output (stop_reason: ${response.stop_reason})`);
  return response.parsed_output;
}

// --- Any other provider -----------------------------------------------------------------------

/** A weekly review can take a slow model minutes. */
const PATIENCE_MS = 300_000;
const RETRY_MS = 1000;

/** Sends one request, and once more if the provider was busy or could not be reached. */
async function post(creds: Credentials, url: string, body: object): Promise<{ status: number; text: string }> {
  for (let attempt = 1; ; attempt++) {
    let answer = { status: 0, text: "" };
    let tooSlow = false;
    try {
      const r = await fetch(`${url}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${creds.apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        // Followed, a redirect could take the key to an address nobody chose.
        redirect: "manual",
        signal: AbortSignal.timeout(PATIENCE_MS),
      });
      answer = { status: r.status, text: await r.text() };
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      tooSlow = name === "TimeoutError";
      console.error("coach provider not reached", name);
    }
    if (attempt === 2 || tooSlow || !(answer.status === 0 || answer.status === 429 || answer.status >= 500)) return answer;
    await new Promise((done) => setTimeout(done, RETRY_MS));
  }
}

function whyNot({ status, text }: { status: number; text: string }, photo: boolean): ProviderError {
  // Gemini and Grok answer 400, not 401, to a wrong key.
  if (status === 401 || (status === 400 && /api.?key/i.test(text))) return new ProviderError("access", status);
  if (status === 402 || /insufficient_quota/.test(text)) return new ProviderError("credit", status);
  if (status === 429) return new ProviderError("busy", status);
  if (photo && status >= 400 && status < 500 && status !== 403) return new ProviderError("photo", status);
  // A model that does not exist, or that this key may not use.
  if (status === 403 || status === 404) return new ProviderError("access", status);
  return new ProviderError("failed", status);
}

/** The shape as standard JSON Schema, without the limits on whole numbers some providers refuse. */
const shapeOf = (schema: z.ZodType) => {
  const { $schema, ...shape } = z.toJSONSchema(schema, {
    override: ({ jsonSchema }) => {
      delete jsonSchema.minimum;
      delete jsonSchema.maximum;
    },
  });
  return shape;
};

/** The JSON in an answer, past any thinking aloud or code fence around it. Everything the coach is asked for is in whole numbers. */
function readJson(text: string): unknown {
  const bare = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  try {
    return JSON.parse(bare.slice(bare.indexOf("{"), bare.lastIndexOf("}") + 1), (_, v) => (typeof v === "number" ? Math.round(v) : v));
  } catch {
    throw new UnreadableError("The answer was not JSON");
  }
}

type Completion = { choices?: { finish_reason?: string; message?: { content?: string | { text?: string }[] | null; refusal?: string | null } }[] };

async function askOther<T extends z.ZodType>(creds: Credentials, url: string, { name, system, text, image, schema, refused }: Job<T>): Promise<z.infer<T>> {
  const shape = shapeOf(schema);
  const request = {
    model: creds.model,
    messages: [
      {
        role: "system",
        content: `${system}\n\nAnswer with one JSON object and nothing else: no introduction and no code fence. It must match this JSON Schema:\n${JSON.stringify(shape)}`,
      },
      {
        role: "user",
        content: image
          ? [
              { type: "image_url", image_url: { url: `data:${image.media_type};base64,${image.data}` } },
              { type: "text", text },
            ]
          : text,
      },
    ],
  };
  let answer = await post(creds, url, { ...request, response_format: { type: "json_schema", json_schema: { name, strict: true, schema: shape } } });
  // Not every model can be held to a shape. It is in the words as well, so ask again without.
  if ([400, 404, 422].includes(answer.status) && !/api.?key/i.test(answer.text)) answer = await post(creds, url, request);
  if (answer.status !== 200) throw whyNot(answer, !!image);

  let completion: Completion;
  try {
    completion = JSON.parse(answer.text) as Completion;
  } catch {
    throw new UnreadableError("The provider did not answer with JSON");
  }
  const choice = completion?.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === "content_filter") throw new RefusedError(refused);
  const content = choice?.message?.content;
  const read = schema.safeParse(readJson(Array.isArray(content) ? content.map((p) => p.text ?? "").join("") : (content ?? "")));
  if (!read.success) throw new UnreadableError(`The answer did not fit (finish_reason: ${choice?.finish_reason})`);
  return read.data;
}

// --- When it does not work --------------------------------------------------------------------

/** What to tell the person when the coach could not answer, or null when the error is not the coach's. */
export function coachFailure(error: unknown): { error: string; status: 422 | 429 | 502 | 503 } | null {
  if (error instanceof RefusedError) return { error: error.message, status: 422 };
  const reason = error instanceof ProviderError ? error.reason : error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError ? "access" : error instanceof Anthropic.RateLimitError ? "busy" : error instanceof Anthropic.APIError ? "failed" : null;
  if (reason) console.error("coach error", reason, (error as { status?: number }).status);
  if (reason === "access") return { error: "Your AI provider refused the key or the model. Run npm run ai-key on your computer.", status: 503 };
  if (reason === "credit") return { error: "Your AI provider says there is not enough credit.", status: 503 };
  if (reason === "busy") return { error: "coach is busy, try again in a minute", status: 429 };
  if (reason === "photo") return { error: "Your AI model could not use the photo. Type what you ate instead.", status: 422 };
  if (reason === "failed") return { error: "coach request failed", status: 502 };
  // An answer cut short or not in the shape asked for. Asking again usually works.
  if (error instanceof UnreadableError || error instanceof Anthropic.AnthropicError) {
    console.error("coach answer unreadable", error.message);
    return { error: "The coach's answer made no sense. Try again.", status: 502 };
  }
  return null;
}
