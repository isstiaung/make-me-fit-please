// Supplement reminders: which are due when, what they say, and what a press on "Taken" or
// "Later" means. Pure, so it is tested without a phone. The list itself and what has been
// taken come from the backend; see worker/src/supplements.ts.
import type { Day, DoseStatus, Supplements } from "./api";
import { EVERY_MINUTES, ringTimes, type Ring } from "./cadence";
import { notificationData } from "./links";
import { say } from "./text";

/** One moment of one day: what is due then and whether all of it has been taken. */
export type DueMoment = { key: string; label: string; hour: number; minute: number; items: { name: string; dose: string }[]; taken: boolean; answered: boolean };

/** How a supplement moment is named in the "still to do" nudge. */
export const momentNudgeLabel = (momentLabel: string) => say.supplements.supplements(momentLabel);

/**
 * Each supplement moment as the "still to do" nudge sees it. A moment is done once every dose in
 * it is answered, taken or skipped: a skip stops reminders just as taking it does.
 */
export function supplementNudgeItems(moments: { label: string; hour: number; minute: number; answered: boolean }[]) {
  return moments.map((moment) => ({ label: momentNudgeLabel(moment.label), from: moment.hour * 60 + moment.minute, done: moment.answered }));
}

/** How long "Later" waits, and how long before a press that could not be saved is asked again: the same cadence as everything else. */
export const LATER_MINUTES = EVERY_MINUTES;
/** The buttons differ by how much is due: "Taken" for one supplement, "Took all" for several, because the press confirms every one. */
export const CATEGORY = "supplements";
export const CATEGORY_MANY = "supplements_many";
export const categoryFor = (moment: { items: unknown[] }) => (moment.items.length > 1 ? CATEGORY_MANY : CATEGORY);
export const TAKEN = "taken";
export const LATER = "later";
/** "I am not taking these today": recorded as skipped, and the reminders stop. */
export const SKIP = "skip";

/** What is due on a future date, from the list alone. Today's comes from the day, which also knows what was taken. */
export function dueOn(config: Supplements, dateKey: string): DueMoment[] {
  const [y, m, d] = dateKey.split("-").map(Number);
  const weekday = new Date(y, m - 1, d).getDay();
  return config.moments
    .map((moment) => ({
      ...moment,
      items: config.items
        .filter((i) => i.moments.includes(moment.key) && (i.days.length === 0 || i.days.includes(weekday)))
        .map((i) => ({ name: i.name, dose: i.dose })),
      taken: false,
      answered: false,
    }))
    .filter((moment) => moment.items.length > 0);
}

export const dueToday = (day: Day): DueMoment[] => day.supplements.moments;

/**
 * When one moment's own reminder fires on a date. It rings once ("once"); the "still to do"
 * nudge carries it after that. Each has a stable id, so scheduling again replaces it.
 */
export function momentOccurrences(dateKey: string, moment: { key: string; hour: number; minute: number }, ring: Ring = "once"): { id: string; at: Date }[] {
  const [y, m, d] = dateKey.split("-").map(Number);
  return ringTimes(moment.hour, moment.minute, ring).map((minutes, n) => ({
    id: `${dateKey}:supp:${moment.key}:${n}`,
    at: new Date(y, m - 1, d, 0, minutes),
  }));
}
/** Every reminder of one moment on one day starts with this, repeats and "Later" re-asks alike. */
export const momentPrefix = (dateKey: string, momentKey: string) => `${dateKey}:supp:${momentKey}:`;
/** Each re-ask gets its own id, so pressing "Later" or tapping it a second time is never taken for the first. */
export const laterId = (dateKey: string, momentKey: string, now: number) => `${momentPrefix(dateKey, momentKey)}later:${now}`;


export function momentText(moment: DueMoment): { title: string; body: string } {
  return {
    title: moment.label,
    body: moment.items.map((i) => (i.dose ? `${i.name} ${i.dose}` : i.name)).join(", "),
  };
}

/** What travels with a reminder, so a button press knows what it is answering. */
export type ReminderData = { kind: "supplement"; date: string; moment: string; label: string; body: string; category: string; go?: unknown };

