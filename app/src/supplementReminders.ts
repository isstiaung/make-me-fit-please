// Schedules one reminder per supplement moment and answers its "Taken" and "Later" buttons,
// including when the app is not open. The rules are in supplements.ts; this file only talks
// to the phone.
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { api, ApiError, type Day, type Supplements } from "./api";
import { connection, stillOn } from "./connection";
import { shift, todayKey, toKey } from "./dates";
import { dayOf, NUDGE, nudgeAt, nudgeLabels, nudgeText, quietAhead, quietDay, supplementDays } from "./cadence";
import { COUNTS_FOR_MS, syncNotifications, useSavedReminderSettings } from "./notifications";
import { deleteSaved, readSaved as readFile, writeSaved } from "./savedFile";
import { serial } from "./serial";
import { SUPPLEMENT_LINK } from "./links";
import {
  CATEGORY,
  CATEGORY_MANY,
  categoryFor,
  dueOn,
  dueToday,
  LATER,
  LATER_MINUTES,
  SKIP,
  laterId,
  momentNudgeLabel,
  momentOccurrences,
  momentPrefix,
  momentText,
  readPress,
  TAKEN,
  type DueMoment,
  type ReminderData,
} from "./supplements";
import { say } from "./text";

const enabled = Platform.OS === "android";
const CHANNEL = "supplements";
const TASK = "fit-supplement-buttons";

let config: Supplements | null = null;
let futureScheduledFor: string | null = null;
/** The days off ahead that the schedule was last laid down around. */
let quietBefore = "";
/** Called after a button press is saved while the app is open, so the screen shows it. */
let onTaken: (() => void) | null = null;
export const whenSupplementsChange = (listener: (() => void) | null) => {
  onTaken = listener;
};

const FILE = "supplements.json";
function readSaved(): Supplements | null {
  try {
    return JSON.parse(readFile(FILE) ?? "null") as Supplements | null;
  } catch {
    return null;
  }
}

/** Forgets the list and what was scheduled around, for when the phone leaves its server. */
export function forgetSupplements() {
  config = null;
  futureScheduledFor = null;
  quietBefore = "";
  deleteSaved(FILE);
}

/** Creates the channel and the two buttons. Safe to call on every launch. */
export async function setupSupplementReminders(): Promise<void> {
  if (!enabled) return;
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: say.common.supplements, importance: Notifications.AndroidImportance.HIGH });
  // Neither button opens the app: the press is handled in the background. Tapping the reminder
  // itself opens the app, which is how to tick only some of what is due.
  const later = { identifier: LATER, buttonTitle: say.supplementReminders.later, options: { opensAppToForeground: false } };
  const skip = { identifier: SKIP, buttonTitle: say.common.skip, options: { opensAppToForeground: false } };
  await Notifications.setNotificationCategoryAsync(CATEGORY, [{ identifier: TAKEN, buttonTitle: say.supplementReminders.taken, options: { opensAppToForeground: false } }, later, skip]);
  await Notifications.setNotificationCategoryAsync(CATEGORY_MANY, [{ identifier: TAKEN, buttonTitle: say.supplementReminders.tookAll, options: { opensAppToForeground: false } }, later, { ...skip, buttonTitle: say.supplementReminders.skipAll }]);
}

/** Applies the list from Settings. When it differs from what was last applied, its reminders are rebuilt. */
export async function applySupplementSettings(next: Supplements): Promise<void> {
  const before = config ?? readSaved();
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  config = next;
  if (!enabled) return;
  // Not remembering the list only costs a reschedule on the next launch.
  writeSaved(FILE, JSON.stringify(next));
  if (!changed) return;
  await cancelAll();
  futureScheduledFor = null;
}

/** Removes every supplement reminder, leaving the other reminders alone. */
async function cancelAll() {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled.filter((n) => n.identifier.includes(":supp:")).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)));
}

async function schedule(id: string, at: Date, dateKey: string, moment: DueMoment) {
  const text = momentText(moment);
  const category = categoryFor(moment);
  // Tapping the reminder itself (not a button) opens Home at the supplements card.
  const data: ReminderData = { kind: "supplement", date: dateKey, moment: moment.key, label: text.title, body: text.body, category, go: SUPPLEMENT_LINK };
  await Notifications.scheduleNotificationAsync({
    identifier: id,
    content: { title: text.title, body: text.body, categoryIdentifier: category, data },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId: CHANNEL },
  });
}

