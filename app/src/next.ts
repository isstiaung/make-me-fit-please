import type { Day } from "./api";
import type { Focus } from "./links";
import { say } from "./text";

const TYPE_LABEL = { full: say.next.fullDay, light: say.next.lightDay, floor: say.next.emergencyFloor } as const;

/** `focus` is the card on Home to scroll to when the step is done there. `line` is the step in one line, when `text` alone says too little. */
export type NextStep = { text: string; detail: string; go: "home" | "train" | "eat"; focus?: Focus; line?: string };

/** The one thing to do next and where it is done. The headline stays short; the detail carries the rest. */
export function nextStep(day: Day, now: Date): NextStep {
  const hour = now.getHours() + now.getMinutes() / 60;
  if (day.day_type === "off") return { text: say.next.dayOff, detail: say.next.nothingIsExpectedToday, go: "home" };
  if (day.day_type) return { text: say.next.dayKept, detail: TYPE_LABEL[day.day_type], go: "home", line: say.next.dayKept2(TYPE_LABEL[day.day_type]) };
  if (day.reopened_note) return { text: say.next.closeAgain, detail: say.next.thisDayWasReopenedSee, go: "home", focus: "close" };
  if (day.weight_kg == null) {
    return { text: say.common.weighIn, detail: day.brief ? say.next.thenToday(day.brief.session.title) : say.next.startWithTheScale, go: "home", focus: "weigh_in" };
  }
  if (!day.brief) return { text: say.next.seeYourPlan, detail: say.next.todaysSessionIsOnTrain, go: "train" };
  const p = day.session_progress;
  const rest = day.plan?.is_rest === true;
  const train: NextStep = rest
    ? { text: say.next.walk, detail: say.next.restDay30MinutesOr, go: "train" }
    : {
        text: day.workout.status === "active" ? say.next.keepTraining : say.common.train,
        detail: say.next.ofSetsDone({ title: day.brief.session.title, done: p.done, planned: p.planned }),
        go: "train",
        ...(day.workout.status === "active" ? {} : { line: say.next.train(day.brief.session.title.split(",")[0]) }),
      };
  // A rest day's walk is done once ticked, whether or not a workout was started for it.
  if (rest && p.done >= p.planned) day = { ...day, workout: { ...day.workout, status: "finished" } };
  if (day.workout.status === "active") return train;
  // Training comes first in the morning, or, when the person trains at a set time, from half an hour before it.
  const at = !rest && day.train_at ? day.train_at.hour + day.train_at.minute / 60 : null;
  const trainNow = at == null ? hour < 12 : hour >= at - 0.5 && hour < Math.max(21, at + 1);
  if (trainNow && day.workout.status === "planned") return train;
  const left = day.targets.protein_g - day.totals.protein_g;
  if (hour >= 21) return { text: say.common.closeTheDay, detail: say.next.pickFullLightOrFloor, go: "home", focus: "close" };
  if (left > 0) return { text: say.next.gProtein(left), detail: say.next.stillToEatToday, go: "eat", line: say.next.gProteinToGo(left) };
  if (day.workout.status === "planned") return train;
  return { text: say.next.allDone, detail: say.next.closeTheDayTonight, go: "home", focus: "close" };
}

/** One line for the widget. */
export const nextAction = (day: Day, now: Date) => {
  const step = nextStep(day, now);
  return step.line ?? step.text;
};

export function standingLine(day: Day): { text: string; warn: boolean } {
  const { streak, misses_before_today, started } = day.standing;
  if (!started) return { text: say.next.practiceCountingStartsSoon, warn: false };
  if (day.day_type === "off") return { text: say.next.dayOffNotAMiss, warn: false };
  if (streak === 0 && misses_before_today === 0) return { text: say.next.dayOneStartWithThe, warn: false };
  if (!day.day_type && misses_before_today > 0) {
    return {
      text: misses_before_today === 1 ? say.next.missedYesterdayTodayHasTo : say.next.missesInARow(misses_before_today),
      warn: true,
    };
  }
  return { text: streak === 1 ? say.next.n1DayKept : say.common.daysInARow(streak), warn: false };
}
