// Kilograms and centimetres, or pounds, inches and miles. Everything is stored in metric; this is
// where a number is turned into words, and into what the coach is given. Like the clock's time zone,
// the choice belongs to the one person on this server and is read at the start of each request.

export const UNITS = ["metric", "imperial"] as const;
export type Units = (typeof UNITS)[number];
export const isUnits = (x: unknown): x is Units => UNITS.includes(x as Units);

const KG_PER_LB = 0.45359237;
const CM_PER_IN = 2.54;
const KM_PER_MILE = 1.609344;

let units: Units = "metric";
export const setUnits = (value: unknown): void => {
  units = isUnits(value) ? value : "metric";
};
export const imperial = (): boolean => units === "imperial";

const to = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;

/** An average or a change in weight, kept fine enough that a weight typed in pounds comes back as typed. */
export const roundKg = (kg: number): number => to(kg, imperial() ? 2 : 1);

/** "75.5 kg" or "166.4 lb", always with one decimal: for body weight. */
export const bodyWeight = (kg: number): string => (imperial() ? `${(kg / KG_PER_LB).toFixed(1)} lb` : `${kg.toFixed(1)} kg`);
/** "75 kg" or "165 lb", with a decimal only when there is one: for limits, goals and sums. */
export const weight = (kg: number, places = 1): string => (imperial() ? `${to(kg / KG_PER_LB, places)} lb` : `${kg} kg`);
/** "35 to 250 kg": the unit once, at the end. */
export const weightRange = (low: number, high: number): string => `${weight(low, 0).split(" ")[0]} to ${weight(high, 0)}`;
/** The weight on a bar or dumbbell, close up: "60kg", "22.5kg", "135lb". */
export const load = (kg: number): string => (imperial() ? `${to(kg / KG_PER_LB, 1)}lb` : `${to(kg, 2)}kg`);
export const length = (cm: number): string => (imperial() ? `${to(cm / CM_PER_IN, 1)} in` : `${cm} cm`);
/** "170 cm" or "5 ft 7 in". */
export const height = (cm: number): string => {
  if (!imperial()) return `${cm} cm`;
  const inches = Math.round(cm / CM_PER_IN);
  return `${Math.floor(inches / 12)} ft ${inches % 12} in`;
};
export const distance = (metres: number): string => (imperial() ? `${(metres / 1000 / KM_PER_MILE).toFixed(1)} mi` : `${(metres / 1000).toFixed(1)} km`);

/**
 * The next weight up. Plates and dumbbells come in pounds or in kilograms, so 2.5 kg becomes 5 lb and
 * 5 kg becomes 10 lb, from the nearest half pound to what was lifted.
 */
export function heavier(kg: number, addKg: number): number {
  if (!imperial()) return kg + addKg;
  const lb = Math.round((kg / KG_PER_LB) * 2) / 2 + Math.max(2.5, Math.round((addKg * 2) / 2.5) * 2.5);
  return to(lb * KG_PER_LB, 3);
}

/** Words written before the choice was made, such as "60kg x 5" from an import, in what is used now. */
export const inWords = (text: string): string => (imperial() ? text.replace(/(\d+(?:\.\d+)?)kg\b/g, (_, kg) => load(Number(kg))) : text);

const FIELD: [RegExp, string, number, number][] = [
  [/_kg$/, "_lb", KG_PER_LB, 1],
  [/_cm$/, "_in", CM_PER_IN, 1],
  [/_km$/, "_miles", KM_PER_MILE, 2],
  [/avg_7d$/, "avg_7d_lb", KG_PER_LB, 1],
];
/**
 * What the coach is given, in the person's units: `weight_kg` becomes `weight_lb`, converted, all the
 * way down. The sums are done here, so the coach never has to.
 */
export function forCoach(data: unknown): unknown {
  if (!imperial()) return data;
  if (Array.isArray(data)) return data.map(forCoach);
  if (!data || typeof data !== "object") return data;
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => {
      // The ending says what a number is; the average is a weight without saying so.
      const field = typeof value === "number" || value === null ? FIELD.find(([ends]) => ends.test(key)) : undefined;
      if (!field) return [key, forCoach(value)];
      const [ends, name, size, places] = field;
      return [key.replace(ends, name), value === null ? null : to((value as number) / size, places)];
    }),
  );
}
/** Said to the coach when it is not metric. */
export const unitsRule = (): string =>
  imperial() ? "\n\nThey use pounds, inches and miles. Every weight, length and distance you are given is already in those, and so is every one you write. Never write kilograms, centimetres or kilometres. Food stays in grams." : "";
