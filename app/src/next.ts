import type { Day } from "./api";

const TYPE_LABEL = { full: "Full day", light: "Light day", floor: "Emergency floor" } as const;

/** The one thing to do next, used by the widget and the notifications. */
export function nextAction(day: Day, now: Date): string {
  const hour = now.getHours() + now.getMinutes() / 60;
  if (day.day_type) return `Day kept: ${TYPE_LABEL[day.day_type]}`;
  if (day.weight_kg == null) return "Weigh in";
  const whey = day.checklist.find((i) => i.key === "whey_1");
  if (hour < 12 && whey && !whey.done) return "Train, then whey";
  const left = day.targets.protein_g - day.totals.protein_g;
  if (hour >= 21) return "Close the day";
  if (left > 0) return `${left}g protein to go`;
  return "Protein done. Close the day tonight";
}

export function standingLine(day: Day): { text: string; warn: boolean } {
  const { streak, misses_before_today, started } = day.standing;
  if (!started) return { text: "Day one starts with the scale", warn: false };
  if (!day.day_type && misses_before_today > 0) {
    return {
      text: misses_before_today === 1 ? "Missed yesterday. Today has to count" : `${misses_before_today} misses in a row`,
      warn: true,
    };
  }
  return { text: streak === 1 ? "1 day kept" : `${streak} days in a row`, warn: false };
}
