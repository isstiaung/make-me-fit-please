// The person's own clock. A day starts and ends in their time zone (Settings, About you), not in
// the server's. One server belongs to one person, so the zone is read once at the start of each
// request or nightly run (`setZone`) and everything after it asks this file what day it is.

export const DEFAULT_ZONE = "UTC";
let zone = DEFAULT_ZONE;

/** Making a formatter costs far more than using one, so the pair for the zone in use is kept. */
let made: { zone: string; date: Intl.DateTimeFormat; time: Intl.DateTimeFormat } | null = null;
function formats() {
  if (made?.zone !== zone) {
    made = {
      zone,
      date: new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }),
      time: new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    };
  }
  return made;
}

/** Whether this is a time zone the platform knows, such as "Europe/London". */
export function validZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 60) return false;
  if (value === zone) return true;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

// The very first formatter takes about 9 ms, which is nearly all the time a request has on Cloudflare's
// free plan. Made here, it is part of starting the server and no request pays for it.
formats();

export const setZone = (value: string): void => {
  zone = validZone(value) ? value : DEFAULT_ZONE;
};

/** The calendar day a moment falls on, where the person lives. */
export const dateKey = (at: Date): string => formats().date.format(at);
export const todayKey = (): string => dateKey(new Date());

/** Minutes past midnight at a moment, where the person lives. */
export function minutesOf(at: Date): number {
  const [h, m] = formats().time.format(at).split(":").map(Number);
  return h * 60 + m;
}

/**
 * Whether the night's work is due: the half hour before midnight and the half hour after it.
 * The trigger fires every half hour all day, because it cannot know the person's time zone.
 */
export function nightTime(at: Date): boolean {
  const minutes = minutesOf(at);
  return minutes >= 23 * 60 + 30 || minutes < 30;
}
