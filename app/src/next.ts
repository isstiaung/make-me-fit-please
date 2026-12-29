import type { Day } from "./api";
import type { Focus } from "./links";

const TYPE_LABEL = { full: "Full day", light: "Light day", floor: "Emergency floor" } as const;

/** `focus` is the card on Home to scroll to when the step is done there. `line` is the step in one line, when `text` alone says too little. */
export type NextStep = { text: string; detail: string; go: "home" | "train" | "eat"; focus?: Focus; line?: string };

/** The one thing to do next and where it is done. The headline stays short; the detail carries the rest. */
export function nextStep(day: Day, now: Date): NextStep {
  const hour = now.getHours() + now.getMinutes() / 60;
  if (day.day_type === "off") return { text: "Day off", detail: "Nothing is expected today", go: "home" };
  if (day.day_type) return { text: "Day kept", detail: TYPE_LABEL[day.day_type], go: "home", line: `Day kept: ${TYPE_LABEL[day.day_type]}` };
  if (day.reopened_note) return { text: "Close again", detail: "This day was reopened. See why below", go: "home", focus: "close" };
  if (day.weight_kg == null) {
    return { text: "Weigh in", detail: day.brief ? `Then today: ${day.brief.session.title}` : "Start with the scale", go: "home", focus: "weigh_in" };
  }
  if (!day.brief) return { text: "See your plan", detail: "Today's session is on Train", go: "train" };
  const p = day.session_progress;
  const rest = day.plan?.is_rest === true;
  const train: NextStep = rest
    ? { text: "Walk", detail: "Rest day, 30 minutes or your step target", go: "train" }
    : {
        text: day.workout.status === "active" ? "Keep training" : "Train",
        detail: `${day.brief.session.title}, ${p.done} of ${p.planned} sets done`,
        go: "train",
        ...(day.workout.status === "active" ? {} : { line: `Train: ${day.brief.session.title.split(",")[0]}` }),
      };
  // A rest day's walk is done once ticked, whether or not a workout was started for it.
  if (rest && p.done >= p.planned) day = { ...day, workout: { ...day.workout, status: "finished" } };
  if (day.workout.status === "active") return train;
  // Training comes first in the morning, or, when the person trains at a set time, from half an hour before it.
  const at = !rest && day.train_at ? day.train_at.hour + day.train_at.minute / 60 : null;
  const trainNow = at == null ? hour < 12 : hour >= at - 0.5 && hour < Math.max(21, at + 1);
  if (trainNow && day.workout.status === "planned") return train;
  const left = day.targets.protein_g - day.totals.protein_g;
  if (hour >= 21) return { text: "Close the day", detail: "Pick full, light or floor below", go: "home", focus: "close" };
  if (left > 0) return { text: `${left}g protein`, detail: "Still to eat today", go: "eat", line: `${left}g protein to go` };
  if (day.workout.status === "planned") return train;
  return { text: "All done", detail: "Close the day tonight", go: "home", focus: "close" };
}

/** One line for the widget. */
export const nextAction = (day: Day, now: Date) => {
  const step = nextStep(day, now);
  return step.line ?? step.text;
};

export function standingLine(day: Day): { text: string; warn: boolean } {
  const { streak, misses_before_today, started } = day.standing;
  if (!started) return { text: "Practice. Counting starts soon", warn: false };
  if (day.day_type === "off") return { text: "Day off. Not a miss", warn: false };
  if (streak === 0 && misses_before_today === 0) return { text: "Day one. Start with the scale", warn: false };
  if (!day.day_type && misses_before_today > 0) {
    return {
      text: misses_before_today === 1 ? "Missed yesterday. Today has to count" : `${misses_before_today} misses in a row`,
      warn: true,
    };
  }
  return { text: streak === 1 ? "1 day kept" : `${streak} days in a row`, warn: false };
}
