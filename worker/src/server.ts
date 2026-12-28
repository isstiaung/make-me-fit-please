// What this server has been set up with, read at the start of each request or nightly run. One
// server belongs to one person, so these are the same for every request it answers.

/** Whether an AI key is set. Without one there is no morning note, food is typed in by hand, and the review is a plain summary. */
export const server = { coach: false };

export const DEFAULT_MODEL = "claude-opus-5-5";

export type CoachEnv = { ANTHROPIC_API_KEY?: string; ANTHROPIC_AUTH_TOKEN?: string; COACH_MODEL?: string };
export const hasCoach = (env: CoachEnv): boolean => Boolean(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN);
export const credentials = (env: CoachEnv) => ({ apiKey: env.ANTHROPIC_API_KEY, authToken: env.ANTHROPIC_AUTH_TOKEN, model: env.COACH_MODEL || DEFAULT_MODEL });
