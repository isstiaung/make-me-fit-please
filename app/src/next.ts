import type { Day } from "./api";
import type { Focus } from "./links";

const TYPE_LABEL = { full: "Full day", light: "Light day", floor: "Emergency floor" } as const;

/** `focus` is the card on Home to scroll to when the step is done there. */
export type NextStep = { text: string; detail: string; go: "home" | "train" | "eat"; focus?: Focus };

/** The one thing to do next and where it is done. The headline stays short; the detail carries the rest. */
export function nextStep(day: Day, now: Date): NextStep {
  const hour = now.getHours() + now.getMinutes() / 60;
  if (day.day_type) return { text: "Day kept", detail: TYPE_LABEL[day.day_type], go: "home" };
  if (day.reopened_note) return { text: "Close again", detail: "This day was reopened. See why below", go: "home", focus: "close" };
  if (day.weight_kg == null) return { text: "Weigh in", detail: "Then your plan for today is written", go: "home", focus: "weigh_in" };
  if (!day.brief) return { text: "Get your plan", detail: "Say where you are training today", go: "train" };
  const p = day.session_progress;
  const train: NextStep = {
    text: day.workout.status === "active" ? "Keep training" : "Train",
    detail: `${day.brief.session.title}, ${p.done} of ${p.planned} sets done`,
    go: "train",
  };
  if (day.workout.status === "active") return train;
  if (hour < 12 && day.workout.status === "planned") return train;
  const left = day.targets.protein_g - day.totals.protein_g;
  if (hour >= 21) return { text: "Close the day", detail: "Pick full, light or floor below", go: "home", focus: "close" };
  if (left > 0) return { text: `${left}g protein`, detail: "Still to eat today", go: "eat" };
  if (day.workout.status === "planned") return train;
  return { text: "All done", detail: "Close the day tonight", go: "home", focus: "close" };
}

/** One line for the widget. */
export const nextAction = (day: Day, now: Date) => {
  const step = nextStep(day, now);
  return step.text === "Train" || step.text.endsWith("protein") || step.text === "Day kept"
    ? `${step.text}: ${step.detail.split(",")[0]}`.replace("protein: Still to eat today", "protein to go")
    : step.text;
};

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