/** Removes every reminder still to come for one moment of one day: its repeats and any "Later" re-ask. */
async function cancelMoment(dateKey: string, momentKey: string) {
  const prefix = momentPrefix(dateKey, momentKey);
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(scheduled.filter((n) => n.identifier.startsWith(prefix)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})));
}

/**
 * The one way reminders are rebuilt from a day. Rebuilds run one at a time, newest day last, so
 * a slow rebuild started from an older state (the app's launch, say) can never finish after a
 * newer one and put back reminders for something already done or skipped. With null, for when
 * the phone leaves its server, every reminder goes.
 */
export const syncReminders = serial(async (day: Day | null) => {
  if (!day) return Notifications.cancelAllScheduledNotificationsAsync();
  // Supplements first: they are a handful of reminders, and today's must be in place even if
  // the app is closed again before the long daily schedule has finished being laid down.
  await syncSupplementReminders(day).catch(() => {});
  await syncNotifications(day, currentSupplements());
});

/**
 * Takes one thing off every "still to do" nudge still to come on a date, cancelling a nudge left
 * with nothing on it. Local and quick, with no network: a button pressed with the app closed
 * runs in a process Android freezes within seconds, too soon for a full rebuild.
 */
export async function dropFromNudges(dateKey: string, label: string): Promise<void> {
  const [y, m, d] = dateKey.split("-").map(Number);
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.includes(NUDGE) && dayOf(n.identifier) === dateKey)
      .map(async (n) => {
        const before = nudgeLabels(n.content.body ?? "");
        const after = before.filter((l) => l !== label);
        const at = nudgeAt(n.identifier);
        if (after.length === before.length || at == null) return;
        if (!after.length) return Notifications.cancelScheduledNotificationAsync(n.identifier);
        // Scheduling again under the same id replaces it.
        await Notifications.scheduleNotificationAsync({
          identifier: n.identifier,
          content: { ...nudgeText(after), data: n.content.data ?? {}, threadIdentifier: "still-to-do" },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(y, m - 1, d, 0, at), channelId: "anchors" },
        });
      }),
  );
}

/** The list last applied or saved on this phone, for the nudge to know tomorrow's moments. */
export const currentSupplements = (): Supplements | null => config ?? readSaved();

/**
 * Call with today's data whenever it changes. Each moment rings once on its own, with its
 * buttons; if it is still untaken after that, the "still to do" nudge carries it. A moment that
 * has been taken loses whatever was still to come.
 */
export async function syncSupplementReminders(today: Day): Promise<void> {
  if (!enabled || today.date !== todayKey()) return;
  const now = Date.now();
  const server = connection();
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    dueToday(today).map(async (moment) => {
      if (moment.answered || quietDay(today)) return cancelMoment(today.date, moment.key);
      const [first] = momentOccurrences(today.date, moment, "once");
      // Repeats left by an older version of the app are removed; a "Later" re-ask is kept.
      const prefix = momentPrefix(today.date, moment.key);
      await Promise.all(
        scheduled
          .filter((n) => n.identifier.startsWith(prefix) && n.identifier !== first.id && !n.identifier.startsWith(`${prefix}later:`))
          .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
      );
      if (first.at.getTime() > now) await schedule(first.id, first.at, today.date, moment);
    }),
  );
  const list = currentSupplements();
  const quiet = quietAhead(today);
  // Marking or undoing a day off ahead lays the days ahead down again.
  if (quiet.join() !== quietBefore) futureScheduledFor = null;
  quietBefore = quiet.join();
  if (!list || futureScheduledFor === today.date) return settlePhoneDay(today, now);
  // The days ahead are laid down afresh: cleared first, so nothing from an older schedule is left at its old times.
  await Promise.all(
    scheduled.filter((n) => n.identifier.includes(":supp:") && dayOf(n.identifier) > today.date).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
  );
  for (let n = 1; n < supplementDays(list.moments.length); n++) {
    const dateKey = shift(today.date, n);
    if (quiet.includes(dateKey)) continue;
    if (!stillOn(server)) return;
    await Promise.all(dueOn(list, dateKey).flatMap((moment) => momentOccurrences(dateKey, moment, "once").filter((o) => o.at.getTime() > now).map((o) => schedule(o.id, o.at, dateKey, moment))));
  }
  futureScheduledFor = today.date;
  await settlePhoneDay(today, now);
}

