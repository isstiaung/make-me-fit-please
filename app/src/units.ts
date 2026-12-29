import { say } from "./text";
// Kilograms and centimetres, or pounds, inches and miles. The server always sends and takes metric;
// this file is the only place in the app that converts, both for what is shown and what is typed.
// The choice is the person's (Settings, About you) and arrives with every day the server sends.

export type Units = "metric" | "imperial";

const KG_PER_LB = 0.45359237;
const CM_PER_IN = 2.54;
const KM_PER_MILE = 1.609344;

let units: Units = "metric";
export const setUnits = (value: unknown): void => {
  units = value === "imperial" ? "imperial" : "metric";
};
export const unitsNow = (): Units => units;
const imperial = () => units === "imperial";

const to = (n: number, places: number) => Math.round(n * 10 ** places) / 10 ** places;
/** A number typed by hand, with a dot or a comma; null when it is not one. */
export const typed = (text: string | undefined): number | null => {
  const n = Number(text?.trim().replace(",", "."));
  return text?.trim() && Number.isFinite(n) ? n : null;
};

export const weightUnit = (): string => (imperial() ? "lb" : "kg");
export const lengthUnit = (): string => (imperial() ? "in" : "cm");
export const distanceUnit = (): string => (imperial() ? "mi" : "km");

// ---- Body weight: one decimal.
const shownKg = (kg: number) => (imperial() ? kg / KG_PER_LB : kg);
/** "75.5" or "166.4", for beside a unit of its own. */
export const bodyNumber = (kg: number): string => shownKg(kg).toFixed(1);
export const bodyWeight = (kg: number): string => `${bodyNumber(kg)} ${weightUnit()}`;
/** A goal or a limit, without a decimal it does not need. */
export const weightWords = (kg: number): string => `${to(shownKg(kg), 1)} ${weightUnit()}`;
/** What a weight box starts at. */
export const weightText = (kg: number | null | undefined): string => (kg == null ? "" : String(to(shownKg(kg), imperial() ? 1 : 2)));
/** What was typed, in kilograms. Kept to a few grams, so that pounds come back as they were typed. */
export const readWeight = (text: string | undefined): number | null => {
  const n = typed(text);
  return n == null ? null : imperial() ? to(n * KG_PER_LB, 3) : n;
};
/** Typed body weight: scales in kilograms show one decimal. */
export const readBodyWeight = (text: string): number | null => {
  const kg = readWeight(text);
  return kg == null ? null : imperial() ? kg : to(kg, 1);
};

// ---- What is lifted.
export const load = (kg: number): string => `${weightText(kg)} ${weightUnit()}`;
/** Everything lifted in a workout or a year: "8,250 lb", "1.2M lb", "12.4 t". Tonnes are only used with kilograms. */
export const volume = (kg: number): string => {
  if (!imperial()) return kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : say.units.kg(Math.round(kg));
  const lb = shownKg(kg);
  return lb >= 1e6 ? say.units.millionLb((lb / 1e6).toFixed(1)) : say.units.lb(Math.round(lb));
};
/** One press of + or −, in the units shown: the smallest pair of plates, or the next bell. */
export const loadStep = (equipment: string[]): number =>
  imperial() ? (equipment.includes("barbell") ? 5 : equipment.includes("kettlebell") ? 5 : 2.5) : equipment.includes("barbell") ? 2.5 : equipment.includes("kettlebell") ? 4 : 1;

// ---- Lengths.
export const lengthText = (cm: number | null | undefined): string => (cm == null ? "" : String(imperial() ? to(cm / CM_PER_IN, 1) : cm));
export const lengthWords = (cm: number): string => `${to(imperial() ? cm / CM_PER_IN : cm, 1).toFixed(1)} ${lengthUnit()}`;
export const readLength = (text: string): number | null => {
  const n = typed(text);
  return n == null ? null : imperial() ? to(n * CM_PER_IN, 2) : n;
};

/** Height is said in feet and inches: 5'7". */
export const heightText = (cm: number | null | undefined, u: Units = units): string => {
  if (cm == null) return "";
  if (u === "metric") return String(to(cm, 0));
  const inches = Math.round(cm / CM_PER_IN);
  return `${Math.floor(inches / 12)}'${inches % 12}"`;
};
/** Reads 5'7", 5 ft 7, 5 7, 5 ft or 67 (inches). In metric, centimetres. Null when it is none of these. */
export const readHeight = (text: string, u: Units = units): number | null => {
  if (u === "metric") return typed(text);
  const parts = text.trim().toLowerCase().match(/^(\d+(?:[.,]\d+)?)\s*(?:'|’|′|ft\.?|feet|foot)?\s*(?:(\d+(?:[.,]\d+)?)\s*(?:"|”|″|''|in\.?|inches)?)?$/);
  if (!parts) return null;
  const first = typed(parts[1])!;
  const second = parts[2] == null ? null : typed(parts[2])!;
  // A number on its own is inches, unless it is too small to be anything but feet.
  const inches = second == null ? (first < 9 ? first * 12 : first) : second < 12 ? first * 12 + second : null;
  return inches == null ? null : to(inches * CM_PER_IN, 1);
};

// ---- Distances.
export const distanceText = (metres: number | null | undefined): string => (metres == null ? "" : String(to(metres / 1000 / (imperial() ? KM_PER_MILE : 1), 2)));
export const distance = (metres: number): string => {
  const n = to(metres / 1000 / (imperial() ? KM_PER_MILE : 1), 1);
  return `${n} ${distanceUnit()}`;
};
/** What was typed, in metres. */
export const readDistance = (text: string | undefined): number | null => {
  const n = typed(text);
  return n == null ? null : Math.round(n * 1000 * (imperial() ? KM_PER_MILE : 1));
};

/** A first guess at setup, from the phone's region: pounds and inches where they are the everyday ones. */
export const unitsFor = (locale: string): Units => (/[-_](US|LR|MM)\b/.test(locale) ? "imperial" : "metric");
