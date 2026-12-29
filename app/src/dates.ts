import { say } from "./text";
// Days are formatted YYYY-MM-DD. Which one is today follows the time zone in Settings, as it does
// on the server; a phone abroad would otherwise ask for a day the server says has not come yet.
let zoned: Intl.DateTimeFormat | null = null;

/** The person's time zone, or null to go by the phone's. One the phone does not know counts as null. */
export function setZone(name: string | null) {
  try {
    zoned = name ? new Intl.DateTimeFormat("en-US", { timeZone: name, year: "numeric", month: "2-digit", day: "2-digit" }) : null;
  } catch {
    zoned = null;
  }
}

/** Today, where the person lives. */
export function todayKey(at = new Date()): string {
  if (!zoned) return toKey(at);
  const part = Object.fromEntries(zoned.formatToParts(at).map((p) => [p.type, p.value]));
  return `${part.year}-${part.month}-${part.day}`;
}

/** The calendar day a date falls on, by the phone's clock. */
export function toKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

export function fromKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function shift(key: string, days: number): string {
  const d = fromKey(key);
  d.setDate(d.getDate() + days);
  return toKey(d);
}

export function label(key: string): string {
  const today = todayKey();
  if (key === today) return say.common.today;
  if (key === shift(today, -1)) return say.dates.yesterday;
  return fromKey(key).toLocaleDateString(undefined, { weekday: "long" });
}

export function longDate(key: string): string {
  return fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}