/** Abroad, the phone's date can be a day away from the person's own: see the one in notifications.ts. */
async function settlePhoneDay(today: Day, now: number) {
  const here = toKey(new Date(now));
  if (here === today.date) return;
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => n.identifier.includes(":supp:") && !n.identifier.includes(":later:") && dayOf(n.identifier) < today.date)
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
  );
  if (here < today.date) return;
  await Promise.all(
    dueToday(today)
      .filter((moment) => (moment.answered || quietDay(today)) && momentOccurrences(here, moment, "once")[0].at.getTime() <= now + COUNTS_FOR_MS)
      .map((moment) => cancelMoment(here, moment.key)),
  );
}

// A press can reach both the background task and the in-app listener; it is handled once.
const handled = new Set<string>();

/** Answers a press on "Taken" or "Later". Anything else is ignored. */
export async function answerPress(payload: unknown): Promise<void> {
  const press = readPress(payload);
  if (!press) return;
  const once = `${press.id}:${press.action}`;
  if (handled.has(once)) return;
  handled.add(once);
  const { date, moment, label, body } = press.data;
  await Notifications.dismissNotificationAsync(press.id).catch(() => {});
  // Taken or skipped, the moment is answered: take it off today's nudges before anything slow,
  // so it is done even if Android freezes this process a moment later.
  if (press.action !== LATER) await dropFromNudges(date, momentNudgeLabel(label)).catch(() => {});
  const again = (minutes: number, text: string) =>
    Notifications.scheduleNotificationAsync({
      identifier: laterId(date, moment, Date.now()),
      content: { title: label, body: text, categoryIdentifier: press.data.category, data: { ...press.data, go: SUPPLEMENT_LINK } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(Date.now() + minutes * 60_000), channelId: CHANNEL },
    });
  if (press.action === LATER) {
    // The re-ask replaces the repeats still to come, so "Later" means one reminder, not two.
    await cancelMoment(date, moment);
    await again(LATER_MINUTES, body);
    return;
  }
  try {
    // "Skip" leaves alone anything in the moment already taken; the backend sees to that.
    const day = await api.setSupplement(date, { moment, status: press.action === SKIP ? "skipped" : "taken" });
    await cancelMoment(date, moment);
    // The nudges still to come listed this moment; rebuild them from the day as it now is.
    // With the app closed the reminder times come from what was last saved on this phone.
    await useSavedReminderSettings().catch(() => false);
    // A full rebuild, if there is time for it; the app does one anyway when it is next opened.
    await syncReminders(day).catch(() => {});
    onTaken?.();
  } catch (e) {
    const status = e instanceof ApiError ? e.status : null;
    if (status === 404 || status === 409) {
      // The day has locked, or the moment is no longer on the list. Asking again would get the
      // same answer for ever, so it is said once, without buttons.
      await cancelMoment(date, moment);
      await Notifications.scheduleNotificationAsync({
        identifier: laterId(date, moment, Date.now()),
        content: { title: say.supplementReminders.wasNotSaved(label), body: (e as Error).message, data: { go: SUPPLEMENT_LINK } },
        trigger: { channelId: CHANNEL },
      });
      return;
    }
    // Not saved, most likely no connection: ask again soon, rather than lose the press.
    handled.delete(once);
    await again(LATER_MINUTES, say.supplementReminders.couldNotSaveThat(body));
  }
}

/** Registers the handlers. Must run when the app's code first loads, including in the background. */
export function registerSupplementButtons() {
  if (!enabled) return;
  TaskManager.defineTask(TASK, async ({ data }) => {
    await answerPress(data);
  });
  Notifications.registerTaskAsync(TASK).catch(() => {});
  Notifications.addNotificationResponseReceivedListener((response) => {
    answerPress(response).catch(() => {});
  });
}
