// The numbers a person starts from, and the limits nothing in the app goes past. These are
// ordinary published rules of thumb, kept in code so no setting and no coach can loosen them.
// Each proposed number comes with the sum behind it, so the app can show where it came from.
import type { Person } from "./config";

/** For a server with no targets saved yet. Setup saves the person's own. */
export const FALLBACK_TARGETS = { kcal: 2000, protein_g: 120, steps: 8000 };

/** Calories never go below this, whoever asks. */
export const KCAL_FLOOR = 1500;
export const KCAL_FLOOR_FEMALE = 1200;
export const kcalFloor = (sex: Person["sex"]): number => (sex === "female" ? KCAL_FLOOR_FEMALE : KCAL_FLOOR);

const to5 = (n: number) => Math.round(n / 5) * 5;
const to10 = (n: number) => Math.round(n / 10) * 10;

/** The protein a person's target may move between, in grams, by bodyweight. */
export function proteinRange(weightKg: number | null): { low: number; high: number } {
  const kg = weightKg ?? 75;
  return { low: to5(Math.max(60, kg * 1.6)), high: to5(Math.min(230, kg * 2.1)) };
}

export const PACES = { gentle: 0.003, steady: 0.006, fast: 0.009 } as const;
export type Pace = keyof typeof PACES;
/** Nobody is set to lose more than this in a week, whatever they weigh. */
export const MAX_WEEKLY_LOSS_KG = 1;
/** A kilogram of body fat is worth about this many calories. */
const KCAL_PER_KG = 7700;

export const weeklyLoss = (weightKg: number, pace: Pace): number => Math.min(MAX_WEEKLY_LOSS_KG, Math.round(weightKg * PACES[pace] * 10) / 10);

/**
 * Calories that hold the weight: Mifflin-St Jeor times 1.5 for someone who trains and walks,
 * when height and age are known; otherwise 30 a kilogram.
 */
export function maintenanceEstimate(weightKg: number, person: Pick<Person, "height_cm" | "birth_year" | "sex">, year: number): { kcal: number; how: string } {
  if (!person.height_cm || !person.birth_year) return { kcal: to10(weightKg * 30), how: `${weightKg} kg × 30 calories, a common estimate for someone who trains. Add your height and birth year for a closer one.` };
  const age = year - person.birth_year;
  const offset = person.sex === "male" ? 5 : person.sex === "female" ? -161 : -78;
  const rest = 10 * weightKg + 6.25 * person.height_cm - 5 * age + offset;
  return { kcal: to10(rest * 1.5), how: `About ${to10(rest).toLocaleString("en")} calories a day at rest (Mifflin-St Jeor formula, from your weight, height and age), × 1.5 because you train and walk.` };
}

export type Proposal = {
  targets: { kcal: number; protein_g: number; steps: number };
  weekly_loss_kg: number;
  /** The sum behind each number, in plain words. */
  how: { kcal: string; protein_g: string; steps: string };
};

/** First targets for someone starting out. `pace` null means holding their weight. */
export function propose(weightKg: number, person: Pick<Person, "height_cm" | "birth_year" | "sex">, pace: Pace | null, year: number): Proposal {
  const hold = maintenanceEstimate(weightKg, person, year);
  const loss = pace ? weeklyLoss(weightKg, pace) : 0;
  const cut = to10((loss * KCAL_PER_KG) / 7);
  const floor = kcalFloor(person.sex);
  const kcal = Math.max(floor, hold.kcal - cut);
  const protein = to5(weightKg * 1.8);
  const { low, high } = proteinRange(weightKg);
  return {
    targets: { kcal, protein_g: Math.min(high, Math.max(low, protein)), steps: 8000 },
    weekly_loss_kg: loss,
    how: {
      kcal:
        `${hold.how} That is ${hold.kcal.toLocaleString("en")} to hold your weight.` +
        (cut ? ` Losing ${loss} kg a week means ${cut} fewer a day.` : "") +
        (hold.kcal - cut < floor ? ` It stops at ${floor.toLocaleString("en")}: the app never goes lower.` : ""),
      protein_g: `${weightKg} kg × 1.8 grams, a common amount for keeping muscle while training.`,
      steps: "A common daily goal. The weekly review can change it.",
    },
  };
}
