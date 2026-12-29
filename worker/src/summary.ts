// The Sunday review when there is no AI coach: the week's own numbers in plain sentences. It
// changes no targets; the person does that in Settings. Pure, so it is tested.
import { bodyWeight } from "./units";
import type { Review } from "./review";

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

const days = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

export function plainReview(f: WeekFacts, targets: Review["targets"]): Review {
  const change = f.weight_change_kg;
  const moved = change == null ? null : Math.abs(change) < 0.05 ? "Your average weight did not change." : `Your average weight went ${change < 0 ? "down" : "up"} ${bodyWeight(Math.abs(change))}.`;
  const verdict: Review["verdict"] =
    change == null || f.weigh_ins < 3
      ? "not_enough_data"
      : f.maintaining
        ? change > 0.3 ? "drifting_up" : change < -0.3 ? "drifting_down" : "holding"
        : -change > Math.max(1, f.weekly_loss_kg * 1.6) ? "too_fast" : -change >= f.weekly_loss_kg * 0.5 ? "on_track" : "too_slow";
  const advice: Record<Review["verdict"], string> = {
    on_track: "This is about the pace you set. Change nothing.",
    too_slow: "This is slower than the pace you set. One slow week is normal; after two, take 100 to 200 calories off in Settings.",
    too_fast: "This is faster than is good for keeping muscle. If it happens again next week, add 100 to 200 calories in Settings.",
    stalled: "Two slow weeks in a row: take 100 to 200 calories off in Settings.",
    not_enough_data: "There are too few weigh-ins to judge the pace. Weigh in most mornings.",
    holding: "You are holding your weight. Change nothing.",
    drifting_up: "Your weight is drifting up. If it goes on, take 100 calories off in Settings.",
    drifting_down: "Your weight is drifting down. If it goes on, add 100 calories in Settings.",
  };
  const summary = [
    `You kept ${days(f.kept)} and missed ${f.missed}${f.off ? `, with ${days(f.off)} off` : ""}.`,
    moved,
    f.protein_avg_g != null ? `On days you logged food you averaged ${f.protein_avg_g}g of protein.` : null,
    `You did ${f.sets} set${f.sets === 1 ? "" : "s"}.`,
  ].filter(Boolean).join(" ");
  return {
    verdict,
    summary,
    evidence: "",
    targets,
    change: advice[verdict],
    diet_break: false,
    next_week_focus: f.missed > 1 ? "Do not miss two days in a row." : "Keep going the same way.",
    message_for_partner: f.partner ? `This week: ${days(f.kept)} kept, ${f.missed} missed.${moved ? ` ${moved.replace("Your", "My")}` : ""}${f.owed ? ` I owe ${f.owed}.` : ""}` : "",
  };
}
