import type { Day } from "./api";

const TYPE_LABEL = { full: "Full day", light: "Light day", floor: "Emergency floor" } as const;

export type NextStep = { text: string; go: "home" | "train" | "eat" };

/** The one thing to do next and where it is done. Used by Home and the widget. */
export function nextStep(day: Day, now: Date): NextStep {
  const hour = now.getHours() + now.getMinutes() / 60;
  if (day.day_type) return { text: `Day kept: ${TYPE_LABEL[day.day_type]}`, go: "home" };
  if (day.weight_kg == null) return { text: "Weigh in", go: "home" };
  if (!day.brief) return { text: "Get today's plan", go: "train" };
  const p = day.session_progress;
  if (hour < 12 && p.done < p.needed_for_full) return { text: `Train: ${day.brief.session.title}`, go: "train" };
  const left = day.targets.protein_g - day.totals.protein_g;
  if (hour >= 21) return { text: "Close the day", go: "home" };
  if (left > 0) return { text: `${left}g protein to go`, go: "eat" };
  if (p.done < p.needed_for_full) return { text: `Train: ${day.brief.session.title}`, go: "train" };
  return { text: "All done. Close the day tonight", go: "home" };
}

export const nextAction = (day: Day, now: Date) => nextStep(day, now).text;

export function standingLine(day: Day): { text: string; warn: boolean } {
  const { streak, misses_before_today, started } = day.standing;
  if (!started) return { text: "Practice. Counting starts soon", warn: false };
  if (streak === 0 && misses_before_today === 0) return { text: "Day one. Start with the scale", warn: false };
  if (!day.day_type && misses_before_today > 0) {
    return {
      text: misses_before_today === 1 ? "Missed yesterday. Today has to count" : `${misses_before_today} misses in a row`,
      warn: true,
    };
  }
  return { text: streak === 1 ? "1 day kept" : `${streak} days in a row`, warn: false };
}
