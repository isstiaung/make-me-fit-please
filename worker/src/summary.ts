// The Sunday review when there is no AI coach: the week's own numbers in plain sentences. It
// changes no targets; the person does that in Settings. Pure, so it is tested.
import { bodyWeight } from "./units";
import type { Review } from "./review";
import { say } from "./text";

export type WeekFacts = {
  kept: number;
  missed: number;
  off: number;
  /** This week's average weight against the week before. Null unless both have a weigh-in. */
  weight_change_kg: number | null;
  weigh_ins: number;
  protein_avg_g: number | null;
  sets: number;
  weekly_loss_kg: number;
  maintaining: boolean;
  owed: string | null;
  partner: string;
};

const days = (n: number) => say.summary.day(n);

export function plainReview(f: WeekFacts, targets: Review["targets"]): Review {
  const change = f.weight_change_kg;
  // Told to the person, and in their own words to their partner.
  const moved = (mine: boolean) =>
    change == null ? null : Math.abs(change) < 0.05 ? say.summary.averageWeightDidNotChange(mine) : say.summary.averageWeightWent({ mine, down: change < 0, by: bodyWeight(Math.abs(change)) });
  const verdict: Review["verdict"] =
    change == null || f.weigh_ins < 3
      ? "not_enough_data"
      : f.maintaining
        ? change > 0.3 ? "drifting_up" : change < -0.3 ? "drifting_down" : "holding"
        : -change > Math.max(1, f.weekly_loss_kg * 1.6) ? "too_fast" : -change >= f.weekly_loss_kg * 0.5 ? "on_track" : "too_slow";
  const advice: Record<Review["verdict"], string> = {
    on_track: say.summary.thisIsAboutThePace,
    too_slow: say.summary.thisIsSlowerThanThe,
    too_fast: say.summary.thisIsFasterThanIs,
    stalled: say.summary.twoSlowWeeksInA,
    not_enough_data: say.summary.thereAreTooFewWeigh,
    holding: say.summary.youAreHoldingYourWeight,
    drifting_up: say.summary.yourWeightIsDriftingUp,
    drifting_down: say.summary.yourWeightIsDriftingDown,
  };
  const summary = [
    say.summary.youKeptAndMissed({ days: days(f.kept), missed: f.missed, off: f.off, days2: days(f.off) }),
    moved(false),
    f.protein_avg_g != null ? say.summary.onDaysYouLoggedFood(f.protein_avg_g) : null,
    say.summary.youDidSet(f.sets),
  ].filter(Boolean).join(" ");
  return {
    verdict,
    summary,
    evidence: "",
    targets,
    change: advice[verdict],
    diet_break: false,
    next_week_focus: f.missed > 1 ? say.summary.doNotMissTwoDays : say.summary.keepGoingTheSameWay,
    message_for_partner: f.partner ? say.summary.thisWeekKeptMissed({ days: days(f.kept), missed: f.missed, moved: moved(true), owed: f.owed }) : "",
  };
}
