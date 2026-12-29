// What this server has been set up with, read at the start of each request or nightly run. One
// server belongs to one person, so these are the same for every request it answers.

/** Whether an AI key is set. Without one there is no morning note, food is typed in by hand, and the review is a plain summary. */
export const server = { coach: false };

export const DEFAULT_MODEL = "claude-opus-5-5";

/** Who answers for the coach. Without an address it is Claude. */
export type Credentials = { apiKey?: string; authToken?: string; model: string; url?: string };

export type CoachEnv = {
  /**
   * The key, the model and the address, as `npm run ai-key` writes them: `{"key", "model", "url"}`.
   * One secret and not three, so a key can never end up with an address it was not meant for.
   * No address is Claude, and no model is the usual one.
   */
  COACH?: string;
  /** A Claude key on its own, from before there was a choice. */
  ANTHROPIC_API_KEY?: string;
  /** For developing: a Claude sign-in in place of a key. */
  ANTHROPIC_AUTH_TOKEN?: string;
  /** The Claude model to use when none was chosen with the key. */
  COACH_MODEL?: string;
};

/** Plain http is only for a model on this computer, while developing. */
const SAFE_URL = /^(https:\/\/|http:\/\/(localhost|127\.0\.0\.1)(:|\/))/;

/** What `npm run ai-key` wrote, or null when there is nothing or it cannot be used. */
function chosen(env: CoachEnv): Credentials | null {
  if (!env.COACH) return null;
  try {
    const { key, model, url } = JSON.parse(env.COACH) as { key?: string; model?: string; url?: string };
    if (!key) return null;
    if (!url) return { apiKey: key, model: model || env.COACH_MODEL || DEFAULT_MODEL };
    return model && SAFE_URL.test(url) ? { apiKey: key, model, url } : null;
  } catch {
    return null;
  }
}

export const credentials = (env: CoachEnv): Credentials =>
  // One that cannot be used is no coach at all, and never quietly someone else.
  env.COACH ? (chosen(env) ?? { model: "" }) : { apiKey: env.ANTHROPIC_API_KEY, authToken: env.ANTHROPIC_AUTH_TOKEN, model: env.COACH_MODEL || DEFAULT_MODEL };
export const hasCoach = (env: CoachEnv): boolean => {
  const { apiKey, authToken } = credentials(env);
  return Boolean(apiKey || authToken);
};