/**
 * Reads a button press as delivered by the notification library, whether the app was open or
 * not. Returns null for anything that is not a press on a supplement reminder's button.
 */
export function readPress(payload: unknown): { action: typeof TAKEN | typeof LATER | typeof SKIP; id: string; data: ReminderData } | null {
  const p = payload as { actionIdentifier?: unknown; notification?: { request?: { identifier?: unknown; content?: { data?: unknown; dataString?: unknown } } } } | null;
  const action = p?.actionIdentifier;
  if (action !== TAKEN && action !== LATER && action !== SKIP) return null;
  // A background task gets the data as JSON text; a listener in a running app gets an object.
  const data = notificationData(p?.notification?.request?.content) as Partial<ReminderData> | null;
  const id = p?.notification?.request?.identifier;
  if (!data || data.kind !== "supplement" || typeof data.date !== "string" || typeof data.moment !== "string" || typeof id !== "string") return null;
  return {
    action,
    id,
    data: {
      kind: "supplement",
      date: data.date,
      moment: data.moment,
      label: String(data.label ?? say.common.supplements),
      body: String(data.body ?? ""),
      category: data.category === CATEGORY_MANY ? CATEGORY_MANY : CATEGORY,
    },
  };
}

/** One supplement set to taken, skipped or neither, before the backend has answered. */
export function guessSupplement(day: Day, momentKey: string, supplementKey: string, status: DoseStatus): Day {
  return guess(day, (m, i) => (m === momentKey && i.key === supplementKey ? status : stateOf(i)));
}
/** A whole moment at once. Skipping leaves alone what has already been taken, as the backend does. */
export function guessMoment(day: Day, momentKey: string, status: DoseStatus): Day {
  return guess(day, (m, i) => (m !== momentKey || (status === "skipped" && i.taken) ? stateOf(i) : status));
}
type Item = Day["supplements"]["moments"][number]["items"][number];
const stateOf = (i: Item): DoseStatus => (i.taken ? "taken" : i.skipped ? "skipped" : "none");
function guess(day: Day, statusFor: (momentKey: string, item: Item) => DoseStatus): Day {
  const moments = day.supplements.moments.map((m) => {
    const items = m.items.map((i) => {
      const status = statusFor(m.key, i);
      return { ...i, taken: status === "taken", skipped: status === "skipped" };
    });
    return { ...m, items, taken: items.every((i) => i.taken), answered: items.every((i) => i.taken || i.skipped) };
  });
  const all = moments.flatMap((m) => m.items);
  return { ...day, supplements: { moments, due: day.supplements.due, taken: all.filter((i) => i.taken).length, skipped: all.filter((i) => i.skipped).length } };
}

/** A row of the Settings form, with the time as typed. */
export type MomentRow = { key: string; label: string; time: string };
export type ItemRow = { key: string; name: string; dose: string; moments: string[]; days: number[] };

/** Turns the form into what the backend stores, or says what is wrong. */
export function fromForm(moments: MomentRow[], items: ItemRow[]): Supplements | string {
  const outMoments = [];
  for (const m of moments) {
    const match = m.time.trim().match(/^(\d{1,2})[:.](\d{2})$/);
    if (!m.label.trim()) return say.supplements.everyMomentNeedsAName;
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return say.supplements.needsATimeLike08(m.label.trim());
    outMoments.push({ key: m.key, label: m.label.trim(), hour: Number(match[1]), minute: Number(match[2]) });
  }
  if (!outMoments.length) return say.supplements.keepAtLeastOneMoment;
  const known = new Set(outMoments.map((m) => m.key));
  const outItems = [];
  for (const i of items) {
    if (!i.name.trim()) return say.supplements.everySupplementNeedsAName;
    const at = i.moments.filter((k) => known.has(k));
    if (!at.length) return say.supplements.pickWhenYouTake(i.name.trim());
    outItems.push({ key: i.key, name: i.name.trim(), dose: i.dose.trim(), moments: at, days: i.days });
  }
  return { moments: outMoments, items: outItems };
}
