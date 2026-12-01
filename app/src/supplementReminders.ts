// Schedules one reminder per supplement moment and answers its "Taken" and "Later" buttons,
// including when the app is not open. The rules are in supplements.ts; this file only talks
// to the phone.
import { File, Paths } from "expo-file-system";
import * as Notifications from "expo-notifications";
import * as TaskManager from "expo-task-manager";
import { Platform } from "react-native";
import { api, type Day, type Supplements } from "./api";
import { shift, toKey } from "./dates";
import { dayOf, supplementDays, type Ring } from "./cadence";
import { SUPPLEMENT_LINK } from "./links";
import {
  CATEGORY,
  CATEGORY_MANY,
  categoryFor,
  dueOn,
  dueToday,
  LATER,
  LATER_MINUTES,
  laterId,
  momentOccurrences,
  momentPrefix,
  momentText,
  readPress,
  TAKEN,
  type DueMoment,
  type ReminderData,
} from "./supplements";

const enabled = Platform.OS === "android";
const CHANNEL = "supplements";
const TASK = "fit-supplement-buttons";

let config: Supplements | null = null;
let futureScheduledFor: string | null = null;
/** Called after a button press is saved while the app is open, so the screen shows it. */
let onTaken: (() => void) | null = null;
export const whenSupplementsChange = (listener: (() => void) | null) => {
  onTaken = listener;
};

const savedFile = () => new File(Paths.document, "supplements.json");
function readSaved(): Supplements | null {
  try {
    const file = savedFile();
    return file.exists ? (JSON.parse(file.textSync()) as Supplements) : null;
  } catch {
    return null;
  }
}

/** Creates the channel and the two buttons. Safe to call on every launch. */
export async function setupSupplementReminders(): Promise<void> {
  if (!enabled) return;
  await Notifications.setNotificationChannelAsync(CHANNEL, { name: "Supplements", importance: Notifications.AndroidImportance.HIGH });
  // Neither button opens the app: the press is handled in the background. Tapping the reminder
  // itself opens the app, which is how to tick only some of what is due.
  const later = { identifier: LATER, buttonTitle: "Later", options: { opensAppToForeground: false } };
  await Notifications.setNotificationCategoryAsync(CATEGORY, [{ identifier: TAKEN, buttonTitle: "Taken", options: { opensAppToForeground: false } }, later]);
  await Notifications.setNotificationCategoryAsync(CATEGORY_MANY, [{ identifier: TAKEN, buttonTitle: "Took all", options: { opensAppToForeground: false } }, later]);
}

/** Applies the list from Settings. When it differs from what was last applied, its reminders are rebuilt. */
export async function applySupplementSettings(next: Supplements): Promise<void> {
  const before = config ?? readSaved();
  const changed = JSON.stringify(next) !== JSON.stringify(before);
  config = next;
  if (!enabled) return;
  try {
    const file = savedFile();
    if (!file.exists) file.create();
    file.write(JSON.stringify(next));
  } catch {
    // Not remembering the list only costs a reschedule on the next launch.
  }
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
 * Call with today's data whenever it changes. A moment that has been taken loses its remaining
 * reminders; the rest are kept, and the next week is scheduled from the list.
 */
export async function syncSupplementReminders(today: Day): Promise<void> {
  if (!enabled || today.date !== toKey(new Date())) return;
  const now = Date.now();
  const rings = supplementDays(today.supplements.moments).rings;
  await Promise.all(
    dueToday(today).map(async (moment) => {
      if (moment.taken) return cancelMoment(today.date, moment.key);
      await Promise.all(
        momentOccurrences(today.date, moment)
          .slice(0, rings)
          .filter((o) => o.at.getTime() > now)
          .map((o) => schedule(o.id, o.at, today.date, moment)),
      );
    }),
  );
  const list = config ?? readSaved();
  if (!list || futureScheduledFor === today.date) return;
  // The days ahead are laid down afresh: cleared first, so a day that had one ring and is now
  // tomorrow gets its full set, and nothing from an older schedule is left at its old times.
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled.filter((n) => n.identifier.includes(":supp:") && dayOf(n.identifier) > today.date).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier).catch(() => {})),
  );
  const plan = supplementDays(list.moments);
  for (let n = 1; n < plan.total; n++) {
    const dateKey = shift(today.date, n);
    const ring: Ring = n < plan.full ? "full" : "once";
    await Promise.all(dueOn(list, dateKey).flatMap((moment) => momentOccurrences(dateKey, moment, ring).slice(0, plan.rings).map((o) => schedule(o.id, o.at, dateKey, moment))));
  }
  futureScheduledFor = today.date;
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
    await api.setSupplement(date, { moment, taken: true });
    await cancelMoment(date, moment);
    onTaken?.();
  } catch {
    // Not saved (no connection, or the day has locked): say so soon, rather than lose the press.
    handled.delete(once);
    await again(LATER_MINUTES, `Could not save that. ${body}`);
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
