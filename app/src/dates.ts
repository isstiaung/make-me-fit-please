// Days are the phone's local calendar days, formatted YYYY-MM-DD.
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
  const today = toKey(new Date());
  if (key === today) return "Today";
  if (key === shift(today, -1)) return "Yesterday";
  return fromKey(key).toLocaleDateString(undefined, { weekday: "long" });
}

export function longDate(key: string): string {
  return fromKey(key).toLocaleDateString(undefined, { day: "numeric", month: "long" });
}
